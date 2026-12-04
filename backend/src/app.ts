import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import rateLimit from "@fastify/rate-limit";
import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import type { Redis } from "ioredis";
import type { Config } from "./config.js";
import { cookieName } from "./cookies.js";
import { createLogger } from "./logger.js";
import { accountRoutes } from "./routes/accounts.js";
import { authRoutes } from "./routes/auth.js";
import type { SessionStore } from "./sessions.js";
import type { AdminUser, UserRepo } from "./users.js";
import { createMongoAccounts, type AccountStore } from "./account-store.js";
import { verifyDiscordSession, type VerifySession } from "./account-import.js";
import { MongoScanService, type ScanService } from "./scan-service.js";
import { scanRoutes } from "./routes/scans.js";
import type { DiscordReaderFactory } from "./discord-reader.js";
import { createServerIconRefresher } from "./server-icons.js";
import { overviewRoutes } from "./routes/overview.js";
import { createMessageAuthorEnricher } from "./message-authors.js";
import { LiveEvents } from "./live-events.js";
import { liveRoutes } from "./routes/live.js";
import { createMemberProfiles } from "./member-profiles.js";
import { profileRoutes } from "./routes/profiles.js";
import { createMemberPresence } from "./member-presence.js";
import { createProfileActions } from "./profile-actions.js";
import { createChannelHistory } from "./channel-history.js";
import { createForumPosts } from "./forum-posts.js";
import { forumRoutes } from "./routes/forums.js";
import { createWorkspaceSettings, intervalSeconds } from "./workspace-settings.js";
import { workspaceRoutes } from "./routes/workspace.js";
import { insightRoutes } from "./routes/insights.js";
import { initializeDatabase } from "./database-startup.js";
import { createOpportunityDiscovery } from "./opportunity-discovery.js";
import { removeAccountOriginals } from "./opportunity-originals.js";
import { opportunityRoutes } from "./routes/opportunities.js";
import { setTimeout as sleep } from "node:timers/promises";

declare module "fastify" {
  interface FastifyRequest { user?: AdminUser }
  interface FastifyInstance {
    users: UserRepo;
    sessions: SessionStore;
    requireUser: (req: FastifyRequest, reply: FastifyReply) => Promise<void>;
  }
}

export interface Deps {
  scans?: ScanService;
  scanReader?: DiscordReaderFactory;
  enableScanWorker?: boolean;
  enableChannelHistory?: boolean;
  enableOpportunityDiscovery?: boolean;
  accounts?: AccountStore;
  verifySession?: VerifySession;
  users: UserRepo;
  sessions: SessionStore;
  /** Backs the rate limiter so limits survive restarts; in-memory when omitted. */
  redis?: Redis;
  events?: LiveEvents;
  profilePresence?: ReturnType<typeof createMemberPresence>;
  profileActionTransport?: typeof fetch;
  aiTransport?: typeof fetch;
}

export async function buildApp(config: Config, deps: Deps) {
  // Only trust X-Forwarded-For from configured proxies; otherwise req.ip is the socket address and can't be spoofed.
  const app = Fastify({
    loggerInstance: createLogger(config.NODE_ENV),
    bodyLimit: 16 * 1024,
    trustProxy: config.TRUST_PROXY.length > 0 ? config.TRUST_PROXY : false,
  });
  const name = cookieName(config);
  const events = deps.events ?? new LiveEvents();
  const workerEnabled = deps.enableScanWorker ?? config.NODE_ENV !== "test";
  const scans = deps.scans ?? new MongoScanService(config.ACCOUNT_ENCRYPTION_KEY, config.SCAN_MESSAGE_LIMIT, config.SCAN_REQUEST_DELAY_MS, deps.scanReader, {
    automatic: workerEnabled && config.SCAN_AUTO_ENABLED, intervalSeconds: config.SCAN_INTERVAL_SECONDS,
    discoverySeconds: config.SCAN_DISCOVERY_INTERVAL_SECONDS, pagesPerChannel: config.SCAN_PAGES_PER_CHANNEL,
    accountConcurrency: config.SCAN_ACCOUNT_CONCURRENCY,
    sliceRequests: config.SCAN_SLICE_REQUESTS, sliceMs: config.SCAN_SLICE_SECONDS * 1000, events,
  });
  const verifySession = deps.verifySession ?? verifyDiscordSession;
  const accounts = deps.accounts ?? createMongoAccounts(config.ACCOUNT_ENCRYPTION_KEY, verifySession);
  const serverIcons = createServerIconRefresher(config.ACCOUNT_ENCRYPTION_KEY, deps.scanReader);
  const profiles = createMemberProfiles(config.ACCOUNT_ENCRYPTION_KEY, deps.scanReader, deps.profilePresence ?? (config.NODE_ENV === "test" ? undefined : createMemberPresence()));
  const profileActions = createProfileActions(config.ACCOUNT_ENCRYPTION_KEY, deps.scanReader, deps.profileActionTransport);
  const channelHistory = (deps.enableChannelHistory ?? config.NODE_ENV !== "test") ? createChannelHistory(config.ACCOUNT_ENCRYPTION_KEY, deps.scanReader, providerChannelId => events.publish("channels", { providerChannelId })) : undefined;
  const forumPosts = createForumPosts(config.ACCOUNT_ENCRYPTION_KEY, deps.scanReader, providerChannelId => events.publish("channels", { providerChannelId }));
  const opportunityDiscovery = (deps.enableOpportunityDiscovery ?? config.NODE_ENV !== "test") ? createOpportunityDiscovery(forumPosts, () => events.publish("opportunities", {}), { history: channelHistory }) : undefined;
  const preferences = createWorkspaceSettings(config);
  if (workerEnabled) app.addHook("onReady", async () => {
    const { value } = await initializeDatabase(() => preferences.get(), { disconnect: async () => {}, sleep, warn: seconds => app.log.warn(`MongoDB preferences are temporarily unavailable. Retrying in ${seconds}s.`) });
    scans.configure?.({ automatic: config.SCAN_AUTO_ENABLED && value.autoIndex, intervalSeconds: intervalSeconds(value.scanInterval), accountConcurrency: Number(value.concurrentJobs) });
    scans.startWorker();
    opportunityDiscovery?.ensure();
  });
  app.addHook("onClose", async () => { await forumPosts.close(); await channelHistory?.close(); await opportunityDiscovery?.close(); await scans.close(); await accounts.close?.(); await serverIcons.close(); await profiles.close(); });
  const origins = config.WEB_ORIGIN.split(",").map((o) => o.trim());

  app.decorate("users", deps.users);
  app.decorate("sessions", deps.sessions);

  await app.register(cors, { origin: origins, credentials: true });
  await app.register(cookie);
  await app.register(rateLimit, { global: false, ...(deps.redis ? { redis: deps.redis } : {}) });

  // Cookies are SameSite=Lax; additionally refuse state-changing requests from any other origin.
  app.addHook("onRequest", async (req, reply) => {
    if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS") return;
    const origin = req.headers.origin;
    if (origin && !origins.includes(origin)) return reply.code(403).send({ error: "Forbidden." });
  });

  app.decorate("requireUser", async (req: FastifyRequest, reply: FastifyReply) => {
    const token = req.cookies[name];
    const session = token ? await deps.sessions.get(token) : null;
    const user = session ? await deps.users.findById(session.userId) : null;
    if (!user) return reply.code(401).send({ error: "Not signed in." });
    req.user = user;
  });

  app.get("/health", async () => ({ ok: true }));
  await app.register(authRoutes, { config, prefix: "/api/auth" });
  // Every other /api route lives in a plugin that requires a session.
  await app.register(async (api) => {
    api.addHook("preHandler", api.requireUser);
    await api.register(accountRoutes, { accounts, verifySession, encryptionKey: config.ACCOUNT_ENCRYPTION_KEY, onDisconnect: async (id: string) => { profiles.disconnect(id); await forumPosts.disconnect(id); await channelHistory?.disconnect(id); if (opportunityDiscovery) await opportunityDiscovery.disconnect(id); else await removeAccountOriginals(id); await scans.cancelAccount(id); },
      onChanged: () => events.publish("accounts", {}),
      ...(workerEnabled && config.SCAN_AUTO_ENABLED ? { onImported: (id: string) => scans.enqueue(id, true) } : {}) });
    await api.register(scanRoutes, { scans, refreshServerIcons: serverIcons, channelHistory,
      onHistoryCleared: (before: string) => events.publish("scan-history-cleared", { before }),
      workerLimit: config.SCAN_ACCOUNT_CONCURRENCY, intervalSeconds: config.SCAN_INTERVAL_SECONDS,
      enrichAuthors: createMessageAuthorEnricher(config.ACCOUNT_ENCRYPTION_KEY, deps.scanReader) });
    await api.register(overviewRoutes);
    await api.register(workspaceRoutes, { preferences, scans, config });
    await api.register(insightRoutes, { preferences, config, transport: deps.aiTransport });
    await api.register(opportunityRoutes, { discovery: opportunityDiscovery });
    await api.register(forumRoutes, { posts: forumPosts });
    await api.register(profileRoutes, { profiles, actions: profileActions, history: channelHistory });
    await api.register(liveRoutes, { events, sessionCookie: name });
  }, { prefix: "/api" });
  return app;
}
