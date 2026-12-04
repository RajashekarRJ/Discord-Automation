import { NotificationReceipt, ScanNotification, ScanJob } from "./models/domain.js";
import type { LiveEvents } from "./live-events.js";

export function publicNotification(note: { _id: unknown; accountId: unknown; jobId: unknown; title: string; body: string; tone: string; messages: number; updatedAt: Date }, readAt?: Date) {
  return { id: String(note._id), accountId: String(note.accountId), jobId: String(note.jobId), title: note.title, body: note.body,
    tone: note.tone, messages: note.messages, time: note.updatedAt.toISOString(), read: !!readAt && readAt >= note.updatedAt };
}
export async function notifyScan(events: LiveEvents | undefined, job: { _id: unknown; accountId: unknown; account?: string | null }, patch: { messages?: number; skipped?: number; status?: string; server?: string; error?: string }) {
  const key = `scan:${job._id}`;
  const existing = await ScanNotification.findOne({ key }).lean();
  const messages = Math.max(existing?.messages ?? 0, patch.messages ?? 0);
  const status = patch.status ?? existing?.status ?? "processing";
  const attention = status === "failed" || status === "restricted";
  const delta = messages - (existing?.messages ?? 0);
  if (delta <= 0 && (!attention || existing?.status === status)) return;
  const tone = status === "failed" ? "danger" : attention ? "warn" : "info";
  const note = await ScanNotification.findOneAndUpdate({ key }, { $set: {
    accountId: String(job.accountId), jobId: String(job._id), messages, status, tone,
    title: attention ? `${job.account ?? "Account"}: scan ${status}` : `${job.account ?? "Account"}: new messages`,
    body: patch.error || `${messages} new messages saved${patch.server ? ` · ${patch.server}` : ""}${patch.skipped ? ` · ${patch.skipped} resources restricted` : ""}`,
  } }, { upsert: true, returnDocument: "after" });
  if (note) events?.publish("notification", { ...publicNotification(note), newMessages: delta });
}

export async function listNotifications(userId: string, options: { limit: number; before?: string }) {
  const [time, id] = options.before?.split(":") ?? [];
  const query = options.before ? { $or: [{ updatedAt: { $lt: new Date(Number(time)) } }, { updatedAt: new Date(Number(time)), _id: { $lt: id } }] } : {};
  const notes = await ScanNotification.find(query).sort({ updatedAt: -1, _id: -1 }).limit(options.limit + 1).lean();
  const visible = notes.slice(0, options.limit);
  const receipts = await NotificationReceipt.find({ userId, notificationId: { $in: visible.map((note) => note._id) } }).lean();
  const byId = new Map(receipts.map((receipt) => [String(receipt.notificationId), receipt.readAt]));
  const [counts] = await ScanNotification.aggregate<{ unread: number }>([
    { $lookup: { from: NotificationReceipt.collection.name, let: { noteId: "$_id", modified: "$updatedAt" }, pipeline: [
      { $match: { userId, $expr: { $and: [{ $eq: ["$notificationId", "$$noteId"] }, { $gte: ["$readAt", "$$modified"] }] } } }, { $limit: 1 },
    ], as: "receipt" } }, { $match: { receipt: { $size: 0 } } }, { $count: "unread" },
  ]);
  return { data: visible.map((note) => publicNotification(note, byId.get(String(note._id)))), demo: false,
    unread: counts?.unread ?? 0, nextCursor: notes.length > options.limit ? `${visible.at(-1)!.updatedAt.getTime()}:${visible.at(-1)!._id}` : null };
}

export async function seedScanNotifications() {
  const jobs = await ScanJob.find({ updatedAt: { $gte: new Date(Date.now() - 86400000) },
    $or: [{ messages: { $gt: 0 } }, { status: { $in: ["restricted", "failed"] } }] }).sort({ updatedAt: -1 }).limit(500).select("accountId account messages skipped status error createdAt updatedAt").lean();
  const existing = await ScanNotification.find({ key: { $in: jobs.map((job) => `scan:${job._id}`) } }).select("key messages status").lean();
  const byKey = new Map(existing.map((note) => [note.key, note]));
  const updates = jobs.flatMap((job) => {
    const key = `scan:${job._id}`; const previous = byKey.get(key);
    const attention = job.status === "restricted" || job.status === "failed";
    if (previous && previous.messages >= (job.messages ?? 0) && (!attention || previous.status === job.status)) return [];
    const fields = {
    accountId: job.accountId, jobId: job._id, title: `${job.account}: ${job.status === "completed" ? "new messages" : `scan ${job.status}`}`,
    body: job.error || `${job.messages ?? 0} new messages saved · ${job.skipped ?? 0} resources restricted`,
    tone: job.status === "failed" ? "danger" : job.status === "restricted" ? "warn" : "info", status: job.status, messages: job.messages ?? 0,
    createdAt: job.createdAt, updatedAt: job.updatedAt,
    };
    return [{ updateOne: previous ? { filter: { key, messages: { $lte: fields.messages } }, update: { $set: fields }, upsert: false } : { filter: { key }, update: { $setOnInsert: fields }, upsert: true } }];
  });
  if (updates.length) await ScanNotification.bulkWrite(updates, { ordered: false, timestamps: false });
}
