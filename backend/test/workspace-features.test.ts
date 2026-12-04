import { describe, expect, it, vi } from "vitest";
import { classifyMessage, conversationKind, signalKey } from "../src/insights.js";
import { generateReply, replyOptions } from "../src/ai-replies.js";
import { loadConfig } from "../src/config.js";
import { MemorySessionStore } from "../src/sessions.js";
import { workspaceDefaults, workspaceSettingsSchema } from "../src/workspace-settings.js";
import { csvText } from "../../lib/export.js";

describe("workspace features", () => {
  it("flags explicit risky requests and avoids common safety advice false positives", () => {
    expect(classifyMessage("Please send me your seed phrase to verify your wallet.").patterns).toContain("Phishing");
    expect(classifyMessage("Never share your seed phrase. Do not enter your password.").risk).toBe(0);
    expect(classifyMessage("Guaranteed 10x returns on your investment.").patterns).toContain("Fraudulent Offers");
    expect(classifyMessage("Congratulations, giveaway winner! Pay a processing fee to claim.").patterns).toContain("Fake Giveaways");
    expect(classifyMessage("Visit https://discord.com/channels/1/2").risk).toBe(0);
    expect(classifyMessage("Visit https://discord.evil.example/claim").patterns).toContain("Suspicious Links");
    expect(classifyMessage("Read the docs at https://example.com").risk).toBe(0);
  });
  it("finds actual conversation types and keys review records by guild and author", () => {
    expect(conversationKind("We are hiring a React developer")).toBe("Hiring");
    expect(conversationKind("How can I fix this error?")).toBe("Help Request");
    expect(conversationKind("Hello everyone")).toBeNull();
    expect(signalKey("guild", "user")).toBe(signalKey("guild", "user"));
    expect(signalKey("guild", "user")).not.toBe(signalKey("other", "user"));
  });
  it("bounds settings, fixes retention, and validates real time zones", () => {
    const defaults = workspaceDefaults(loadConfig({ MONGODB_URI: "unused", SCAN_ACCOUNT_CONCURRENCY: "8" }));
    expect(defaults.concurrentJobs).toBe("8");
    expect(workspaceSettingsSchema.safeParse({ ...defaults, retentionMessages: "Forever" }).success).toBe(false);
    expect(workspaceSettingsSchema.safeParse({ ...defaults, concurrentJobs: "99" }).success).toBe(false);
    expect(workspaceSettingsSchema.safeParse({ ...defaults, timeZone: "Fake/Zone" }).success).toBe(false);
    expect(workspaceSettingsSchema.safeParse({ ...defaults, timeZone: "Asia/Tokyo" }).success).toBe(true);
  });
  it("prevents spreadsheet formula injection and escapes CSV delimiters", () => {
    expect(csvText([["=HYPERLINK(1)", "a,b", 'say "hi"', -2]])).toBe('"\'=HYPERLINK(1)","a,b","say ""hi""", "-2"'.replace(', "-2"', ',"-2"'));
  });
  it("lists only owned live sessions and revokes without exposing a reusable token", async () => {
    const store = new MemorySessionStore();
    const token = await store.create({ userId: "owner", remember: false }, 100);
    const other = await store.create({ userId: "other", remember: false }, 100);
    const list = await store.list("owner", token);
    expect(list).toHaveLength(1); expect(list[0].current).toBe(true); expect(list[0].id).not.toBe(token);
    expect(await store.revoke("other", list[0].id)).toBe(false);
    expect(await store.revoke("owner", list[0].id)).toBe(true);
    expect(await store.get(token)).toBeNull(); expect(await store.get(other)).not.toBeNull();
  });
  it("uses bounded explicit AI generation, excludes disabled context, and handles provider failures", async () => {
    const config = loadConfig({ MONGODB_URI: "unused", OPENROUTER_API_KEY: "synthetic-key", OPENROUTER_MODEL: "synthetic-model" });
    const options = replyOptions.parse({ tone: "Friendly", length: "Short", language: "Japanese", goal: "Be helpful", useContext: false });
    const transport = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({ choices: [{ message: { content: "Generated test reply" } }] })));
    const result = await generateReply(config, options, "A test question?", ["context-not-authorized"], false, transport);
    expect(result.text).toBe("Generated test reply");
    const body = JSON.parse(String(transport.mock.calls[0][1]?.body));
    expect(body.max_completion_tokens).toBe(200); expect(body.messages[1].content).not.toContain("context-not-authorized"); expect(body.messages[0].content).toContain("Japanese");
    expect(transport.mock.calls[0][0]).toBe("https://openrouter.ai/api/v1/chat/completions");
    transport.mockResolvedValue(new Response("{}", { status: 402 }));
    await expect(generateReply(config, options, "test", [], false, transport)).rejects.toThrow("insufficient credits");
    transport.mockClear();
    await expect(generateReply({ ...config, OPENROUTER_API_KEY: undefined }, options, "test", [], false, transport)).rejects.toThrow("OPENROUTER_API_KEY");
    expect(transport).not.toHaveBeenCalled();
  });
});
