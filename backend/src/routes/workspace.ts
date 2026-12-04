import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Draft } from "../models/domain.js";
import { workspaceSettingsSchema, intervalSeconds, type createWorkspaceSettings } from "../workspace-settings.js";
import type { ScanService } from "../scan-service.js";
import type { Config } from "../config.js";

const draftBody = z.object({ title: z.string().trim().min(1).max(160), body: z.string().max(12000), folder: z.string().trim().min(1).max(60),
  tags: z.array(z.string().trim().min(1).max(40)).max(20), status: z.enum(["ready", "draft", "edited"]), template: z.boolean().default(false) }).strict();
const draftChange = z.object({ revision: z.number().int().nonnegative(), action: z.enum(["save", "trash", "restore", "delete", "used"]), value: draftBody.optional() }).strict();
const dto = (draft: { _id: unknown; title: string; body?: string | null; folder?: string | null; tags: string[]; status?: string | null; template?: boolean | null; trashed?: boolean | null; revision?: number | null; updatedAt: Date; lastUsedAt?: Date | null }) => ({
  id: String(draft._id), title: draft.title, body: draft.body ?? "", folder: draft.folder ?? "General", tags: draft.tags, status: draft.status, template: !!draft.template,
  trashed: !!draft.trashed, revision: draft.revision ?? 0, updatedAt: draft.updatedAt.toISOString(), lastUsed: draft.lastUsedAt?.toISOString(),
});
export async function workspaceRoutes(app: FastifyInstance, { preferences, scans, config }: { preferences: ReturnType<typeof createWorkspaceSettings>; scans: ScanService; config: Config }) {
  app.get("/settings", async () => { const settings = await preferences.get(); return { data: settings.value, revision: settings.revision, demo: false }; });
  app.post("/settings", async (request, reply) => {
    const parsed = z.object({ revision: z.number().int().nonnegative(), value: workspaceSettingsSchema }).strict().safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Choose valid workspace settings. Message and analysis retention is fixed at 24 hours." });
    const saved = await preferences.save(parsed.data.value, parsed.data.revision);
    if (!saved) return reply.code(409).send({ error: "Settings changed in another tab. Reload before saving again." });
    scans.configure?.({ automatic: config.SCAN_AUTO_ENABLED && saved.value.autoIndex, intervalSeconds: intervalSeconds(saved.value.scanInterval), accountConcurrency: Number(saved.value.concurrentJobs) });
    return { data: saved.value, revision: saved.revision, demo: false };
  });
  app.get("/ai/status", async () => ({ data: { configured: !!config.OPENROUTER_API_KEY, provider: "OpenRouter", model: config.OPENROUTER_MODEL }, demo: false }));
  app.get("/drafts", async request => ({ data: (await Draft.find({ viewerId: request.user!.id }).sort({ updatedAt: -1 }).limit(1000).lean()).map(dto), demo: false }));
  app.post("/drafts", async (request, reply) => {
    const parsed = draftBody.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Enter a title, up to 12,000 characters, and valid draft fields." });
    if (await Draft.countDocuments({ viewerId: request.user!.id }) >= 1000) return reply.code(409).send({ error: "The workspace has 1,000 drafts. Remove unwanted drafts before creating another." });
    const draft = await Draft.create({ ...parsed.data, viewerId: request.user!.id });
    return reply.code(201).send({ data: dto(draft), demo: false });
  });
  app.post<{ Params: { id: string } }>("/drafts/:id", async (request, reply) => {
    const parsed = draftChange.safeParse(request.body);
    if (!/^[a-f\d]{24}$/i.test(request.params.id) || !parsed.success || (parsed.data.action === "save" && !parsed.data.value)) return reply.code(400).send({ error: "Choose a valid draft action." });
    const { revision, action, value } = parsed.data;
    const filter = { _id: request.params.id, viewerId: request.user!.id, revision };
    if (action === "delete") {
      const removed = await Draft.deleteOne({ ...filter, trashed: true });
      return removed.deletedCount ? { data: { id: request.params.id, removed: true }, demo: false } : reply.code(409).send({ error: "Only an unchanged draft in Trash can be deleted. Reload the draft list." });
    }
    const draft = await Draft.findOneAndUpdate({ ...filter, ...(action === "save" ? { trashed: false } : {}) }, { $set: action === "save" ? value : action === "used" ? { lastUsedAt: new Date() } : { trashed: action === "trash" }, $inc: { revision: 1 } }, { returnDocument: "after" }).lean();
    if (!draft) return reply.code(409).send({ error: "This draft changed or was removed in another tab. Reload before saving." });
    return { data: dto(draft), demo: false };
  });
}
