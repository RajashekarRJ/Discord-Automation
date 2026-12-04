import { Channel, IndexedMessage, Server, SignalReview } from "./models/domain.js";
import { scanWindow } from "./scan-window.js";
import { createHash } from "node:crypto";
import { buildWorkspaceReport } from "./workspace-report.js";

export type SignalPattern = "Phishing" | "Suspicious Links" | "Fake Giveaways" | "Fraudulent Offers" | "Repetitive Spam" | "Fake Admin";
export function classifyMessage(text: string) {
  // A rule score is an explanation for review, never a probability or a verdict about a person.
  const relevant = text.split(/(?<=[.!?])\s+|\n/).filter(line => !/\b(never|do not|don't|avoid|beware|warning|scam alert)\b/i.test(line)).join(" ");
  const rules: { pattern: SignalPattern; score: number; reason: string; matches: boolean }[] = [
    { pattern: "Phishing", score: 85, reason: "Requests a password, session token, seed phrase, or private key.", matches: /\b(send|share|enter|provide|give|paste)\b.{0,70}\b(seed phrase|recovery phrase|private key|password|session token|discord token)\b/i.test(relevant) },
    { pattern: "Fraudulent Offers", score: 75, reason: "Promises guaranteed investment returns or risk-free profits.", matches: /\b(guaranteed|risk[- ]free)\b.{0,50}\b(profits?|returns?|\d+x)\b|\b(double|triple) your (money|crypto|bitcoin)\b/i.test(relevant) },
    { pattern: "Fake Giveaways", score: 70, reason: "Asks for an upfront payment to claim a giveaway or prize.", matches: /\b(giveaway|prize|winner|won)\b/i.test(relevant) && /\b(pay|deposit|send.{0,20}(eth|btc|usdt)|processing fee)\b/i.test(relevant) },
    { pattern: "Fake Admin", score: 80, reason: "Claims staff authority while requesting credentials or a verification payment.", matches: /\b(i am|i'm|official|admin here|support team)\b/i.test(relevant) && /\b(admin|moderator|support)\b/i.test(relevant) && /\b(password|token|private key|verification fee)\b/i.test(relevant) },
    { pattern: "Suspicious Links", score: 70, reason: "A Discord-like domain differs from the official Discord domains.", matches: [...relevant.matchAll(/https?:\/\/([^\s/<>]+)/gi)].some(match => { try { const host = new URL(`https://${match[1]}`).hostname.toLowerCase(); return /d[i1l]sc[o0]rd|dlscord/.test(host) && !/^(?:[\w-]+\.)?(?:discord\.com|discord\.gg|discordapp\.com|discordapp\.net)$/.test(host); } catch { return false; } }) },
  ];
  const matched = rules.filter(rule => rule.matches);
  return { risk: Math.min(100, Math.max(0, ...matched.map(rule => rule.score)) + Math.max(0, matched.length - 1) * 5), patterns: matched.map(rule => rule.pattern), reasons: matched.map(rule => rule.reason) };
}
export function conversationKind(text: string) {
  if (/\b(hiring|looking for (?:a |an )?(?:developer|designer|freelancer)|paid (?:project|work)|job opening)\b/i.test(text)) return "Hiring";
  if (/\b(help|how (?:do|can|to)|trouble|not working|error)\b/i.test(text)) return "Help Request";
  if (/\b(feedback|review my|thoughts on)\b/i.test(text)) return "Feedback";
  if (text.includes("?")) return "Question";
  return null;
}
export function signalKey(serverId: string, userId: string) { return createHash("sha256").update(`${serverId}:${userId}`).digest("hex").slice(0, 40); }

export async function readableScope(options: { accountId?: string; serverId?: string } = {}, indexedOnly = false) {
  const window = scanWindow();
  const [all, indexedIds] = await Promise.all([
    Server.find({ active: true }).select("_id name accountId providerGuildId iconHash").lean(),
    indexedOnly ? IndexedMessage.distinct("channelId", { sentAt: { $gte: window.since, $lte: window.until } }) : Promise.resolve(undefined),
  ]);
  const chosen = options.serverId ? all.find(server => String(server._id) === options.serverId) : undefined;
  const servers = all.filter(server => (!options.accountId || String(server.accountId) === options.accountId) && (!options.serverId || (chosen?.providerGuildId ? server.providerGuildId === chosen.providerGuildId : String(server._id) === options.serverId)));
  const [rows, deniedParents] = await Promise.all([
    Channel.find({ serverId: { $in: servers.map(server => server._id) }, ...(indexedIds ? { _id: { $in: indexedIds } } : {}), present: { $ne: false } }).select("_id name serverId providerChannelId channelType parentProviderChannelId restricted").lean(),
    Channel.find({ serverId: { $in: servers.map(server => server._id) }, channelType: { $in: [15, 16] }, $or: [{ restricted: true }, { present: false }] }).select("serverId providerChannelId").lean(),
  ]);
  const denied = new Set(deniedParents.map(row => `${row.serverId}:${row.providerChannelId}`));
  const channels = rows.filter(row => !row.restricted && (!row.parentProviderChannelId || !denied.has(`${row.serverId}:${row.parentProviderChannelId}`)) && [0, 5, 10, 11, 12, 15, 16].includes(row.channelType ?? 0));
  return { servers, channels, deniedParents, serverById: new Map(servers.map(server => [String(server._id), server])), channelById: new Map(channels.map(channel => [String(channel._id), channel])) };
}
export type Evidence = { id: string; kind: "message"; content: string; location: string; time: string };
export type Signal = { id: string; username: string; userId: string; avatarUrl?: string; risk: number; server: string; serverId: string; patterns: SignalPattern[]; evidence: number; lastSeen: string; firstSeen: string; aliases: string[]; reasons: string[]; evidenceRecords: Evidence[]; status: string; notes: { at: string; text: string }[]; history: { at: string; text: string }[] };
export type Recommendation = { id: string; server: string; channel: string; channelId: string; serverId: string; summary: string; tags: string[]; score: number; time: string; replies: number; type: string; account: string; author: string; original: string; context: string; safety: { label: string; tone: "ok" | "warn"; confidence: number; note: string }; suggestions: Record<string, string> };

/** Aggregate metadata in MongoDB and fetch only matching evidence and reply candidates. */
export async function analyzeWorkspace(options: { accountId?: string; serverId?: string; hours?: number; includeKeywords?: string[]; excludeKeywords?: string[]; threshold?: number; onProgress?: (messages: number) => void } = {}, loadedScope?: Awaited<ReturnType<typeof readableScope>>) {
  const scope = loadedScope ?? await readableScope(options, true);
  return buildWorkspaceReport(scope, options);
}
export async function reviewedSignals(cases: Signal[], viewerId: string) {
  const reviews = await SignalReview.find({ viewerId, key: { $in: cases.map(item => item.id) } }).lean();
  const byKey = new Map(reviews.map(review => [review.key, review]));
  return cases.map(item => { const review = byKey.get(item.id); return { ...item, status: review?.status ?? "new", notes: review?.notes.map(note => ({ at: note.at?.toISOString() ?? "", text: note.text ?? "" })) ?? [], history: review?.history.map(entry => ({ at: entry.at?.toISOString() ?? "", text: entry.text ?? "" })) ?? [{ at: item.lastSeen, text: "Rule-based signal detected in retained messages" }] }; });
}
