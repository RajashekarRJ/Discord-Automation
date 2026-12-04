import { describe, expect, it } from "vitest";
import { messageAuthorFields, messageAvatarUrl } from "../src/message-authors.js";
import { messageSchema } from "../src/scan-engine.js";

describe("message author avatars", () => {
  it("retains the author's identity, custom avatar, and discriminator from Discord", () => {
    const author = { id: "123456789012345678", username: "author", avatar: "0123456789abcdef0123456789abcdef", discriminator: "0" };
    const parsed = messageSchema.parse({ id: "20001", author, content: "test", timestamp: new Date().toISOString() });
    expect(messageAuthorFields(parsed.author)).toEqual({ authorId: author.id, authorUsername: author.username, authorAvatarHash: author.avatar, authorDiscriminator: "0" });
    expect(messageAvatarUrl(messageAuthorFields(parsed.author))).toBe(`https://cdn.discordapp.com/avatars/${author.id}/${author.avatar}.png?size=128`);
  });
  it("uses animated avatars when Discord supplies one", () => {
    expect(messageAvatarUrl({ authorId: "123456789012345678", authorAvatarHash: "a_0123456789abcdef0123456789abcdef" })).toContain(".gif?size=128");
  });
  it("uses Discord's actual default avatar when the author has no custom image", () => {
    expect(messageAvatarUrl(messageAuthorFields({ id: "123456789012345678", username: "author", avatar: null, discriminator: "0001" }))).toBe("https://cdn.discordapp.com/embed/avatars/1.png");
  });
  it("does not invent identities for legacy display names or accept malformed user IDs", () => {
    expect(messageAuthorFields({ username: "Display name" })).toEqual({});
    expect(messageAvatarUrl({})).toBeUndefined();
    expect(messageAvatarUrl({ authorId: "https://untrusted.example" })).toBeUndefined();
  });
});
