import { describe, expect, it } from "vitest";
import { Types } from "mongoose";
import { cachedOriginalDto, originalCacheWrite, originalMessageDto, ORIGINAL_CACHE_MS } from "../src/opportunity-originals.js";

const raw = { id: "123456789012345678", timestamp: "2026-10-01T00:00:00.000Z", content: "Hiring a developer. Budget $500.",
  author: { id: "123456", username: "owner", email: "never-store@example.test" },
  embeds: [{ title: "Project", fields: [{ name: "Budget", value: "$500" }] }], attachments: [],
};
describe("reviewed original history", () => {
  it("expires one day after capture even when the original was published earlier", () => {
    const captured = new Date("2026-10-29T00:00:00.000Z");
    const write = originalCacheWrite(new Types.ObjectId(), "20001", raw, "99999", captured).updateOne;
    expect(write.filter._id).toBe(raw.id);
    expect(write.update.$set.expiresAt.getTime() - captured.getTime()).toBe(ORIGINAL_CACHE_MS);
    expect(write.update.$set.raw.timestamp).toBe(raw.timestamp);
    expect(JSON.stringify(write)).not.toContain("never-store");
  });
  it("keeps rich content and binds cached messages to the currently authorized channel", () => {
    const result = cachedOriginalDto({ _id: raw.id, raw }, "current-channel");
    expect(result).toMatchObject({ channelId: "current-channel", providerMessageId: raw.id, text: raw.content });
    expect(result?.embeds[0].fields?.[0]).toEqual({ name: "Budget", value: "$500" });
    expect(result?.avatarUrl).toMatch(/^https:\/\/cdn.discordapp.com\//);
  });
  it("rejects a different message instead of showing its body as the requested post", () => {
    expect(cachedOriginalDto({ _id: "999999999999999999", raw }, "channel")).toBeNull();
    expect(cachedOriginalDto({ _id: raw.id, message: { providerMessageId: "99999", text: "wrong" } }, "channel")).toBeNull();
  });
  it("restores normalized details fetched on demand without a second body format conversion", () => {
    const result = cachedOriginalDto({ _id: raw.id, message: originalMessageDto("old-channel", raw) }, "new-channel");
    expect(result?.channelId).toBe("new-channel"); expect(result?.embeds[0].title).toBe("Project");
    expect(result?.id).toBe(`original:new-channel:${raw.id}`);
  });
});
