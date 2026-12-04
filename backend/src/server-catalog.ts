import { Channel, Server } from "./models/domain.js";
import type { Types } from "mongoose";

export const readableChannelTypes = [0, 5, 10, 11, 12];
export const forumChannelTypes = [15, 16];
export const browsableChannelTypes = [...readableChannelTypes, ...forumChannelTypes];
export const readableChannelFilter = { $or: [{ channelType: { $in: readableChannelTypes } }, { channelType: { $exists: false }, active: true }] };

/** A cached thread cannot grant access when its forum membership was denied or removed. */
export async function withoutDeniedForumChildren<T extends { serverId: Types.ObjectId; parentProviderChannelId?: string | null }>(rows: T[]): Promise<T[]> {
  const parentIds = [...new Set(rows.flatMap(row => row.parentProviderChannelId ? [row.parentProviderChannelId] : []))];
  if (!parentIds.length) return rows;
  const denied = await Channel.find({ serverId: { $in: rows.map(row => row.serverId) }, providerChannelId: { $in: parentIds }, channelType: { $in: forumChannelTypes }, $or: [{ restricted: true }, { present: false }] }).select("serverId providerChannelId").lean();
  const keys = new Set(denied.map(parent => `${parent.serverId}:${parent.providerChannelId}`));
  return rows.filter(row => !row.parentProviderChannelId || !keys.has(`${row.serverId}:${row.parentProviderChannelId}`));
}

/** Account memberships stay separate for permissions and disconnect; the catalog lists each Discord resource once. */
export async function serverMemberships(id: string) {
  const server = await Server.findOne({ _id: id, active: true }).lean();
  if (!server) return [];
  return server.providerGuildId ? Server.find({ providerGuildId: server.providerGuildId, active: true }).sort({ _id: 1 }).lean() : [server];
}

export async function catalogChannels(serverIds: Types.ObjectId[], allTypes = false) {
  const rows = await withoutDeniedForumChildren(await Channel.find({ serverId: { $in: serverIds }, present: { $ne: false }, ...(allTypes ? {} : { $or: [{ channelType: { $in: browsableChannelTypes } }, { channelType: { $exists: false }, active: true }] }) }).sort({ _id: 1 }).lean());
  const forums = new Set(rows.filter(channel => forumChannelTypes.includes(channel.channelType ?? -1)).map(channel => channel.providerChannelId));
  const deniedParents = new Set(rows.filter(channel => forumChannelTypes.includes(channel.channelType ?? -1) && channel.restricted).map(channel => `${channel.serverId}:${channel.providerChannelId}`));
  const unique = new Map<string, (typeof rows)[number]>();
  for (const channel of rows) {
    if (channel.restricted || (channel.parentProviderChannelId && deniedParents.has(`${channel.serverId}:${channel.parentProviderChannelId}`))) continue;
    if (!allTypes && channel.parentProviderChannelId && forums.has(channel.parentProviderChannelId)) continue;
    const key = channel.providerChannelId || String(channel._id);
    if (!unique.has(key)) unique.set(key, channel);
  }
  return [...unique.values()].sort((a, b) => (a.category ?? "").localeCompare(b.category ?? "") || a.name.localeCompare(b.name));
}

export async function loadServerCatalog() {
  const rows = await Server.find({ active: true }).sort({ _id: 1 }).lean();
  const groups = new Map<string, typeof rows>();
  for (const server of rows) {
    const key = server.providerGuildId || String(server._id);
    const group = groups.get(key) ?? [];
    group.push(server); groups.set(key, group);
  }
  const channels = await Channel.find({ serverId: { $in: rows.map((server) => server._id) }, present: { $ne: false } }).select("serverId providerChannelId").lean();
  const channelKeys = new Map<string, Set<string>>();
  for (const channel of channels) {
    const set = channelKeys.get(String(channel.serverId)) ?? new Set<string>();
    set.add(channel.providerChannelId || String(channel._id)); channelKeys.set(String(channel.serverId), set);
  }
  return [...groups.values()].map((memberships) => {
    const canonical = memberships[0];
    const latest = [...memberships].sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())[0];
    const keys = new Set(memberships.flatMap((member) => [...(channelKeys.get(String(member._id)) ?? [])]));
    return { canonical, latest, memberships, channelCount: keys.size };
  }).sort((a, b) => a.latest.name.localeCompare(b.latest.name));
}
