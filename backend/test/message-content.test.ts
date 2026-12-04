import { describe, expect, it } from "vitest";
import { messageSchema } from "../src/scan-engine.js";
import { messageContentFields, messageContentNeedsRefresh } from "../src/message-content.js";
import { mergeMessageHistory } from "../../lib/message-history.js";

describe("message content fidelity", () => {
  it("retains attachment-only and embed-only content instead of treating it as a blank message", () => {
    const raw = messageSchema.parse({ id: "123456789012345678", author: { username: "Author" }, content: "", timestamp: new Date().toISOString(),
      attachments: [{ id: "20001", filename: "image.png", url: "https://cdn.discordapp.com/attachments/10001/20001/image.png", content_type: "image/png", width: 640, height: 480 }],
      embeds: [{ title: "Update", description: "**Important**", fields: [{ name: "Status", value: "Ready", inline: true }] }],
      mentions: [{ id: "30001", username: "user", global_name: "Visible name" }], type: 0,
    });
    const content = messageContentFields(raw);
    expect(content.attachments[0]).toMatchObject({ name: "image.png", contentType: "image/png", width: 640, height: 480 });
    expect(content.embeds[0]).toMatchObject({ title: "Update", description: "**Important**", fields: [{ name: "Status", value: "Ready", inline: true }] });
    expect(content.mentions).toEqual([{ id: "30001", name: "Visible name" }]);
    expect(content.contentVersion).toBe(1);
  });
  it("does not keep executable URLs in files or embeds", () => {
    const content = messageContentFields({ attachments: [{ id: "20001", filename: "bad", url: "javascript:alert(1)" }], embeds: [{ url: "data:text/html,bad", image: { url: "javascript:bad" } }] });
    expect(content.attachments).toEqual([]); expect(content.embeds[0].url).toBeUndefined(); expect(content.embeds[0].imageUrl).toBeUndefined();
  });
  it("refreshes legacy or expired signed-media metadata, while leaving fresh saved content alone", () => {
    const now = Date.now();
    expect(messageContentNeedsRefresh({})).toBe(true);
    expect(messageContentNeedsRefresh({ contentVersion: 1 })).toBe(false);
    expect(messageContentNeedsRefresh({ contentVersion: 1, attachments: [{ url: `https://cdn.discordapp.com/attachments/1/file.png?ex=${Math.floor((now - 60000) / 1000).toString(16)}` }] }, now)).toBe(true);
  });
});

describe("message history merging", () => {
  it("retains older loaded pages, deduplicates changing account copies, and orders timestamp ties", () => {
    const time = new Date().toISOString(); const cutoff = new Date(Date.now() - 86400000).toISOString();
    const base = { channelId: "channel", author: "Author", text: "snapshot", time };
    const result = mergeMessageHistory([{ ...base, id: "copy-one", providerMessageId: "10002" }, { ...base, id: "older", providerMessageId: "10001" }],
      [{ ...base, id: "copy-two", providerMessageId: "10002", avatarUrl: "https://cdn.discordapp.com/embed/avatars/0.png" }, { ...base, id: "new", providerMessageId: "10003" }], cutoff);
    expect(result.map((message) => message.providerMessageId)).toEqual(["10001", "10002", "10003"]);
    expect(result[1].id).toBe("copy-two"); expect(result[1].avatarUrl).toBeDefined();
  });
  it("removes messages as the rolling 24-hour cutoff advances", () => {
    const since = new Date(Date.now() - 86400000).toISOString();
    expect(mergeMessageHistory([{ id: "old", channelId: "channel", author: "Old", text: "expired", time: new Date(Date.now() - 25 * 3600000).toISOString() }], [], since)).toEqual([]);
  });
});
