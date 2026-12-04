import type { ChannelHistoryResult } from "./channel-history.js";
import type { MessagePageQuery } from "./message-pages.js";
import { messageAuthorFields, messageAvatarUrl } from "./message-authors.js";
import { messageContentFields } from "./message-content.js";

/** Direct Discord pages are response-only. They never change MongoDB retention or scan cursors. */
export function discordMessagePage(channelId: string, result: ChannelHistoryResult, query: MessagePageQuery) {
  const until = result.windowEndAt ?? new Date().toISOString();
  const rows = [...new Map((result.messages ?? []).map(message => [message.id, message])).values()]
    .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp) || (BigInt(a.id) < BigInt(b.id) ? -1 : BigInt(a.id) > BigInt(b.id) ? 1 : 0));
  const cursor = (message: typeof rows[number]) => `${Date.parse(message.timestamp)}:${message.id}`;
  const oldestCursor = rows.length ? cursor(rows[0]) : null;
  const newestCursor = rows.length ? cursor(rows.at(-1)!) : null;
  const hasMore = result.hasMore && rows.length > 0;
  return { source: "discord" as const, demo: false,
    data: rows.map(message => {
      const author = messageAuthorFields(message.author);
      const content = messageContentFields(message);
      return { id: `discord:${channelId}:${message.id}`, channelId, providerMessageId: message.id,
        author: message.author.global_name || message.author.username, authorId: author.authorId, username: author.authorUsername,
        discriminator: author.authorDiscriminator, avatarUrl: messageAvatarUrl(author), text: message.content, time: message.timestamp,
        ...content, editedAt: content.editedAt?.toISOString() };
    }),
    pagination: { direction: query.after ? "newer" as const : "older" as const, hasMore,
      nextCursor: hasMore ? (query.after ? newestCursor : oldestCursor) : null, oldestCursor, newestCursor,
      windowStartAt: "2015-01-01T00:00:00.000Z", windowEndAt: until },
    sync: { checked: result.checked, hasMore: result.hasMore, ...(result.error ? { error: result.error } : {}) },
  };
}
