import { Channel, IndexedMessage } from "./models/domain.js";
import { scanWindow } from "./scan-window.js";
import { messageAvatarUrl } from "./message-authors.js";
import { classifyMessage, signalKey, type readableScope, type Signal, type Recommendation, type Evidence } from "./insights.js";
import type { PipelineStage, Types } from "mongoose";

type Scope = Awaited<ReturnType<typeof readableScope>>;
type Options = { hours?: number; includeKeywords?: string[]; excludeKeywords?: string[]; threshold?: number; onProgress?: (messages: number) => void };
type Summary = { totals: { messages: number; authors: string[]; channels: Types.ObjectId[]; oldest: Date }[];
  hours: { _id: string; value: number; opportunities: number }[]; servers: { _id: string; value: number }[];
  candidates: { id: Types.ObjectId }[]; recommendations: { id: Types.ObjectId; kind: string }[];
  repeated: { _id: { guild: string; author: string; hash: unknown }; count: number; firstAt: Date; lastAt: Date; ids: Types.ObjectId[] }[] };
const typeNames: Record<number, string> = { 0: "Text", 5: "Announcements", 10: "Threads", 11: "Threads", 12: "Threads", 15: "Forums", 16: "Media" };

async function channelTypes(scope: Scope) {
  const serverIds = scope.servers.map(server => server._id);
  const denied = scope.deniedParents.filter(parent => parent.providerChannelId);
  const [summary] = await Channel.aggregate<{ types: { _id: number; count: number }[]; servers: { _id: string; count: number }[] }>([
    { $match: { serverId: { $in: serverIds }, present: { $ne: false }, restricted: { $ne: true }, $or: [{ channelType: { $in: [0, 5, 10, 11, 12, 15, 16] } }, { channelType: { $exists: false } }],
      ...(denied.length ? { $nor: denied.map(parent => ({ serverId: parent.serverId, parentProviderChannelId: parent.providerChannelId })) } : {}) } },
    { $project: { providerChannelId: 1, channelType: 1, guild: scope.servers.length ? { $switch: { branches: scope.servers.map(server => ({ case: { $eq: ["$serverId", server._id] }, then: server.providerGuildId || String(server._id) })), default: "" } } : "" } },
    { $group: { _id: { $ifNull: ["$providerChannelId", { $toString: "$_id" }] }, type: { $first: { $ifNull: ["$channelType", 0] } }, guild: { $first: "$guild" } } },
    { $facet: { types: [{ $group: { _id: "$type", count: { $sum: 1 } } }], servers: [{ $group: { _id: "$guild", count: { $sum: 1 } } }] } },
  ]).option({ maxTimeMS: 45000 });
  const counts = new Map<string, number>(); for (const row of summary?.types ?? []) { const name = typeNames[row._id] ?? "Other"; counts.set(name, (counts.get(name) ?? 0) + row.count); }
  const total = [...counts.values()].reduce((sum, value) => sum + value, 0);
  return { types: [...counts].map(([name, channels]) => ({ name, channels, value: total ? Math.round(channels / total * 1000) / 10 : 0 })), servers: new Map((summary?.servers ?? []).map(row => [row._id, row.count])) };
}

/** Body-free blocking stages keep this compatible with shared MongoDB tiers; only candidate bodies leave MongoDB. */
export async function buildWorkspaceReport(scope: Scope, options: Options) {
  const window = scanWindow(); const since = new Date(Math.max(window.since.getTime(), window.until.getTime() - (options.hours ?? 24) * 3600000));
  const canonical = new Map<string, Scope["servers"][number]>();
  for (const server of scope.servers) { const key = server.providerGuildId || String(server._id); if (!canonical.has(key)) canonical.set(key, server); }
  const guildForChannel = (channelId: string) => { const channel = scope.channelById.get(channelId); const server = channel ? scope.serverById.get(String(channel.serverId)) : undefined; return server?.providerGuildId || (server ? String(server._id) : ""); };
  const text = { $ifNull: ["$text", ""] }; const rx = (pattern: RegExp) => ({ $regexMatch: { input: text, regex: pattern.source, options: "is" } });
  const candidate = { $or: [
    { $and: [rx(/\b(send|share|enter|provide|give|paste)\b/), rx(/\b(seed phrase|recovery phrase|private key|password|session token|discord token)\b/)] },
    { $and: [rx(/\b(guaranteed|risk[- ]free)\b/), rx(/\b(profits?|returns?|\d+x)\b/)] }, rx(/\b(double|triple) your (money|crypto|bitcoin)\b/),
    { $and: [rx(/\b(giveaway|prize|winner|won)\b/), rx(/\b(pay|deposit|send.{0,20}(eth|btc|usdt)|processing fee)\b/)] },
    { $and: [rx(/\b(i am|i'm|official|admin here|support team)\b/), rx(/\b(admin|moderator|support)\b/), rx(/\b(password|token|private key|verification fee)\b/)] },
    rx(/https?:\/\/(?!(?:[\w-]+\.)?(?:discord\.com|discord\.gg|discordapp\.com|discordapp\.net)(?:[\/:\s]|$))[^\s/<>]*(?:d[i1l]sc[o0]rd|dlscord)/),
  ] };
  const kind = { $switch: { branches: [
    { case: rx(/\b(hiring|looking for (?:a |an )?(?:developer|designer|freelancer)|paid (?:project|work)|job opening)\b/), then: "Hiring" },
    { case: rx(/\b(help|how (?:do|can|to)|trouble|not working|error)\b/), then: "Help Request" },
    { case: rx(/\b(feedback|review my|thoughts on)\b/), then: "Feedback" }, { case: rx(/\?/), then: "Question" },
  ], default: null } };
  const contains = (word: string) => ({ $gte: [{ $indexOfCP: [{ $toLower: text }, { $literal: word.toLowerCase() }] }, 0] });
  const eligible = { $and: [{ $gte: [{ $strLenCP: text }, 20] }, options.includeKeywords?.length ? { $or: options.includeKeywords.map(contains) } : true,
    options.excludeKeywords?.length ? { $not: [{ $or: options.excludeKeywords.map(contains) }] } : true] };
  const guild = scope.channels.length ? { $switch: { branches: scope.channels.map(channel => ({ case: { $eq: ["$channelId", channel._id] }, then: guildForChannel(String(channel._id)) })), default: "" } } : "";
  const pipeline: PipelineStage[] = [
    { $match: { channelId: { $in: scope.channels.map(channel => channel._id) }, sentAt: { $gte: since, $lte: window.until } } },
    { $project: { providerMessageId: 1, channelId: 1, sentAt: 1, authorId: { $ifNull: ["$authorId", ""] },
      hash: { $toHashedIndexKey: { $trim: { input: { $toLower: text } } } }, length: { $strLenCP: text }, candidate, kind, eligible } },
    { $group: { _id: "$providerMessageId", representative: { $max: { sentAt: "$sentAt", id: "$_id", channelId: "$channelId", authorId: "$authorId", hash: "$hash", length: "$length", candidate: "$candidate", kind: "$kind", eligible: "$eligible" } } } },
    { $replaceWith: "$representative" }, { $set: { guild, opportunity: { $and: ["$eligible", { $ne: ["$kind", null] }] } } },
    { $facet: {
      totals: [{ $group: { _id: null, messages: { $sum: 1 }, authors: { $addToSet: "$authorId" }, channels: { $addToSet: "$channelId" }, oldest: { $min: "$sentAt" } } }],
      hours: [{ $group: { _id: { $dateToString: { date: "$sentAt", format: "%Y-%m-%dT%H:00:00.000Z", timezone: "UTC" } }, value: { $sum: 1 }, opportunities: { $sum: { $cond: ["$opportunity", 1, 0] } } } }, { $sort: { _id: 1 } }],
      servers: [{ $group: { _id: "$guild", value: { $sum: 1 } } }],
      candidates: [{ $match: { candidate: true } }, { $project: { _id: 0, id: 1 } }],
      recommendations: [{ $match: { opportunity: true } }, { $sort: { sentAt: -1, id: -1 } }, { $limit: 100 }, { $project: { _id: 0, id: 1, kind: 1 } }],
      repeated: [{ $match: { authorId: { $ne: "" }, length: { $gte: 40 } } }, { $group: { _id: { guild: "$guild", author: "$authorId", hash: "$hash" }, count: { $sum: 1 }, firstAt: { $min: "$sentAt" }, lastAt: { $max: "$sentAt" }, ids: { $push: "$id" } } }, { $match: { count: { $gte: 4 } } }, { $project: { count: 1, firstAt: 1, lastAt: 1, ids: { $slice: ["$ids", 4] } } }],
    } },
  ];
  const [[summary], catalog] = await Promise.all([IndexedMessage.aggregate<Summary>(pipeline).allowDiskUse(true).option({ maxTimeMS: 45000 }), channelTypes(scope)]);
  const total = summary?.totals[0]; options.onProgress?.(total?.messages ?? 0);
  const ids = [...new Map([...(summary?.candidates ?? []).map(item => item.id), ...(summary?.recommendations ?? []).map(item => item.id), ...(summary?.repeated ?? []).flatMap(item => item.ids)].map(id => [String(id), id])).values()];
  const messages = await IndexedMessage.find({ _id: { $in: ids }, sentAt: { $gte: scanWindow().since, $lte: window.until } }).select("channelId providerMessageId author authorId authorUsername authorAvatarHash authorDiscriminator text sentAt").sort({ sentAt: -1 }).lean();
  const messageById = new Map(messages.map(message => [String(message._id), message])); const signals = new Map<string, Signal>(); const patterns = new Map<string, number>();
  function source(message: (typeof messages)[number]) {
    const channel = scope.channelById.get(String(message.channelId))!; const membership = scope.serverById.get(String(channel.serverId))!;
    const guildKey = membership.providerGuildId || String(membership._id); const server = canonical.get(guildKey)!;
    return { channel, membership, server, key: signalKey(guildKey, message.authorId || `name:${message.authorUsername || message.author}`) };
  }
  function getSignal(message: (typeof messages)[number]) {
    const { server, key } = source(message); const at = message.sentAt.toISOString();
    const signal = signals.get(key) ?? { id: key, username: message.authorUsername || message.author, userId: message.authorId ?? "Unavailable", avatarUrl: messageAvatarUrl(message), risk: 0, server: server.name, serverId: String(server._id), patterns: [], evidence: 0, lastSeen: at, firstSeen: at, aliases: [], reasons: [], evidenceRecords: [], status: "new", notes: [], history: [] };
    signal.firstSeen = signal.firstSeen < at ? signal.firstSeen : at; signal.lastSeen = signal.lastSeen > at ? signal.lastSeen : at;
    signal.aliases = [...new Set([...signal.aliases, message.author])].slice(0, 10); signals.set(key, signal); return signal;
  }
  function evidence(message: (typeof messages)[number]): Evidence { const { channel, server } = source(message); return { id: String(message._id), kind: "message", content: (message.text ?? "").slice(0, 2000), location: `#${channel.name} · ${server.name}`, time: message.sentAt.toISOString() }; }
  for (const item of summary?.candidates ?? []) {
    const message = messageById.get(String(item.id)); if (!message) continue; const result = classifyMessage(message.text ?? ""); if (!result.risk) continue;
    const signal = getSignal(message); signal.risk = Math.max(signal.risk, result.risk); signal.evidence++;
    signal.patterns = [...new Set([...signal.patterns, ...result.patterns])]; signal.reasons = [...new Set([...signal.reasons, ...result.reasons])];
    if (signal.evidenceRecords.length < 8) signal.evidenceRecords.push(evidence(message));
    for (const pattern of result.patterns) patterns.set(pattern, (patterns.get(pattern) ?? 0) + 1);
  }
  for (const repeat of summary?.repeated ?? []) {
    const samples = repeat.ids.flatMap(id => { const message = messageById.get(String(id)); return message ? [message] : []; }); if (samples.length < 4) continue;
    // Verify representative bodies as well as the database hash before showing a repetition signal.
    if (new Set(samples.map(message => (message.text ?? "").trim().toLowerCase())).size !== 1) continue;
    const signal = getSignal(samples[0]); signal.risk = Math.max(signal.risk, 60); signal.firstSeen = repeat.firstAt.toISOString() < signal.firstSeen ? repeat.firstAt.toISOString() : signal.firstSeen;
    signal.lastSeen = repeat.lastAt.toISOString() > signal.lastSeen ? repeat.lastAt.toISOString() : signal.lastSeen;
    signal.patterns = [...new Set([...signal.patterns, "Repetitive Spam" as const])]; signal.reasons = [...new Set([...signal.reasons, "The same message appears at least four times in this server during the retained window."])];
    if (!classifyMessage(samples[0].text ?? "").risk) signal.evidence += repeat.count;
    for (const message of samples) if (signal.evidenceRecords.length < 8 && !signal.evidenceRecords.some(item => item.id === String(message._id))) signal.evidenceRecords.push(evidence(message));
    patterns.set("Repetitive Spam", (patterns.get("Repetitive Spam") ?? 0) + 1);
  }
  const cases = [...signals.values()].filter(signal => signal.risk >= (options.threshold ?? 60)).sort((a, b) => b.risk - a.risk || b.lastSeen.localeCompare(a.lastSeen));
  const recommendations: Recommendation[] = (summary?.recommendations ?? []).flatMap(item => {
    const message = messageById.get(String(item.id)); if (!message) return []; const { channel, membership, server } = source(message); const risk = classifyMessage(message.text ?? "");
    return [{ id: String(message._id), channelId: String(channel._id), serverId: String(server._id), server: server.name, channel: channel.name, summary: (message.text ?? "").slice(0, 150), tags: [item.kind], score: item.kind === "Hiring" ? 90 : item.kind === "Help Request" ? 80 : 70, time: message.sentAt.toISOString(), replies: 0, type: item.kind, account: String(membership.accountId), author: message.author, original: (message.text ?? "").slice(0, 12000), context: "Open the channel to review the surrounding conversation. Generation can include up to 10 retained messages before this message.", safety: { label: risk.risk ? "Review the detected patterns" : "No configured pattern matched", tone: risk.risk ? "warn" as const : "ok" as const, confidence: 0, note: risk.reasons.join(" ") || "Rule-based screening cannot verify a message or its links." }, suggestions: {} }];
  });
  const hours = new Map((summary?.hours ?? []).map(hour => [hour._id, hour])); const activity = [];
  for (let at = Math.floor(since.getTime() / 3600000) * 3600000; at <= window.until.getTime(); at += 3600000) { const day = new Date(at).toISOString(); activity.push({ day, value: hours.get(day)?.value ?? 0, opportunities: hours.get(day)?.opportunities ?? 0 }); }
  const flags = new Map<string, number>(); for (const signal of cases) flags.set(signal.serverId, (flags.get(signal.serverId) ?? 0) + 1);
  const active = [...(summary?.servers ?? [])].sort((a, b) => b.value - a.value)[0];
  return { validUntil: Math.min(Date.now() + 15000, (total?.oldest?.getTime() ?? Date.now()) + (options.hours ?? 24) * 3600000), cases, recommendations,
    analytics: { updatedAt: window.until.toISOString(), windowStartAt: since.toISOString(),
      kpis: [{ label: "Retained messages", value: total?.messages ?? 0, delta: 0 }, { label: "Conversations to review", value: activity.reduce((sum, hour) => sum + hour.opportunities, 0), delta: 0 }, { label: "Rule-flagged accounts", value: cases.length, delta: 0 }, { label: "Indexed channels", value: new Set((total?.channels ?? []).map(id => scope.channelById.get(String(id))?.providerChannelId || String(id))).size, delta: 0 }, { label: "Identified authors", value: total?.authors.filter(Boolean).length ?? 0, delta: 0 }],
      messages: activity.map(hour => ({ day: hour.day, value: hour.value })), opportunities: activity.map(hour => ({ day: hour.day, value: hour.opportunities })), patterns: [...patterns].map(([name, value]) => ({ name, value })), channelTypes: catalog.types,
      riskServers: [...flags].map(([id, count]) => ({ id, name: scope.serverById.get(id)?.name ?? "Server", flags: count, channels: catalog.servers.get(scope.serverById.get(id)?.providerGuildId || id) ?? 0, level: count >= 10 ? "critical" : count >= 5 ? "high" : "medium", trend: 0 })),
      weekly: [{ title: "Most active server", text: active ? `${canonical.get(active._id)?.name ?? "Server"} · ${active.value.toLocaleString()} retained messages` : "No retained messages" }, { title: "Analysis method", text: "Explainable text rules over readable messages. Scores are review signals, not confirmed findings." }, { title: "Retention", text: "24 hours from the Discord send time. Analysis never stores another copy of message content." }],
    } };
}
