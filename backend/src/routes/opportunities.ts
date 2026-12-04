import type { FastifyInstance } from "fastify";
import { loadOpportunities, opportunityQuery } from "../opportunities.js";
import type { createOpportunityDiscovery } from "../opportunity-discovery.js";
import { Channel, OpportunityForum } from "../models/domain.js";
import { classifyOpportunity } from "../opportunity-rules.js";
import { cachedOriginal, cacheOpportunityDto, originalSourceAllowed } from "../opportunity-originals.js";

export async function opportunityRoutes(app: FastifyInstance, options: { discovery?: ReturnType<typeof createOpportunityDiscovery> }) {
  app.get("/opportunities", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const parsed = opportunityQuery.safeParse(request.query);
    if (!parsed.success) return reply.code(400).send({ error: "Choose valid opportunity filters and a message page." });
    try {
      options.discovery?.ensure();
      const loaded = await loadOpportunities(parsed.data);
      return { ...loaded, ...(options.discovery ? { discovery: await options.discovery.status() } : {}) };
    } catch { return reply.code(503).send({ error: "Opportunities could not load. Retry shortly." }); }
  });
  app.post("/opportunities/refresh", async (_request, reply) => {
    reply.header("Cache-Control", "no-store");
    await options.discovery?.refresh();
    return { ok: true };
  });
  app.get<{ Params: { channelId: string; messageId: string } }>("/opportunities/forum/:channelId/:messageId", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const { channelId, messageId } = request.params;
    if (!/^[a-f\d]{24}$/i.test(channelId) || !/^\d{5,22}$/.test(messageId)) return reply.code(400).send({ error: "Choose a valid original post." });
    const record = await OpportunityForum.findOne({ channelId, providerMessageId: messageId }).select("_id").lean();
    if (!record) return reply.code(404).send({ error: "This opportunity is no longer available." });
    const source = await originalSourceAllowed(channelId);
    if (source) {
      const cached = await cachedOriginal(messageId, source.channel.providerChannelId);
      const match = cached && classifyOpportunity(cached.message.text, source.channel.name, cached.message.embeds);
      if (cached && match && await originalSourceAllowed(channelId)) {
        reply.header("X-Original-Cache", "HIT");
        return { data: { message: { ...cached.message, channelId }, ...match, contentCached: true, contentExpiresAt: cached.expiresAt.toISOString() }, demo: false };
      }
    }
    // Reuse the same authorization, permission fallback and direct-history transport as the channel viewer.
    const result = await app.inject({ url: `/api/channels/${channelId}/messages?source=discord&messageId=${messageId}`, headers: request.headers.cookie ? { cookie: request.headers.cookie } : {} });
    if (result.statusCode !== 200) return reply.code(result.statusCode).send(result.json());
    const payload = result.json(), message = payload.data?.[0];
    const channel = await Channel.findById(channelId).select("name").lean();
    const match = message && classifyOpportunity(message.text ?? "", channel?.name ?? "", message.embeds ?? []);
    if (!match) {
      await OpportunityForum.deleteOne({ _id: record._id });
      return reply.code(404).send({ error: "The original post was deleted or no longer states paid work or a profit project." });
    }
    const validSource = await originalSourceAllowed(channelId);
    const expiresAt = validSource && await cacheOpportunityDto(validSource.accountId, validSource.channel.providerChannelId!, message, validSource.channel.providerLastMessageId ?? messageId);
    reply.header("X-Original-Cache", "MISS");
    return { data: { message, ...match, contentCached: !!expiresAt, contentExpiresAt: expiresAt?.toISOString() }, demo: false };
  });
}

