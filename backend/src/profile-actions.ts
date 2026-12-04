import { Account } from "./models/domain.js";
import { decryptCredential } from "./credential-vault.js";
import { discordReader, type DiscordReaderFactory } from "./discord-reader.js";
import { relationshipFor, type Relationship } from "./profile-details.js";
import type { DiscordSession } from "./account-import.js";

export class ProfileActionError extends Error { constructor(message: string, public status = 400) { super(message); } }
/** Only explicit profile-button actions use this client. No message sending or automatic mutation retries. */
export function createProfileActions(key?: string, readerFactory?: DiscordReaderFactory, transport: typeof fetch = fetch) {
  const pending = new Map<string, Promise<{ relationship?: Relationship; url?: string }>>();
  async function act(accountId: string, userId: string, action: "friend" | "message") {
    if (!key) throw new ProfileActionError("Account actions are not configured.", 503);
    const account = await Account.findOne({ _id: accountId, removing: { $ne: true }, status: { $in: ["online", "idle"] }, encryptedCredential: { $exists: true } }).select("+encryptedCredential").lean();
    if (!account?.encryptedCredential) throw new ProfileActionError("Reconnect the selected account before using this action.", 409);
    if (account.providerUserId === userId) throw new ProfileActionError("Choose a different user.");
    const session = JSON.parse(decryptCredential(account.encryptedCredential, key)) as DiscordSession;
    const checkpoint = async () => { if (!await Account.exists({ _id: account._id, removing: { $ne: true }, encryptedCredential: account.encryptedCredential })) throw new ProfileActionError("The selected account connection changed.", 409); };
    const get = readerFactory ? readerFactory(session, checkpoint) : discordReader(session, checkpoint, 0);
    const relation = relationshipFor(await get("/users/@me/relationships").catch(() => null), userId);
    if (relation === "blocked") throw new ProfileActionError("This account has blocked the user. Manage the relationship in Discord.", 409);
    if (action === "friend" && ["friend", "outgoing"].includes(relation)) return { relationship: relation };
    await checkpoint();
    let response: Response;
    try { response = await transport(`https://discord.com/api/v10${action === "friend" ? `/users/@me/relationships/${userId}` : "/users/@me/channels"}`, {
      method: action === "friend" ? "PUT" : "POST", headers: { Authorization: session.authorization!, "Content-Type": "application/json", ...(session.cookie ? { Cookie: session.cookie } : {}) },
      body: JSON.stringify(action === "friend" ? {} : { recipients: [userId] }), redirect: "error", signal: AbortSignal.timeout(10000),
    }); } catch { throw new ProfileActionError("Discord could not confirm this action. Check Discord before trying again.", 502); }
    const result = response.status === 204 ? null : await response.json().catch(() => null) as Record<string, unknown> | null;
    if (result?.captcha_key || result?.captcha_sitekey) throw new ProfileActionError("Discord requires verification. Complete this action in Discord.", 409);
    if (response.status === 429) throw new ProfileActionError("Discord is rate limiting this account. Wait before trying again.", 429);
    if (response.status === 401) throw new ProfileActionError("The selected Discord session expired. Reconnect this account.", 409);
    if (!response.ok) throw new ProfileActionError("Discord did not allow this action. Check the account’s permissions and the user’s privacy settings.", 403);
    if (action === "friend") return { relationship: relation === "incoming" ? "friend" as const : "outgoing" as const };
    if (typeof result?.id !== "string" || !/^\d{5,22}$/.test(result.id)) throw new ProfileActionError("Discord did not return a conversation.", 502);
    return { url: `https://discord.com/channels/@me/${result.id}` };
  }
  return (accountId: string, userId: string, action: "friend" | "message") => {
    const id = `${accountId}:${userId}:${action}`;
    if (!pending.has(id)) pending.set(id, act(accountId, userId, action).finally(() => pending.delete(id)));
    return pending.get(id)!;
  };
}
