import { createHash, randomBytes } from "node:crypto";
import type { Redis } from "ioredis";

export interface SessionData { userId: string; remember: boolean; agent?: string; createdAt?: string; expiresAt?: string }
export interface SessionInfo { id: string; current: boolean; createdAt: string; expiresAt: string; agent: string }

export interface SessionStore {
  create(data: SessionData, ttlSeconds: number): Promise<string>;
  get(token: string): Promise<SessionData | null>;
  destroy(token: string): Promise<void>;
  list?(userId: string, currentToken: string): Promise<SessionInfo[]>;
  revoke?(userId: string, id: string): Promise<boolean>;
}

// Only a hash of the token is ever stored, so a Redis dump can't be replayed as cookies.
const keyFor = (token: string) => `sess:${createHash("sha256").update(token).digest("hex")}`;
const newToken = () => randomBytes(32).toString("base64url");

export class RedisSessionStore implements SessionStore {
  constructor(private redis: Redis) {}

  async create(data: SessionData, ttlSeconds: number) {
    const token = newToken();
    const stored = { ...data, createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + ttlSeconds * 1000).toISOString() };
    await this.redis.multi().set(keyFor(token), JSON.stringify(stored), "EX", ttlSeconds).sadd(`sess-index:${data.userId}`, keyFor(token)).exec();
    return token;
  }

  async get(token: string) {
    const raw = await this.redis.get(keyFor(token));
    return raw ? (JSON.parse(raw) as SessionData) : null;
  }

  async destroy(token: string) {
    const data = await this.get(token);
    await this.redis.del(keyFor(token));
    if (data) await this.redis.srem(`sess-index:${data.userId}`, keyFor(token));
  }
  async list(userId: string, currentToken: string) {
    const keys = await this.redis.smembers(`sess-index:${userId}`);
    if (!keys.length) return [];
    const rows: SessionInfo[] = [];
    for (let start = 0; start < keys.length; start += 100) {
      const chunk = keys.slice(start, start + 100); const values = await this.redis.mget(...chunk);
      for (let index = 0; index < chunk.length; index++) {
        if (!values[index]) { await this.redis.srem(`sess-index:${userId}`, chunk[index]); continue; }
        const data = JSON.parse(values[index]!) as SessionData;
        if (data.userId === userId) rows.push({ id: chunk[index].slice(5), current: chunk[index] === keyFor(currentToken), createdAt: data.createdAt ?? "", expiresAt: data.expiresAt ?? "", agent: data.agent ?? "Browser session" });
      }
    }
    return rows;
  }
  async revoke(userId: string, id: string) {
    const key = `sess:${id}`; const raw = await this.redis.get(key);
    if (!raw || (JSON.parse(raw) as SessionData).userId !== userId) return false;
    await this.redis.multi().del(key).srem(`sess-index:${userId}`, key).exec(); return true;
  }
}

/** Used by tests and by local development when no REDIS_URL is configured. */
export class MemorySessionStore implements SessionStore {
  private map = new Map<string, { data: SessionData; expires: number }>();

  async create(data: SessionData, ttlSeconds: number) {
    const token = newToken();
    this.map.set(keyFor(token), { data: { ...data, createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + ttlSeconds * 1000).toISOString() }, expires: Date.now() + ttlSeconds * 1000 });
    return token;
  }

  async get(token: string) {
    const hit = this.map.get(keyFor(token));
    return hit && hit.expires > Date.now() ? hit.data : null;
  }

  async destroy(token: string) {
    this.map.delete(keyFor(token));
  }
  async list(userId: string, currentToken: string) {
    const rows: SessionInfo[] = [];
    for (const [key, item] of this.map) {
      if (item.expires <= Date.now()) { this.map.delete(key); continue; }
      if (item.data.userId === userId) rows.push({ id: key.slice(5), current: key === keyFor(currentToken), createdAt: item.data.createdAt ?? "", expiresAt: item.data.expiresAt ?? "", agent: item.data.agent ?? "Browser session" });
    }
    return rows;
  }
  async revoke(userId: string, id: string) {
    const key = `sess:${id}`; const item = this.map.get(key);
    if (!item || item.data.userId !== userId) return false;
    return this.map.delete(key);
  }
}
