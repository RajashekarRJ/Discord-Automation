import { describe, expect, it, vi } from "vitest";
import { discordReader } from "../src/discord-reader.js";
import { profileCreatedAt } from "../src/member-profiles.js";

describe("Discord profile reads", () => {
  it("only adds read-only user/member/role resources to the allowlist", async () => {
    const transport = vi.fn<typeof fetch>().mockImplementation(async () => new Response("{}"));
    const get = discordReader({ authorization: "synthetic-token" }, async () => {}, 0, transport, async () => {});
    for (const path of ["/users/123456789012345678", "/guilds/10001/members/123456789012345678", "/guilds/10001/roles", "/users/123456789012345678/profile?with_mutual_guilds=false&with_mutual_friends=false&guild_id=10001", "/users/@me/relationships"]) await get(path);
    expect(transport).toHaveBeenCalledTimes(5);
    expect(transport.mock.calls.every(([, options]) => options?.method === "GET" && options.redirect === "error")).toBe(true);
    for (const path of ["/users/@me/relationships/12345", "/users/12345/settings", "/users/12345/profile?url=https://attacker.test", "/guilds/10001/members/12345/roles/30001", "https://attacker.test"]) await expect(get(path)).rejects.toThrow("Unsupported");
    expect(transport).toHaveBeenCalledTimes(5);
  });
  it("derives the real account creation date without inventing a server join date", () => {
    const when = new Date("2018-01-23T12:00:00Z");
    const id = ((BigInt(when.getTime()) - 1420070400000n) << 22n).toString();
    expect(profileCreatedAt(id)).toBe(when.toISOString());
    expect(profileCreatedAt("not-a-user-id")).toBeUndefined();
  });
});
