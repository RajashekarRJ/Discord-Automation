import type { FastifyInstance } from "fastify";
import type { OutgoingHttpHeaders } from "node:http";
import { z } from "zod";
import type { LiveEvents } from "../live-events.js";
import { NotificationReceipt, ScanNotification } from "../models/domain.js";
import { listNotifications, seedScanNotifications } from "../scan-notifications.js";

export async function liveRoutes(app: FastifyInstance, options: { events: LiveEvents; sessionCookie: string }) {
  const clients = new Set<() => void>();
  let seeded: Promise<void> | undefined;
  let nextReconcileAt = 0;
  app.addHook("preClose", async () => { for (const close of clients) close(); });
  app.get("/live", async (request, reply) => {
    if (clients.size >= 200) return reply.code(503).send({ error: "Live updates are busy. Retrying shortly." });
    reply.hijack();
    reply.raw.writeHead(200, { ...reply.getHeaders(), "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive", "X-Accel-Buffering": "no" } as OutgoingHttpHeaders);
    reply.raw.write(`event: ready\ndata: ${JSON.stringify({ at: new Date().toISOString() })}\n\n`);
    const unsubscribe = options.events.subscribe((event, id) => {
      if (!reply.raw.write(`id: ${id}\nevent: update\ndata: ${JSON.stringify(event)}\n\n`)) close();
    });
    let checking = false;
    const heartbeat = setInterval(() => {
      if (checking) return;
      checking = true;
      void (async () => {
        const token = request.cookies[options.sessionCookie];
        const session = token ? await app.sessions.get(token) : null;
        if (!session || !await app.users.findById(session.userId)) { close(); return; }
        reply.raw.write(": heartbeat\n\n");
      })().catch(close).finally(() => { checking = false; });
    }, 15000);
    heartbeat.unref();
    function close() { clearInterval(heartbeat); unsubscribe(); clients.delete(close); if (!reply.raw.writableEnded) reply.raw.end(); }
    clients.add(close); reply.raw.on("close", close); reply.raw.on("error", close);
  });
  app.get("/notifications", async (request, reply) => {
    const parsed = z.object({ limit: z.coerce.number().int().min(1).max(100).default(50), before: z.string().regex(/^\d{13}:[a-f\d]{24}$/i).optional() }).safeParse(request.query);
    if (!parsed.success) return reply.code(400).send({ error: "Choose a valid notification page." });
    if (!seeded && Date.now() >= nextReconcileAt) {
      nextReconcileAt = Date.now() + 30000;
      seeded = seedScanNotifications().catch(() => { nextReconcileAt = 0; }).finally(() => { seeded = undefined; });
    }
    await seeded;
    return listNotifications(request.user!.id, parsed.data);
  });
  app.post("/notifications/read", async (request, reply) => {
    const parsed = z.object({ items: z.array(z.object({ id: z.string().regex(/^[a-f\d]{24}$/i), time: z.iso.datetime() }).strict()).min(1).max(100) }).strict().safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Choose up to 100 notifications." });
    const notes = await ScanNotification.find({ _id: { $in: parsed.data.items.map((item) => item.id) } }).select("_id updatedAt").lean();
    const seen = new Map(parsed.data.items.map((item) => [item.id, Date.parse(item.time)]));
    if (notes.length) await NotificationReceipt.bulkWrite(notes.map((note) => ({ updateOne: {
      filter: { userId: request.user!.id, notificationId: note._id }, update: { $max: { readAt: new Date(Math.min(seen.get(String(note._id))!, note.updatedAt.getTime())) } }, upsert: true,
    } })));
    return { data: { read: notes.length }, demo: false };
  });
}
