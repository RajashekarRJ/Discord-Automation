import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { ImportError, parseSession, type VerifySession } from "../account-import.js";
import type { AccountStore } from "../account-store.js";
import { encryptCredential } from "../credential-vault.js";

export async function accountRoutes(app: FastifyInstance, options: { accounts: AccountStore; verifySession: VerifySession; encryptionKey?: string; onDisconnect?: (id: string) => Promise<void>; onImported?: (id: string) => Promise<unknown>; onChanged?: () => void }) {
  app.get("/accounts", async () => ({ data: await options.accounts.list(), demo: false }));
  app.post("/accounts/import", { bodyLimit: 64 * 1024, config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (request, reply) => {
    const parsed = z.object({ cookieData: z.string().trim().min(1).max(16000) }).strict().safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Enter cookie/session data smaller than 16 KB." });
    if (!options.encryptionKey) return reply.code(503).send({ error: "Account credential encryption is not configured on the server." });
    try {
      const session = parseSession(parsed.data.cookieData);
      const identity = await options.verifySession(session);
      const account = await options.accounts.save(identity, encryptCredential(JSON.stringify(session), options.encryptionKey));
      try { await options.onImported?.(account.id); } catch { /* The durable due-account scheduler retries initial queueing. */ }
      options.onChanged?.();
      return reply.code(201).send({ data: account, demo: false });
    } catch (error) {
      if (error instanceof ImportError) return reply.code(error.statusCode).send({ error: error.message });
      // Do not log exceptions from credential handling or return upstream response bodies.
      return reply.code(500).send({ error: "Could not save this account. Please try again." });
    }
  });
  app.post<{ Params: { id: string } }>("/accounts/:id/disconnect", async (request, reply) => {
    const account = await options.accounts.disconnect(request.params.id, options.onDisconnect);
    if (account) options.onChanged?.();
    return account ? { data: account, demo: false } : reply.code(404).send({ error: "Account not found." });
  });
  app.post("/accounts/clear", async () => { const result = await options.accounts.clearAll(options.onDisconnect); options.onChanged?.(); return { data: result, demo: false }; });
}
