import type { CookieSerializeOptions } from "@fastify/cookie";
import type { Config } from "./config.js";

// The __Host- prefix (Secure, Path=/, no Domain) is only usable over HTTPS, i.e. in production.
export const cookieName = (c: Config) => (c.NODE_ENV === "production" ? "__Host-communeai_sid" : "communeai_sid");

export const cookieOptions = (c: Config, maxAgeSeconds?: number): CookieSerializeOptions => ({
  httpOnly: true,
  secure: c.NODE_ENV === "production",
  sameSite: "lax",
  path: "/",
  ...(maxAgeSeconds ? { maxAge: maxAgeSeconds } : {}),
});
