import type { Message } from "../types/index.js";

export const messageKey = (message: Message) => message.providerMessageId ?? message.id;
export function mergeMessageHistory(current: Message[], incoming: Message[], since: string) {
  const cutoff = Date.parse(since);
  if (!incoming.length && current.every((message) => Date.parse(message.time) >= cutoff)) return current;
  const rows = new Map(current.map((message) => [messageKey(message), message]));
  for (const message of incoming) rows.set(messageKey(message), message);
  return [...rows.values()].filter((message) => Date.parse(message.time) >= cutoff)
    .sort((a, b) => Date.parse(a.time) - Date.parse(b.time) || messageKey(a).localeCompare(messageKey(b)));
}
