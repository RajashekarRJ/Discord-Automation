import { z } from "zod";

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().default(4001),
  // Comma-separated list of allowed browser origins.
  WEB_ORIGIN: z.string().default("http://localhost:3000,http://localhost:3100"),
  MONGODB_URI: z.string().min(1),
  MONGODB_DB_NAME: z.string().default("communeai"),
  MONGODB_DNS_FALLBACK: z.enum(["true", "false"]).default("true").transform(value => value === "true"),
  ACCOUNT_ENCRYPTION_KEY: z.string().optional().refine((key) => !key || /^[A-Za-z0-9+/]{43}=$/.test(key), "Use a base64-encoded 32-byte encryption key."),
  SCAN_MESSAGE_LIMIT: z.coerce.number().int().min(1).max(100).default(100),
  SCAN_REQUEST_DELAY_MS: z.coerce.number().int().min(0).max(5000).default(300),
  SCAN_INTERVAL_SECONDS: z.coerce.number().int().min(10).max(86400).default(60),
  SCAN_DISCOVERY_INTERVAL_SECONDS: z.coerce.number().int().min(60).max(604800).default(3600),
  SCAN_PAGES_PER_CHANNEL: z.coerce.number().int().min(1).max(100).default(5),
  SCAN_ACCOUNT_CONCURRENCY: z.coerce.number().int().min(1).max(32).default(8),
  SCAN_SLICE_REQUESTS: z.coerce.number().int().min(4).max(100).default(10),
  SCAN_SLICE_SECONDS: z.coerce.number().min(1).max(300).default(15),
  SCAN_AUTO_ENABLED: z.enum(["true", "false"]).default("true").transform((value) => value === "true"),
  // When unset, development falls back to in-memory sessions (lost on restart); production requires it.
  REDIS_URL: z.string().optional(),
  OPENROUTER_API_KEY: z.string().optional(),
  OPENROUTER_MODEL: z.string().default("openai/gpt-4o-mini"),
  SESSION_TTL_HOURS: z.coerce.number().default(12),
  REMEMBER_TTL_DAYS: z.coerce.number().default(30),
  LOGIN_RATE_LIMIT: z.coerce.number().default(5), // attempts per minute
  // Comma-separated proxy IPs/CIDRs whose X-Forwarded-For is trusted for client IPs (rate limiting).
  // Leave empty unless a reverse proxy in front of the API sets X-Forwarded-For.
  // Comma-separated IPs/CIDRs allowed to sign in (e.g. 127.0.0.1,::1,192.168.1.0/24). Empty = any client.
  LOGIN_ALLOWED_IPS: z
    .string()
    .optional()
    .transform((v) => (v ?? "").split(",").map((s) => s.trim()).filter(Boolean)),
  TRUST_PROXY: z
    .string()
    .optional()
    .transform((v) => (v ?? "").split(",").map((s) => s.trim()).filter(Boolean)),
});

export type Config = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const bad = parsed.error.issues.map((i) => i.path.join(".")).join(", ");
    throw new Error(`Invalid environment configuration: ${bad}`);
  }
  return parsed.data;
}
