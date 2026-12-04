import pino from "pino";

export function createLogger(env: string) {
  return pino({
    level: env === "test" ? "silent" : "info",
    redact: ["req.headers.cookie", "req.headers.authorization", "req.body", "*.password", "*.passwordHash", "*.cookieData", "*.encryptedCredential"],
    ...(env === "development" ? { transport: { target: "pino-pretty" } } : {}),
  });
}
