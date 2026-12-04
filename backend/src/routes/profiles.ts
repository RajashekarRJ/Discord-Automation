import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Account, Channel, IndexedMessage, Server, UserProfileNote } from "../models/domain.js";
import { discordAvatarUrl } from "../discord-avatar.js";
import { serverMemberships, withoutDeniedForumChildren } from "../server-catalog.js";
import { scanWindow } from "../scan-window.js";
import type { createMemberProfiles } from "../member-profiles.js";
import { ProfileActionError, type createProfileActions } from "../profile-actions.js";
import type { createChannelHistory } from "../channel-history.js";
import { messageAuthorFields } from "../message-authors.js";

const paramsSchema = z.object({ channelId: z.string().regex(/^[a-f\d]{24}$/i), userId: z.string().regex(/^\d{5,22}$/) });
class ProfileAccessError extends Error { constructor(message: string, public status: number) { super(message); } }
async function context(params: z.infer<typeof paramsSchema>, history?: ReturnType<typeof createChannelHistory>, messageId?: string) {
  const channel = await Channel.findOne({ _id: params.channelId, present: { $ne: false } }).lean();
  if (!channel || !await Server.exists({ _id: channel.serverId, active: true })) throw new ProfileAccessError("Channel not found.", 404);
  const memberships = await serverMemberships(String(channel.serverId));
  let readable = await withoutDeniedForumChildren(await Channel.find({ serverId: { $in: memberships.map((server) => server._id) }, present: { $ne: false }, restricted: { $ne: true },
    ...(channel.providerChannelId ? { providerChannelId: channel.providerChannelId } : { _id: channel._id }) }).select("_id serverId parentProviderChannelId").lean());
  if (!readable.length) throw new ProfileAccessError("This channel is not accessible.", 403);
  const window = scanWindow();
  let author: { author: string; authorUsername?: string | null; authorDiscriminator?: string | null; authorAvatarHash?: string | null } | null = await IndexedMessage.findOne({ channelId: { $in: readable.map((entry) => entry._id) }, authorId: params.userId, sentAt: { $gte: window.since, $lte: window.until } })
    .sort({ sentAt: -1 }).select("author authorUsername authorDiscriminator authorAvatarHash").lean();
  if (!author && messageId && channel.providerChannelId && history) {
    const accountByServer = new Map(memberships.map(server => [String(server._id), server.accountId]));
    const result = await history.refresh({ providerChannelId: channel.providerChannelId, source: "discord", messageId, limit: 1,
      sources: readable.flatMap(source => { const accountId = accountByServer.get(String(source.serverId)); return accountId ? [{ ...source, accountId }] : []; }),
      accountIds: memberships.filter(server => readable.some(source => String(source.serverId) === String(server._id))).map(server => server.accountId) });
    const denied = new Set(result.deniedIds ?? []);
    readable = await withoutDeniedForumChildren(await Channel.find({ _id: { $in: readable.filter(source => !denied.has(String(source._id))).map(source => source._id) }, present: { $ne: false }, restricted: { $ne: true } }).select("_id serverId parentProviderChannelId").lean());
    if (!readable.length || result.sourceId && !readable.some(source => String(source._id) === result.sourceId)) throw new ProfileAccessError("This channel is not accessible.", 403);
    if (result.error) throw new ProfileAccessError("Could not verify this message author with Discord. Try again shortly.", 503);
    const message = result.messages?.find(message => message.id === messageId && message.author.id === params.userId);
    if (message) author = { author: message.author.global_name || message.author.username, ...messageAuthorFields(message.author) };
  }
  if (!author) throw new ProfileAccessError("This author is not in the available channel history.", 404);
  const sourceIds = new Set(readable.map((entry) => String(entry.serverId)));
  return { author, guildId: memberships[0]?.providerGuildId, accountIds: memberships.filter((entry) => sourceIds.has(String(entry._id))).map((entry) => entry.accountId) };
}
export async function profileRoutes(app: FastifyInstance, options: { profiles: ReturnType<typeof createMemberProfiles>; actions: ReturnType<typeof createProfileActions>; history?: ReturnType<typeof createChannelHistory> }) {
  app.get("/channels/:channelId/users/:userId/profile", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const parsed = paramsSchema.safeParse(request.params); if (!parsed.success) return reply.code(400).send({ error: "Choose a valid message author." });
    const query = z.object({ accountId: z.string().regex(/^[a-f\d]{24}$/i).optional(), messageId: z.string().regex(/^\d{5,22}$/).optional() }).strict().safeParse(request.query);
    if (!query.success) return reply.code(400).send({ error: "Choose a connected account." });
    try {
      const source = await context(parsed.data, options.history, query.data.messageId);
      const accounts = await Account.find({ _id: { $in: source.accountIds }, removing: { $ne: true }, status: { $in: ["online", "idle"] }, encryptedCredential: { $exists: true } }).select("_id alias providerUserId avatarHash discriminator").sort({ _id: 1 }).lean();
      const actor = query.data.accountId ? accounts.find(a => String(a._id) === query.data.accountId) : accounts[0];
      if (query.data.accountId && !actor) throw new ProfileAccessError("That account cannot access this channel.", 403);
      const [profile, note] = await Promise.all([options.profiles({ userId: parsed.data.userId, guildId: source.guildId, accountIds: actor ? [actor._id] : [], fallback: source.author }),
        UserProfileNote.findOne({ viewerId: request.user!.id, userId: parsed.data.userId }).select("note").lean()]);
      return { data: { ...profile, note: note?.note ?? "", actingAccountId: actor ? String(actor._id) : undefined,
        accounts: accounts.map(a => ({ id: String(a._id), name: a.alias, avatarUrl: a.providerUserId ? discordAvatarUrl({ id: a.providerUserId, avatar: a.avatarHash, discriminator: a.discriminator ?? undefined }) : undefined })) }, demo: false };
    } catch (error) { if (error instanceof ProfileAccessError) return reply.code(error.status).send({ error: error.message }); throw error; }
  });
  app.post("/channels/:channelId/users/:userId/actions", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const params = paramsSchema.safeParse(request.params);
    const body = z.object({ accountId: z.string().regex(/^[a-f\d]{24}$/i), action: z.enum(["friend", "message"]), messageId: z.string().regex(/^\d{5,22}$/).optional() }).strict().safeParse(request.body);
    if (!params.success || !body.success) return reply.code(400).send({ error: "Choose an account and a profile action." });
    try {
      const source = await context(params.data, options.history, body.data.messageId);
      if (!source.accountIds.some(id => String(id) === body.data.accountId)) throw new ProfileAccessError("That account cannot access this channel.", 403);
      const result = await options.actions(body.data.accountId, params.data.userId, body.data.action);
      options.profiles.invalidate();
      return { data: result, demo: false };
    } catch (error) {
      if (error instanceof ProfileAccessError || error instanceof ProfileActionError) return reply.code(error.status).send({ error: error.message });
      throw error;
    }
  });
  app.post("/channels/:channelId/users/:userId/note", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const params = paramsSchema.safeParse(request.params); const body = z.object({ note: z.string().max(2000), messageId: z.string().regex(/^\d{5,22}$/).optional() }).strict().safeParse(request.body);
    if (!params.success || !body.success) return reply.code(400).send({ error: "Enter a private note up to 2,000 characters." });
    try {
      await context(params.data, options.history, body.data.messageId);
      await UserProfileNote.updateOne({ viewerId: request.user!.id, userId: params.data.userId }, { $set: { note: body.data.note } }, { upsert: true, runValidators: true });
      return { data: { note: body.data.note }, demo: false };
    } catch (error) { if (error instanceof ProfileAccessError) return reply.code(error.status).send({ error: error.message }); throw error; }
  });
}
