import { Schema, model } from "mongoose";
import { MESSAGE_RETENTION_SECONDS } from "../scan-window.js";

// Mirrors the shared interfaces in ../../../types/index.ts. Display-only values
// (relative times, colours) stay in the frontend; timestamps come from Mongoose.

export const Account = model("Account", new Schema({
  alias: { type: String, required: true },
  identifier: { type: String, required: true },
  providerUserId: { type: String, unique: true, sparse: true },
  avatarHash: String,
  discriminator: String,
  avatarCheckedAt: Date,
  encryptedCredential: { type: String, select: false },
  removing: { type: Boolean, default: false },
  servers: { type: Number, default: 0 },
  channels: { type: Number, default: 0 },
  status: { type: String, enum: ["online", "idle", "offline", "error"], default: "offline" },
  group: { type: String, default: "Primary" },
  issue: String,
  lastSyncAt: Date,
  autoScanEnabled: { type: Boolean, default: true },
  autoPausedAt: Date,
  topologyMappedAt: Date,
  nextDiscoveryAt: Date,
  nextScanAt: Date,
  mappedChannels: { type: Number, default: 0 },
}, { timestamps: true }));

const serverSchema = new Schema({
  accountId: { type: Schema.Types.ObjectId, ref: "Account", required: true, index: true },
  name: { type: String, required: true },
  providerGuildId: String,
  iconHash: String,
  channels: { type: Number, default: 0 },
  active: { type: Boolean, default: true },
  lastSeenScan: String,
  issue: String,
  members: { type: Number, default: 0 },
  status: { type: String, enum: ["healthy", "flagged", "monitored", "not-scanned"], default: "not-scanned" },
  groups: [String],
  topics: [String],
  description: { type: String, default: "" },
  lastScannedAt: Date,
  discoveryJobId: String,
  channelsMappedJobId: String,
  mappedChannels: { type: Number, default: 0 },
}, { timestamps: true });
serverSchema.index({ accountId: 1, providerGuildId: 1 }, { unique: true, partialFilterExpression: { providerGuildId: { $type: "string" } } });
export const Server = model("Server", serverSchema);

const channelSchema = new Schema({
  serverId: { type: Schema.Types.ObjectId, ref: "Server", required: true, index: true },
  name: { type: String, required: true },
  providerChannelId: String,
  active: { type: Boolean, default: true },
  lastSeenScan: String,
  category: { type: String, default: "" },
  historyScannedAt: Date,
  historyCheckedAt: Date,
  historyRetryAt: Date,
  historyError: String,
  historyFailures: { type: Number, default: 0 },
  historyShared: { type: Boolean, default: false },
  channelType: Number,
  parentProviderChannelId: String,
  threadArchived: Boolean,
  threadMessageCount: Number,
  providerLastMessageId: String,
  present: { type: Boolean, default: true },
  mappedJobId: String,
  messageCursor: String,
  syncedThroughAt: Date,
  lastSyncedAt: Date,
  lastProcessedJob: String,
  backlog: { type: Boolean, default: false },
  restrictedUntil: Date,
  description: { type: String, default: "" },
  restricted: { type: Boolean, default: false },
}, { timestamps: true });
channelSchema.index({ serverId: 1, providerChannelId: 1 }, { unique: true, partialFilterExpression: { providerChannelId: { $type: "string" } } });
channelSchema.index({ providerChannelId: 1, historyScannedAt: 1 });
channelSchema.index({ serverId: 1, channelType: 1, restricted: 1, present: 1, providerChannelId: 1 });
export const Channel = model("Channel", channelSchema);

const scanJobSchema = new Schema({
  accountId: { type: Schema.Types.ObjectId, ref: "Account", required: true },
  serverId: { type: Schema.Types.ObjectId, ref: "Server" },
  account: { type: String, default: "Account" },
  server: { type: String, default: "All accessible servers" },
  status: { type: String, enum: ["queued", "processing", "completed", "paused", "failed", "restricted", "cancelled"], default: "queued" },
  active: { type: Boolean, default: true },
  leaseId: String,
  leaseUntil: Date,
  servers: { type: Number, default: 0 },
  channels: { type: Number, default: 0 },
  messages: { type: Number, default: 0 },
  skipped: { type: Number, default: 0 },
  inactive: { type: Number, default: 0 },
  alreadyScanned: { type: Number, default: 0 },
  historyRequests: { type: Number, default: 0 },
  mappedServers: { type: Number, default: 0 },
  mappedChannels: { type: Number, default: 0 },
  backlog: { type: Number, default: 0 },
  phase: { type: String, default: "mapping" },
  discoveryAfter: String,
  guildsComplete: { type: Boolean, default: false },
  mapComplete: { type: Boolean, default: false },
  refreshMembership: { type: Boolean, default: true },
  automatic: { type: Boolean, default: false },
  initialMapping: { type: Boolean, default: true },
  windowStartAt: Date,
  windowEndAt: Date,
  progress: { type: Number, default: 0, min: 0, max: 100 },
  error: String,
  lastServedAt: { type: Date, default: () => new Date() },
  startedAt: Date,
  readyAt: { type: Date, default: () => new Date(0) },
  yields: { type: Number, default: 0 },
}, { timestamps: true });
scanJobSchema.index({ accountId: 1 }, { unique: true, partialFilterExpression: { active: true } });
scanJobSchema.index({ status: 1, leaseUntil: 1, createdAt: 1 });
scanJobSchema.index({ active: 1, lastServedAt: 1, createdAt: 1 });
export const ScanJob = model("ScanJob", scanJobSchema);

const notificationSchema = new Schema({
  key: { type: String, required: true, unique: true },
  accountId: { type: Schema.Types.ObjectId, ref: "Account", required: true },
  jobId: { type: Schema.Types.ObjectId, ref: "ScanJob", required: true },
  title: { type: String, required: true }, body: { type: String, required: true },
  tone: { type: String, enum: ["ok", "warn", "danger", "info"], default: "info" },
  messages: { type: Number, default: 0 }, status: String,
}, { timestamps: true });
notificationSchema.index({ updatedAt: -1, _id: -1 });
notificationSchema.index({ createdAt: 1 }, { expireAfterSeconds: 7 * 86400 });
export const ScanNotification = model("ScanNotification", notificationSchema);
const receiptSchema = new Schema({
  userId: { type: String, required: true }, notificationId: { type: Schema.Types.ObjectId, required: true },
  readAt: { type: Date, required: true },
});
receiptSchema.index({ userId: 1, notificationId: 1 }, { unique: true });
receiptSchema.index({ readAt: 1 }, { expireAfterSeconds: 7 * 86400 });
export const NotificationReceipt = model("NotificationReceipt", receiptSchema);

const messageSchema = new Schema({
  channelId: { type: Schema.Types.ObjectId, ref: "Channel", required: true, index: true },
  providerMessageId: { type: String, required: true },
  previewOnly: Boolean,
  author: { type: String, required: true },
  authorId: String,
  authorUsername: String,
  authorAvatarHash: String,
  authorDiscriminator: String,
  text: { type: String, default: "" },
  contentVersion: Number,
  messageType: Number,
  editedAt: Date,
  mentions: { type: [new Schema({ id: String, name: String }, { _id: false })], default: undefined },
  attachments: { type: [new Schema({ id: String, name: String, url: String, proxyUrl: String, contentType: String, size: Number, width: Number, height: Number }, { _id: false })], default: undefined },
  embeds: { type: [new Schema({ title: String, description: String, url: String, color: Number, author: String, footer: String, imageUrl: String, thumbnailUrl: String,
    fields: [new Schema({ name: String, value: String, inline: Boolean }, { _id: false })] }, { _id: false })], default: undefined },
  sentAt: { type: Date, required: true },
}, { timestamps: true });
messageSchema.index({ channelId: 1, providerMessageId: 1 }, { unique: true });
messageSchema.index({ channelId: 1, sentAt: -1, providerMessageId: -1 });
messageSchema.index({ sentAt: 1 }, { expireAfterSeconds: MESSAGE_RETENTION_SECONDS });
// Cover retained-channel discovery without reading every stored message body.
messageSchema.index({ sentAt: 1, channelId: 1 });
export const IndexedMessage = model("IndexedMessage", messageSchema);

const profileNoteSchema = new Schema({ viewerId: { type: String, required: true }, userId: { type: String, required: true },
  note: { type: String, default: "", maxlength: 2000 } }, { timestamps: true });
profileNoteSchema.index({ viewerId: 1, userId: 1 }, { unique: true });
export const UserProfileNote = model("UserProfileNote", profileNoteSchema);

export const SuspiciousAccount = model("SuspiciousAccount", new Schema({
  username: { type: String, required: true },
  userId: { type: String, required: true, index: true },
  serverId: { type: Schema.Types.ObjectId, ref: "Server" },
  risk: { type: Number, min: 0, max: 100, required: true },
  patterns: [String],
  reasons: [String],
  status: { type: String, enum: ["new", "in-review", "reviewed", "dismissed"], default: "new" },
  evidence: [{ kind: { type: String, enum: ["message", "link"] }, content: String, location: String, at: Date }],
  notes: [{ at: Date, text: String }],
}, { timestamps: true }));

export const Draft = model("Draft", new Schema({
  viewerId: { type: String, required: true, index: true },
  revision: { type: Number, default: 0 },
  lastUsedAt: Date,
  title: { type: String, required: true },
  body: { type: String, default: "" },
  folder: { type: String, default: "General" },
  tags: [String],
  status: { type: String, enum: ["ready", "draft", "edited"], default: "draft" },
  trashed: { type: Boolean, default: false },
  template: { type: Boolean, default: false },
}, { timestamps: true }));

const reviewSchema = new Schema({ viewerId: { type: String, required: true }, key: { type: String, required: true },
  status: { type: String, enum: ["new", "in-review", "reviewed", "dismissed"], default: "new" },
  notes: [{ at: Date, text: String }], history: [{ at: Date, text: String }],
}, { timestamps: true });
reviewSchema.index({ viewerId: 1, key: 1 }, { unique: true });
export const SignalReview = model("SignalReview", reviewSchema);

// Original forum bodies are read from Discord, never copied into this metadata index.
const opportunityForumSchema = new Schema({
  _id: String, version: Number, forumProviderId: String, channelId: { type: Schema.Types.ObjectId, ref: "Channel", required: true },
  parentId: { type: Schema.Types.ObjectId, ref: "Channel", required: true }, serverId: { type: Schema.Types.ObjectId, ref: "Server", required: true },
  accountId: { type: Schema.Types.ObjectId, ref: "Account", required: true }, providerMessageId: String,
  title: String, kind: String, intent: String, compensation: String, reasons: [String], skills: [String],
  author: String, authorId: String, authorUsername: String, authorAvatarHash: String, authorDiscriminator: String,
  postedAt: Date, activityAt: Date, checkedAt: Date,
}, { timestamps: true });
opportunityForumSchema.index({ serverId: 1, kind: 1, activityAt: -1 });
opportunityForumSchema.index({ forumProviderId: 1, channelId: 1 });
opportunityForumSchema.index({ version: 1, postedAt: -1 });
export const OpportunityForum = model("OpportunityForum", opportunityForumSchema);
// A reviewed original is cached for one day from capture, independently of its publication date.
// Normal channel-message retention remains based on sentAt.
const opportunityOriginalSchema = new Schema({
  _id: String, providerChannelId: { type: String, required: true },
  accountIds: [{ type: Schema.Types.ObjectId, ref: "Account" }],
  raw: Schema.Types.Mixed, message: Schema.Types.Mixed, activityId: String,
  capturedAt: { type: Date, required: true }, expiresAt: { type: Date, required: true },
});
opportunityOriginalSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
opportunityOriginalSchema.index({ providerChannelId: 1 });
opportunityOriginalSchema.index({ accountIds: 1 });
export const OpportunityOriginal = model("OpportunityOriginal", opportunityOriginalSchema);
const opportunitySourceSchema = new Schema({
  _id: String, version: Number, sourceAccountId: Schema.Types.ObjectId, offset: { type: Number, default: 0 },
  complete: { type: Boolean, default: false }, initialComplete: { type: Boolean, default: false },
  frontier: [String], pendingFrontier: [String], postsChecked: { type: Number, default: 0 },
  nextCheckAt: Date, retryAt: Date, error: String, limited: Boolean,
  leaseId: String, leaseUntil: Date,
}, { timestamps: true });
export const OpportunitySource = model("OpportunitySource", opportunitySourceSchema);
