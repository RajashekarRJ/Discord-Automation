import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { analyzeWorkspace, readableScope, reviewedSignals } from "../insights.js";
import { Channel, IndexedMessage, SignalReview } from "../models/domain.js";
import { withoutDeniedForumChildren } from "../server-catalog.js";
import { scanWindow } from "../scan-window.js";
import type { createWorkspaceSettings } from "../workspace-settings.js";
import type { Config } from "../config.js";
import { generateReply, replyOptions, AIError } from "../ai-replies.js";
import { messageAvatarUrl } from "../message-authors.js";
import { discordServerIconUrl } from "../discord-avatar.js";
import { createHash } from "node:crypto";

const id = z.string().regex(/^[a-f\d]{24}$/i);
const querySchema = z.object({ hours: z.coerce.number().int().min(1).max(24).default(24), accountId: id.optional(), serverId: id.optional(), refresh: z.literal("true").optional() }).strict();
export async function insightRoutes(app: FastifyInstance, { preferences, config, transport }: { preferences: ReturnType<typeof createWorkspaceSettings>; config: Config; transport?: typeof fetch }) {
  // Coalesce concurrent expensive reports; no cached message excerpts survive their original retention boundary.
  const pending = new Map<string, ReturnType<typeof analyzeWorkspace>>();
  const cache = new Map<string, Awaited<ReturnType<typeof analyzeWorkspace>>>();
  async function report(options: z.infer<typeof querySchema>) {
    const { refresh, ...filters } = options;
    const { value, revision } = await preferences.get();
    const scope = await readableScope(filters, true);
    const fingerprint = createHash("sha256").update(scope.channels.map(channel => `${channel._id}:${channel.serverId}`).sort().join(",")).digest("hex");
    const key = JSON.stringify([filters, revision, fingerprint]);
    const cached = cache.get(key); if (!refresh && cached && cached.validUntil > Date.now()) return cached;
    if (pending.has(key)) return pending.get(key)!;
    if (pending.size >= 4) throw new AIError("Other reports are loading. Retry shortly.");
    const promise = analyzeWorkspace({ ...filters, includeKeywords: value.includeKeywords, excludeKeywords: value.excludeKeywords, threshold: value.userThreshold }, scope).then(result => {
      if (cache.size >= 2) cache.delete(cache.keys().next().value!); cache.set(key, result); return result;
    }).finally(() => pending.delete(key));
    pending.set(key, promise); return promise;
  }
  app.get("/analytics", async (request, reply) => {
    const query = querySchema.safeParse(request.query);
    if (!query.success) return reply.code(400).send({ error: "Choose a valid account, server, and 1–24 hour range." });
    try { return { data: (await report(query.data)).analytics, demo: false }; } catch { return reply.code(503).send({ error: "Analytics could not load. Retry shortly." }); }
  });
  app.get("/signals", async (request, reply) => {
    const query = querySchema.safeParse(request.query); if (!query.success) return reply.code(400).send({ error: "Choose valid review filters." });
    try { return { data: await reviewedSignals((await report(query.data)).cases, request.user!.id), demo: false }; }
    catch { return reply.code(503).send({ error: "Security signals could not load. Retry shortly." }); }
  });
  app.post<{ Params: { key: string } }>("/signals/:key/review", async (request, reply) => {
    const parsed = z.object({ status: z.enum(["new", "in-review", "reviewed", "dismissed"]).optional(), note: z.string().trim().min(1).max(2000).optional() }).strict().refine(value => value.status || value.note).safeParse(request.body);
    if (!/^[a-f\d]{40}$/i.test(request.params.key) || !parsed.success) return reply.code(400).send({ error: "Choose a valid review status or a note up to 2,000 characters." });
    if (!(await report({ hours: 24 })).cases.some(signal => signal.id === request.params.key)) return reply.code(404).send({ error: "This signal is no longer present in accessible retained messages." });
    const at = new Date(); const { status, note } = parsed.data;
    await SignalReview.updateOne({ viewerId: request.user!.id, key: request.params.key }, { ...(status ? { $set: { status } } : {}),
      $push: { history: { $each: [{ at, text: note ? "Analyst note added" : `Review status changed to ${status}` }], $slice: -100 }, ...(note ? { notes: { $each: [{ at, text: note }], $slice: -100 } } : {}) } }, { upsert: true });
    return { data: { saved: true }, demo: false };
  });
  app.get("/recommendations", async (request, reply) => {
    const query = querySchema.safeParse(request.query); if (!query.success) return reply.code(400).send({ error: "Choose valid conversation filters." });
    try { return { data: (await report(query.data)).recommendations, demo: false }; }
    catch { return reply.code(503).send({ error: "Conversations could not load. Retry shortly." }); }
  });
  app.post<{ Params: { id: string } }>("/recommendations/:id/reply", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (request, reply) => {
    const options = replyOptions.safeParse(request.body);
    if (!id.safeParse(request.params.id).success || !options.success) return reply.code(400).send({ error: "Choose a conversation and valid reply settings." });
    if (!config.OPENROUTER_API_KEY) return reply.code(503).send({ error: "Add OPENROUTER_API_KEY to the backend environment and restart it to enable AI replies." });
    const scope = await readableScope({}, true); const window = scanWindow();
    const original = await IndexedMessage.findOne({ _id: request.params.id, channelId: { $in: scope.channels.map(channel => channel._id) }, sentAt: { $gte: window.since, $lte: window.until } }).select("text channelId sentAt providerMessageId").lean();
    if (!original?.text) return reply.code(404).send({ error: "This message expired or is no longer readable." });
    const context = options.data.useContext ? await IndexedMessage.find({ channelId: original.channelId, sentAt: { $gte: window.since }, $or: [{ sentAt: { $lt: original.sentAt } }, { sentAt: original.sentAt, providerMessageId: { $lt: original.providerMessageId } }] }).select("text").sort({ sentAt: -1, providerMessageId: -1 }).limit(10).lean() : [];
    try { return { data: await generateReply(config, options.data, original.text, context.map(message => message.text ?? "").reverse(), (await preferences.get()).value.followUps, transport), demo: false }; }
    catch (error) { return reply.code(error instanceof AIError ? error.statusCode : 503).send({ error: error instanceof AIError ? error.message : "AI generation failed. Retry shortly." }); }
  });
  app.get("/search", async (request, reply) => {
    const parsed = z.object({ q: z.string().trim().min(2).max(100) }).strict().safeParse(request.query);
    if (!parsed.success) return reply.code(400).send({ error: "Enter between 2 and 100 characters." });
    const query = parsed.data.q.toLowerCase(); const scope = await readableScope({}, true);
    const literal = new RegExp(parsed.data.q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
    const channelUrl = (channelId: string, serverId: string) => `/channels?server=${encodeURIComponent(serverId)}&channel=${encodeURIComponent(channelId)}`;
    const results: { id: string; kind: string; title: string; description: string; url: string; avatarUrl?: string; time?: string }[] = [];
    const uniqueServers = [...new Map(scope.servers.map(server => [server.providerGuildId || String(server._id), server])).values()];
    for (const server of uniqueServers.filter(server => server.name.toLowerCase().includes(query)).slice(0, 10)) results.push({ id: String(server._id), kind: "server", title: server.name, description: "Discord server", url: `/servers?q=${encodeURIComponent(server.name)}`, avatarUrl: discordServerIconUrl(server.providerGuildId, server.iconHash) });
    const matchingChannels = await withoutDeniedForumChildren(await Channel.find({ serverId: { $in: scope.servers.map(server => server._id) }, present: { $ne: false }, restricted: { $ne: true }, name: literal,
      $or: [{ channelType: { $in: [0, 5, 10, 11, 12, 15, 16] } }, { channelType: { $exists: false } }] }).select("_id serverId name providerChannelId parentProviderChannelId").sort({ _id: 1 }).limit(200).lean());
    const uniqueChannels = [...new Map(matchingChannels.map(channel => [channel.providerChannelId || String(channel._id), channel])).values()];
    for (const channel of uniqueChannels.filter(channel => channel.name.toLowerCase().includes(query)).slice(0, 15)) results.push({ id: String(channel._id), kind: "channel", title: `#${channel.name}`, description: scope.serverById.get(String(channel.serverId))?.name ?? "Server", url: channelUrl(String(channel._id), String(channel.serverId)) });
    const window = scanWindow();
    const messages = await IndexedMessage.find({ channelId: { $in: scope.channels.map(channel => channel._id) }, sentAt: { $gte: window.since, $lte: window.until }, $or: [{ text: literal }, { author: literal }, { authorUsername: literal }, { authorId: parsed.data.q }] }).select("providerMessageId channelId author authorId authorUsername authorAvatarHash authorDiscriminator text sentAt").sort({ sentAt: -1 }).limit(100).lean();
    const seen = new Set<string>(); const users = new Set<string>();
    for (const message of messages) {
      if (seen.has(message.providerMessageId)) continue; seen.add(message.providerMessageId);
      const channel = scope.channelById.get(String(message.channelId))!; const server = scope.serverById.get(String(channel.serverId))!;
      const base = { description: `${server.name} · #${channel.name}`, url: channelUrl(String(channel._id), String(server._id)), avatarUrl: messageAvatarUrl(message), time: message.sentAt.toISOString() };
      if (message.authorId && !users.has(message.authorId) && (message.author.toLowerCase().includes(query) || message.authorUsername?.toLowerCase().includes(query) || message.authorId === parsed.data.q)) { users.add(message.authorId); results.push({ ...base, id: message.authorId, kind: "user", title: message.authorUsername || message.author }); }
      if ((message.text ?? "").toLowerCase().includes(query)) results.push({ ...base, id: String(message._id), kind: "message", title: message.author, description: `${base.description}\n${(message.text ?? "").slice(0, 350)}` });
      if (results.length >= 60) break;
    }
    return { data: results, demo: false };
  });
}
