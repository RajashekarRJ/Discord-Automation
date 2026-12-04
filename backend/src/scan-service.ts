import { randomUUID } from "node:crypto";
import { Account, ScanJob } from "./models/domain.js";
import { decryptCredential } from "./credential-vault.js";
import type { DiscordSession } from "./account-import.js";
import { abortable, discordReader, DiscordReadError, type DiscordReaderFactory } from "./discord-reader.js";
import { scanWindow } from "./scan-window.js";
import { runScanWorkflow } from "./scan-workflow.js";
import type { LiveEvents } from "./live-events.js";
import { notifyScan } from "./scan-notifications.js";
import type { Types } from "mongoose";

export class ScanError extends Error {
  constructor(message: string, public statusCode = 400) { super(message); }
}
class Interrupted extends Error {}
class Yielded extends Error {}
interface ScanWorker { promise?: Promise<void>; accountId?: string; controller?: AbortController }
export interface PublicScanJob {
  id: string; accountId: string; account: string; server: string;
  status: string; progress: number; servers: number; channels: number; messages: number; skipped: number;
  lastActivity: string; error?: string;
  inactive?: number; alreadyScanned?: number; historyRequests?: number; windowStartAt?: string; windowEndAt?: string;
  phase?: string; mappedServers?: number; mappedChannels?: number; backlog?: number; automatic?: boolean;
  yields?: number;
}
const validId = (id: string) => /^[a-f\d]{24}$/i.test(id);
function publicJob(job: {
  _id: unknown; accountId: unknown; account?: string | null; server?: string | null; status?: string | null;
  progress?: number | null; servers?: number | null; channels?: number | null; messages?: number | null; skipped?: number | null;
  updatedAt?: Date; error?: string | null;
  inactive?: number | null; alreadyScanned?: number | null; historyRequests?: number | null; windowStartAt?: Date | null; windowEndAt?: Date | null;
  phase?: string | null; mappedServers?: number | null; mappedChannels?: number | null; backlog?: number | null; automatic?: boolean | null;
  yields?: number | null;
}): PublicScanJob {
  return { id: String(job._id), accountId: String(job.accountId), account: job.account ?? "Account", server: job.server ?? "All accessible servers",
    status: job.status ?? "queued", progress: job.progress ?? 0, servers: job.servers ?? 0, channels: job.channels ?? 0, messages: job.messages ?? 0, skipped: job.skipped ?? 0,
    inactive: job.inactive ?? 0, alreadyScanned: job.alreadyScanned ?? 0, historyRequests: job.historyRequests ?? undefined, windowStartAt: job.windowStartAt?.toISOString(), windowEndAt: job.windowEndAt?.toISOString(),
    phase: job.phase ?? undefined, mappedServers: job.mappedServers ?? 0, mappedChannels: job.mappedChannels ?? 0, backlog: job.backlog ?? 0, automatic: job.automatic ?? false,
    yields: job.yields ?? 0,
    lastActivity: job.updatedAt?.toISOString() ?? "Never", ...(job.error ? { error: job.error } : {}) };
}
export interface ScanService {
  configure?(settings: { automatic: boolean; intervalSeconds: number; accountConcurrency: number }): void;
  runtime?(): { workerLimit: number; intervalSeconds: number };
  enqueue(accountId: string, automatic?: boolean): Promise<PublicScanJob>;
  list(): Promise<PublicScanJob[]>;
  control(jobId: string, action: "pause" | "resume" | "cancel"): Promise<PublicScanJob>;
  cancelAccount(accountId: string): Promise<void>;
  startWorker(): void;
  close(): Promise<void>;
  setAutomatic?(accountId: string, enabled: boolean): Promise<{ enabled: boolean; nextScanAt?: string }>;
  bulk?(accountIds: string[], action: "scan" | "pause" | "resume"): Promise<{ accepted: number; skipped: number }>;
}

/** MongoDB is both the durable queue and the job state; leases recover work after a process restart. */
export class MongoScanService implements ScanService {
  configure(settings: { automatic: boolean; intervalSeconds: number; accountConcurrency: number }) {
    Object.assign(this.options, settings);
    this.nextScheduleAt = 0;
    this.wake();
  }
  runtime() { return { workerLimit: this.options.accountConcurrency ?? 8, intervalSeconds: this.options.intervalSeconds }; }
  private timer?: ReturnType<typeof setInterval>;
  private dispatching?: Promise<void>;
  private workers = new Set<ScanWorker>();
  private stopping = false;
  private nextScheduleAt = 0;
  constructor(private key: string | undefined, private messageLimit = 100, private delayMs = 300, private readerFactory?: DiscordReaderFactory,
    private options: { automatic: boolean; intervalSeconds: number; discoverySeconds: number; pagesPerChannel: number; accountConcurrency?: number; sliceRequests?: number; sliceMs?: number; events?: LiveEvents } =
      { automatic: false, intervalSeconds: 60, discoverySeconds: 3600, pagesPerChannel: 5, accountConcurrency: 8 }) {}

  async enqueue(accountId: string, automatic = false) {
    if (!validId(accountId)) throw new ScanError("Account not found.", 404);
    if (!this.key) throw new ScanError("Account credential encryption is not configured.", 503);
    const account = await Account.findById(accountId).select("+encryptedCredential").lean();
    if (!account) throw new ScanError("Account not found.", 404);
    if (account.removing || !account.encryptedCredential || account.status === "offline" || account.status === "error") throw new ScanError("Reconnect this account before starting a scan.", 409);
    const existing = await ScanJob.findOne({ accountId, active: true }).lean();
    if (existing) return publicJob(existing);
    try {
      const window = scanWindow();
      const job = await ScanJob.create({ accountId, account: account.alias, status: "queued", active: true, windowStartAt: window.since, windowEndAt: window.until,
        automatic, initialMapping: !account.topologyMappedAt, refreshMembership: !account.topologyMappedAt || !account.nextDiscoveryAt || account.nextDiscoveryAt <= new Date() });
      if (!await Account.exists({ _id: accountId, removing: { $ne: true }, encryptedCredential: account.encryptedCredential })) {
        await ScanJob.deleteOne({ _id: job._id });
        throw new ScanError("Account connection changed. Please refresh the account list.", 409);
      }
      this.wake();
      this.options.events?.publish("scan", publicJob(job));
      if (!automatic) await Account.updateOne({ _id: accountId, removing: { $ne: true } }, { $set: { autoScanEnabled: true } });
      return publicJob(job);
    } catch (error) {
      if ((error as { code?: number }).code !== 11000) throw error;
      const job = await ScanJob.findOne({ accountId, active: true }).lean();
      if (!job) throw new ScanError("Please try starting the scan again.", 409);
      return publicJob(job);
    }
  }
  async list() {
    // Every account keeps its latest state, even when there are more than 100 accounts.
    const [latest, history] = await Promise.all([
      ScanJob.aggregate([{ $sort: { createdAt: -1 } }, { $group: { _id: "$accountId", job: { $first: "$$ROOT" } } }, { $replaceRoot: { newRoot: "$job" } }]),
      ScanJob.find({ active: false }).sort({ createdAt: -1 }).limit(100).lean(),
    ]);
    return [...new Map([...latest, ...history].map((job) => [String(job._id), job])).values()].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()).map(publicJob);
  }
  async setAutomatic(accountId: string, enabled: boolean) {
    if (!validId(accountId)) throw new ScanError("Account not found.", 404);
    const result = await this.bulk([accountId], enabled ? "resume" : "pause");
    if (!result.accepted) throw new ScanError("Account not found.", 404);
    return { enabled, ...(enabled ? { nextScanAt: new Date().toISOString() } : {}) };
  }
  async bulk(accountIds: string[], action: "scan" | "pause" | "resume") {
    const ids = [...new Set(accountIds)];
    if (!ids.length || ids.length > 500 || ids.some((id) => !validId(id))) throw new ScanError("Choose 1–500 accounts.");
    if (action === "scan" && !this.key) throw new ScanError("Account credential encryption is not configured.", 503);
    const accounts = await Account.find({ _id: { $in: ids }, removing: { $ne: true }, ...(action === "scan" ? { status: { $in: ["online", "idle"] }, encryptedCredential: { $exists: true } } : {}) }).select("_id alias topologyMappedAt nextDiscoveryAt").lean();
    const accepted = accounts.map((account) => account._id);
    await Account.updateMany({ _id: { $in: accepted }, removing: { $ne: true } }, { $set: { autoScanEnabled: action !== "pause", ...(action !== "pause" ? { nextScanAt: new Date() } : { autoPausedAt: new Date() }) }, ...(action !== "pause" ? { $unset: { autoPausedAt: 1 } } : {}) });
    if (action === "scan") await this.queueAccounts(accounts, false);
    if (action === "pause") {
      await this.dispatching;
      await ScanJob.updateMany({ accountId: { $in: accepted }, active: true, status: { $in: ["queued", "processing"] } }, { $set: { status: "paused" }, $unset: { leaseId: 1, leaseUntil: 1 } });
      const matching = [...this.workers].filter((worker) => worker.accountId && ids.includes(worker.accountId));
      for (const worker of matching) worker.controller?.abort();
      await Promise.all(matching.map((worker) => worker.promise));
    } else {
      await ScanJob.updateMany({ accountId: { $in: accepted }, active: true, status: "paused" }, { $set: { status: "queued", readyAt: new Date() }, $unset: { leaseId: 1, leaseUntil: 1 } });
      this.wake();
    }
    this.options.events?.publish("accounts", { changed: accepted.length });
    return { accepted: accepted.length, skipped: ids.length - accepted.length };
  }
  private async queueAccounts(accounts: { _id: Types.ObjectId; alias: string; topologyMappedAt?: Date | null; nextDiscoveryAt?: Date | null }[], automatic: boolean) {
    if (!accounts.length) return;
    const now = new Date(); const window = scanWindow(now);
    const jobs = accounts.map((account) => new ScanJob({ accountId: account._id, account: account.alias, status: "queued", active: true, automatic,
      windowStartAt: window.since, windowEndAt: window.until, initialMapping: !account.topologyMappedAt,
      refreshMembership: !account.topologyMappedAt || !account.nextDiscoveryAt || account.nextDiscoveryAt <= now, createdAt: now, updatedAt: now }).toObject());
    try { await ScanJob.bulkWrite(jobs.map((job) => ({ updateOne: { filter: { accountId: job.accountId, active: true }, update: { $setOnInsert: job }, upsert: true } })), { ordered: false, timestamps: false }); }
    catch (error) { if ((error as { code?: number }).code !== 11000) throw error; }
    const connected = await Account.find({ _id: { $in: accounts.map((account) => account._id) }, removing: { $ne: true }, status: { $in: ["online", "idle"] } }).select("_id").lean();
    await ScanJob.deleteMany({ _id: { $in: jobs.map((job) => job._id) }, accountId: { $nin: connected.map((account) => account._id) } });
  }
  async control(jobId: string, action: "pause" | "resume" | "cancel") {
    if (!validId(jobId)) throw new ScanError("Scan job not found.", 404);
    const from: ("paused" | "queued" | "processing")[] = action === "resume" ? ["paused"] : action === "pause" ? ["queued", "processing"] : ["queued", "processing", "paused"];
    const status = action === "resume" ? "queued" : action === "pause" ? "paused" : "cancelled";
    const job = await ScanJob.findOneAndUpdate({ _id: jobId, status: { $in: from }, active: true }, {
      $set: { status, active: action !== "cancel" }, $unset: { leaseId: 1, leaseUntil: 1 },
    }, { returnDocument: "after" });
    if (!job) {
      const existing = await ScanJob.findById(jobId).lean();
      if (!existing) throw new ScanError("Scan job not found.", 404);
      throw new ScanError("This scan has already changed state. Refresh and try again.", 409);
    }
    await Account.updateOne({ _id: job.accountId, removing: { $ne: true } }, { $set: { autoScanEnabled: action === "resume", nextScanAt: new Date(Date.now() + this.options.intervalSeconds * 1000), ...(action !== "resume" ? { autoPausedAt: new Date() } : {}) }, ...(action === "resume" ? { $unset: { autoPausedAt: 1 } } : {}) });
    if (action === "resume") this.wake();
    this.options.events?.publish("scan", publicJob(job));
    this.options.events?.publish("accounts", { id: String(job.accountId) });
    return publicJob(job);
  }
  async cancelAccount(accountId: string) {
    if (!validId(accountId)) return;
    await ScanJob.updateMany({ accountId, active: true }, { $set: { status: "cancelled", active: false }, $unset: { leaseId: 1, leaseUntil: 1 } });
    await this.dispatching;
    const matching = [...this.workers].filter((worker) => worker.accountId === accountId);
    for (const worker of matching) worker.controller?.abort();
    await Promise.all(matching.map((worker) => worker.promise));
  }
  startWorker() {
    if (this.timer) return;
    this.stopping = false;
    this.timer = setInterval(() => this.wake(), 1000);
    this.timer.unref();
    this.wake();
  }
  private wake() {
    if (this.stopping || this.dispatching || !this.timer) return;
    this.dispatching = this.dispatch().catch(() => { /* Durable jobs remain available for the next poll. */ }).finally(() => { this.dispatching = undefined; });
  }
  async close() {
    this.stopping = true;
    for (const worker of this.workers) worker.controller?.abort();
    clearInterval(this.timer); this.timer = undefined;
    await this.dispatching;
    await Promise.all([...this.workers].map((worker) => worker.promise));
  }
  private async dispatch() {
    const concurrency = Math.max(1, Math.min(32, this.options.accountConcurrency ?? 8));
    if (this.workers.size >= concurrency) return;
    if (this.options.automatic && this.key && Date.now() >= this.nextScheduleAt) {
      this.nextScheduleAt = Date.now() + 2000;
      const activeIds = await ScanJob.distinct("accountId", { active: true });
      const due = await Account.find({ _id: { $nin: activeIds }, autoScanEnabled: { $ne: false }, removing: { $ne: true }, status: { $in: ["online", "idle"] }, encryptedCredential: { $exists: true },
        $or: [{ nextScanAt: { $exists: false } }, { nextScanAt: { $lte: new Date() } }] }).select("_id alias topologyMappedAt nextDiscoveryAt").sort({ nextScanAt: 1, _id: 1 }).limit(200).lean();
      if (due.length) {
        await this.queueAccounts(due, true);
        this.options.events?.publish("accounts", { queued: due.length });
      }
    }
    if (this.stopping) return;
    const available = concurrency - this.workers.size;
    const candidates = await ScanJob.find({ active: true, $and: [
      { $or: [{ readyAt: { $exists: false } }, { readyAt: { $lte: new Date() } }] },
      { $or: [{ status: "queued" }, { status: "processing", leaseUntil: { $lt: new Date() } }, { status: "processing", leaseUntil: { $exists: false } }] },
    ] }).sort({ lastServedAt: 1, createdAt: 1, _id: 1 }).limit(available).select("_id").lean();
    for (const candidate of candidates) {
      if (this.stopping) break;
      const worker: ScanWorker = {};
      this.workers.add(worker);
      worker.promise = this.work(worker, candidate._id).catch(() => false).then((worked) => { this.workers.delete(worker); if (worked) this.wake(); });
    }
  }
  private async work(worker: ScanWorker, jobId: Types.ObjectId) {
    const leaseId = randomUUID();
    const job = await ScanJob.findOneAndUpdate({ _id: jobId, active: true, $and: [
      { $or: [{ readyAt: { $exists: false } }, { readyAt: { $lte: new Date() } }] },
      { $or: [{ status: "queued" }, { status: "processing", leaseUntil: { $lt: new Date() } }, { status: "processing", leaseUntil: { $exists: false } }] },
    ] }, {
      $set: { status: "processing", leaseId, leaseUntil: new Date(Date.now() + 60000), lastServedAt: new Date() }, $unset: { error: 1 },
    }, { sort: { lastServedAt: 1, createdAt: 1, _id: 1 }, returnDocument: "after" });
    if (!job) return false;
    this.options.events?.publish("scan", publicJob(job));
    worker.accountId = String(job.accountId);
    const controller = new AbortController();
    worker.controller = controller;
    if (this.stopping) controller.abort();
    const filter = { _id: job._id, status: "processing" as const, leaseId };
    const account = await Account.findById(job.accountId).select("+encryptedCredential").lean();
    const heartbeat = setInterval(() => { void ScanJob.updateOne(filter, { $set: { leaseUntil: new Date(Date.now() + 60000) } }).catch(() => {}); }, 10000);
    heartbeat.unref();
    try {
      if (job.automatic && account?.autoScanEnabled === false && account.autoPausedAt) {
        const paused = await ScanJob.findOneAndUpdate(filter, { $set: { status: "paused" }, $unset: { leaseId: 1, leaseUntil: 1 } }, { returnDocument: "after" });
        if (paused) this.options.events?.publish("scan", publicJob(paused));
        throw new Interrupted();
      }
      if (!job.startedAt) {
        const started = new Date();
        const fresh = scanWindow(started);
        const patch = job.progress === 0 ? { startedAt: started, windowStartAt: fresh.since, windowEndAt: fresh.until } : { startedAt: started };
        if (!(await ScanJob.updateOne(filter, { $set: patch })).matchedCount) throw new Interrupted();
        job.startedAt = started;
        if (job.progress === 0) { job.windowStartAt = fresh.since; job.windowEndAt = fresh.until; }
      }
      const window = scanWindow(job.windowEndAt ?? new Date());
      if (!job.windowEndAt) await ScanJob.updateOne(filter, { $set: { windowStartAt: window.since, windowEndAt: window.until } });
      if (!this.key || !account?.encryptedCredential) throw new ScanError("Saved session is unavailable. Reconnect this account.");
      let session: DiscordSession;
      try { session = JSON.parse(decryptCredential(account.encryptedCredential, this.key)); }
      catch { throw new ScanError("Saved session cannot be decrypted. Reconnect this account."); }
      if (!session.authorization) throw new ScanError("Saved session has no authorization. Reconnect this account.");
      let lastValidatedAt = 0;
      const checkpoint = async () => {
        if (this.stopping) throw new Interrupted();
        const [activeJob, connectedAccount] = await Promise.all([
          ScanJob.exists(filter),
          Account.exists({ _id: account._id, removing: { $ne: true }, encryptedCredential: account.encryptedCredential, status: { $nin: ["offline", "error"] } }),
        ]);
        if (this.stopping || !activeJob) throw new Interrupted();
        if (!connectedAccount) throw new ScanError("Account connection changed. Start a new scan.");
        lastValidatedAt = Date.now();
      };
      // Network-only checkpoints can reuse a recent validation; every storage boundary still validates MongoDB state.
      let validating: Promise<void> | undefined;
      const networkCheckpoint = async () => {
        if (this.stopping || controller.signal.aborted) throw new Interrupted();
        if (Date.now() - lastValidatedAt < 500) return;
        validating ??= checkpoint().finally(() => { validating = undefined; });
        await validating;
      };
      const get = this.readerFactory ? this.readerFactory(session, networkCheckpoint) : discordReader(session, networkCheckpoint, this.delayMs, fetch, undefined, controller.signal);
      const sliceStarted = Date.now(); let requests = 0; let notifiedMessages = -1;
      let snapshot = publicJob(job);
      const stats = await runScanWorkflow({ jobId: String(job._id), accountId: String(account._id),
        get: (path) => abortable(get(path), controller.signal), checkpoint,
        beforeRequest: async (continuation = false) => {
          if (!continuation && (requests >= (this.options.sliceRequests ?? 10) || (requests > 0 && Date.now() - sliceStarted >= (this.options.sliceMs ?? 15000)))) throw new Yielded();
          requests++;
        },
        saveJob: async (patch) => {
          if (!(await ScanJob.updateOne(filter, { $set: patch })).matchedCount) throw new Interrupted();
          snapshot = { ...snapshot, ...Object.fromEntries(Object.entries(patch).filter(([key]) => key in snapshot)), lastActivity: new Date().toISOString() };
          this.options.events?.publish("scan", snapshot);
          if (typeof patch.messages === "number" && patch.messages > notifiedMessages && patch.messages > 0) {
            try { await notifyScan(this.options.events, job, { messages: patch.messages, server: typeof patch.server === "string" ? patch.server : undefined }); notifiedMessages = patch.messages; } catch { /* Retry notification persistence on the next saved page or completion. */ }
          }
        },
        pageSize: this.messageLimit, pagesPerChannel: this.options.pagesPerChannel, discoverySeconds: this.options.discoverySeconds,
      });
      await checkpoint();
      await Account.updateOne({ _id: account._id, encryptedCredential: account.encryptedCredential }, { $set: { servers: stats.servers, channels: stats.channels, mappedChannels: stats.mappedChannels,
        nextScanAt: new Date(Date.now() + (stats.backlog ? 5 : this.options.intervalSeconds) * 1000),
        lastSyncAt: new Date(), status: "online", issue: stats.skipped ? `${stats.skipped} server/channel resources were inaccessible and skipped.` : "" } });
      await ScanJob.updateOne(filter, { $set: { ...stats, active: false, status: stats.skipped ? "restricted" : "completed" }, $unset: { leaseId: 1, leaseUntil: 1 } });
      const status = stats.skipped ? "restricted" : "completed";
      this.options.events?.publish("scan", { ...publicJob(job), ...stats, status, lastActivity: new Date().toISOString() });
      this.options.events?.publish("accounts", { id: String(account._id) });
      try { await notifyScan(this.options.events, job, { ...stats, status }); } catch { /* Scan data remains durable if alert persistence is temporarily unavailable. */ }
    } catch (error) {
      if (error instanceof Yielded) {
        const queued = await ScanJob.findOneAndUpdate(filter, { $set: { status: "queued", readyAt: new Date(Date.now() + 100) }, $inc: { yields: 1 }, $unset: { leaseId: 1, leaseUntil: 1 } }, { returnDocument: "after" });
        if (queued) this.options.events?.publish("scan", publicJob(queued));
      } else if (error instanceof Interrupted || controller.signal.aborted) {
        if (this.stopping) await ScanJob.updateOne(filter, { $set: { status: "queued" }, $unset: { leaseId: 1, leaseUntil: 1 } });
      } else {
        const message = error instanceof DiscordReadError || error instanceof ScanError ? error.message : "The scan could not be saved. Please try again.";
        if (error instanceof DiscordReadError && error.status === 401 && account?.encryptedCredential && await ScanJob.exists(filter)) {
          await Account.updateOne({ _id: account._id, encryptedCredential: account.encryptedCredential }, { $set: { status: "error", issue: message } });
        }
        await ScanJob.updateOne(filter, { $set: { status: "failed", active: false, error: message }, $unset: { leaseId: 1, leaseUntil: 1 } });
        this.options.events?.publish("scan", { ...publicJob(job), status: "failed", error: message, lastActivity: new Date().toISOString() });
        try { await notifyScan(this.options.events, job, { status: "failed", error: message }); } catch { /* Preserve the scan failure even when alert storage is unavailable. */ }
        if (account) await Account.updateOne({ _id: account._id, removing: { $ne: true } }, { $set: { nextScanAt: new Date(Date.now() + this.options.intervalSeconds * 1000) } });
      }
    } finally { clearInterval(heartbeat); worker.controller = undefined; worker.accountId = undefined; }
    return true;
  }
}
