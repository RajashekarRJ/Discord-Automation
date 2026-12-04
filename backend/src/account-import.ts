import { z } from "zod";

export class ImportError extends Error {
  constructor(message: string, public statusCode = 400) { super(message); }
}

export interface DiscordSession { authorization?: string; cookie?: string }
export interface DiscordIdentity { id: string; username: string; global_name?: string | null; discriminator?: string; avatar?: string | null }
export type VerifySession = (session: DiscordSession) => Promise<DiscordIdentity>;

const tokenNames = new Set(["token", "authorization", "access_token", "authtoken", "auth_token"]);
const discordDomain = (domain: string) => /(^|\.)(discord\.com|discordapp\.com)$/i.test(domain.replace(/^\./, ""));

/** Accept browser cookie exports, Cookie headers, and session JSON without evaluating pasted code. */
export function parseSession(input: string): DiscordSession {
  const text = input.trim();
  if (!text || Buffer.byteLength(text) > 16000) throw new ImportError("Enter cookie/session data smaller than 16 KB.");
  let authorization: string | undefined;
  const cookies = new Map<string, string>();
  function token(value: unknown, bearer = false) {
    if (typeof value !== "string" || !value.trim()) throw new ImportError("The session authorization value must be a non-empty string.");
    let clean = value.trim();
    if (clean.startsWith('"') && clean.endsWith('"')) {
      try { clean = JSON.parse(clean); } catch { throw new ImportError("The session token is malformed."); }
    }
    if (typeof clean !== "string" || !/^(?:(?:Bearer|Bot) )?[A-Za-z0-9._~+\/-]+=*$/i.test(clean)) {
      throw new ImportError("The session authorization value is malformed.");
    }
    const next = bearer && !/^(Bearer|Bot) /i.test(clean) ? `Bearer ${clean}` : clean;
    if (authorization && authorization !== next) throw new ImportError("The export contains conflicting authorization values. Import one account at a time.");
    authorization = next;
  }
  function addCookie(name: unknown, value: unknown, domain?: unknown) {
    if (typeof name !== "string" || typeof value !== "string" || !/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(name) || /[\x00-\x20\x7f;]/.test(value)) {
      throw new ImportError("A cookie name or value is malformed.");
    }
    if (domain !== undefined && (typeof domain !== "string" || !discordDomain(domain))) return;
    if (tokenNames.has(name.toLowerCase())) token(value, name.toLowerCase() === "access_token");
    else cookies.set(name, value);
  }
  function cookieHeader(header: unknown) {
    if (typeof header !== "string" || /[\r\n]/.test(header)) throw new ImportError("The Cookie header is malformed.");
    for (const part of header.replace(/^Cookie:\s*/i, "").split(";")) {
      const index = part.indexOf("=");
      if (index < 1) throw new ImportError("Use a Cookie header (name=value), a browser cookie JSON export, or session JSON containing a token.");
      addCookie(part.slice(0, index).trim(), part.slice(index + 1).trim());
    }
  }
  function jar(value: unknown) {
    if (!Array.isArray(value) || value.length > 100) throw new ImportError("The cookie export must be an array of at most 100 cookies.");
    for (const entry of value) {
      if (!entry || typeof entry !== "object") throw new ImportError("Each exported cookie must have a name and value.");
      const item = entry as Record<string, unknown>;
      addCookie(item.name, item.value, item.domain);
    }
  }
  if (/^[\[{\"]/.test(text)) {
    let parsed: unknown;
    try { parsed = JSON.parse(text); } catch { throw new ImportError("Invalid JSON. Paste a complete cookie export or session object."); }
    if (typeof parsed === "string") token(parsed);
    else if (Array.isArray(parsed)) jar(parsed);
    else if (parsed && typeof parsed === "object") {
      const data = parsed as Record<string, unknown>;
      for (const [name, value] of Object.entries(data)) {
        if (tokenNames.has(name.toLowerCase())) token(value, name.toLowerCase() === "access_token");
      }
      if (data.cookies !== undefined) typeof data.cookies === "string" ? cookieHeader(data.cookies) : jar(data.cookies);
      if (data.cookie !== undefined) cookieHeader(data.cookie);
      if (data.headers && typeof data.headers === "object") {
        for (const [name, value] of Object.entries(data.headers)) {
          if (name.toLowerCase() === "authorization") token(value);
          if (name.toLowerCase() === "cookie") cookieHeader(value);
        }
      }
      function storage(value: unknown) {
        if (Array.isArray(value)) {
          for (const item of value) {
            if (item && typeof item.name === "string" && tokenNames.has(item.name.toLowerCase())) token(item.value, item.name.toLowerCase() === "access_token");
          }
        } else if (value && typeof value === "object") {
          for (const [name, entry] of Object.entries(value)) {
            if (tokenNames.has(name.toLowerCase())) token(entry, name.toLowerCase() === "access_token");
          }
        }
      }
      storage(data.localStorage);
      if (Array.isArray(data.origins)) {
        for (const origin of data.origins) {
          if (origin && typeof origin.origin === "string" && /^https:\/\/(?:www\.)?discord(?:app)?\.com$/.test(origin.origin)) storage(origin.localStorage);
        }
      }
    } else throw new ImportError("Paste a cookie export or session object.");
  } else if (text.includes("\t")) {
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim() || (line.startsWith("#") && !line.startsWith("#HttpOnly_"))) continue;
      const fields = line.replace(/^#HttpOnly_/, "").split("\t");
      if (fields.length !== 7) throw new ImportError("The Netscape cookie export is malformed.");
      addCookie(fields[5], fields[6], fields[0]);
    }
  } else if (/^(?:Authorization|Cookie):/i.test(text)) {
    for (const line of text.split(/\r?\n/)) {
      if (/^Authorization:/i.test(line)) token(line.replace(/^Authorization:\s*/i, ""));
      else if (/^Cookie:/i.test(line)) cookieHeader(line);
      else if (line.trim()) throw new ImportError("Only Cookie and Authorization headers can be imported.");
    }
  } else if (text.includes("=") && !/^(Bearer|Bot) /i.test(text)) cookieHeader(text);
  else token(text);

  if (!authorization) {
    throw new ImportError("This cookie export has no Discord authorization token. Browser cookies such as __dcfduid do not authenticate the Discord API. Include authorization or token in the session JSON, or an OAuth access_token.");
  }
  return { authorization, ...(cookies.size ? { cookie: [...cookies].map(([name, value]) => `${name}=${value}`).join("; ") } : {}) };
}

const identitySchema = z.object({
  id: z.string().regex(/^\d{5,22}$/), username: z.string().min(1).max(100),
  global_name: z.string().max(100).nullish(), discriminator: z.string().optional(),
  avatar: z.string().regex(/^(?:a_)?[a-f0-9]{32}$/i).nullish(),
});

/** Credentials only go to Discord's fixed API origin; redirects cannot forward them elsewhere. */
export const verifyDiscordSession: VerifySession = async (session) => {
  let response: Response;
  try {
    response = await fetch("https://discord.com/api/v10/users/@me", {
      headers: { Authorization: session.authorization!, ...(session.cookie ? { Cookie: session.cookie } : {}) },
      redirect: "error", signal: AbortSignal.timeout(10000),
    });
  } catch { throw new ImportError("Could not reach Discord. Please try again.", 502); }
  if (response.status === 401 || response.status === 403) throw new ImportError("Discord rejected this session. The authorization may be invalid, expired, or missing the identify permission.", 422);
  if (response.status === 429) throw new ImportError("Discord is rate limiting connections. Wait a moment and try again.", 429);
  if (!response.ok) throw new ImportError("Discord could not verify this account. Please try again.", 502);
  const parsed = identitySchema.safeParse(await response.json().catch(() => null));
  if (!parsed.success) throw new ImportError("Discord returned an unexpected account response. Please try again.", 502);
  return parsed.data;
};
