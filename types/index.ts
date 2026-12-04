export type ConnectionStatus = "online" | "idle" | "offline" | "error";
export type SecurityState = "secure" | "warning";

export interface Account {
  id: string;
  alias: string;
  identifier: string;
  status: ConnectionStatus;
  servers: number;
  channels: number;
  lastSync: string;
  security: SecurityState;
  group: string;
  color: string;
  avatarUrl?: string;
  autoScanEnabled?: boolean;
  nextScanAt?: string;
  topologyMappedAt?: string;
  mappedChannels?: number;
  issue?: string;
}

export interface Server {
  id: string;
  providerGuildId?: string;
  iconUrl?: string;
  mappedChannels?: number;
  name: string;
  accountId: string;
  accountIds?: string[];
  membershipIds?: string[];
  members: number;
  channels: number;
  lastScanned: string;
  status: "healthy" | "flagged" | "monitored" | "not-scanned";
  flags: number;
  groups: string[];
  description: string;
  topics: string[];
  suspiciousUsers: number;
  activeDiscussions: number;
  color: string;
}

export interface Channel {
  id: string;
  providerChannelId?: string;
  serverId: string;
  name: string;
  category: string;
  unread: number;
  description: string;
  restricted?: boolean;
  type?: number;
  parentProviderChannelId?: string;
  archived?: boolean;
  messageCount?: number;
  lastMessageAt?: string;
  historyStatus?: "pending" | "syncing" | "retrying" | "ready";
  historyRetryAt?: string;
}

export interface Message {
  id: string;
  providerMessageId?: string;
  channelId: string;
  author: string;
  authorId?: string;
  avatarUrl?: string;
  username?: string;
  discriminator?: string;
  contentVersion?: number;
  messageType?: number;
  editedAt?: string;
  mentions?: { id: string; name: string }[];
  attachments?: { id: string; name: string; url: string; proxyUrl?: string; contentType?: string; size?: number; width?: number; height?: number }[];
  embeds?: { title?: string; description?: string; url?: string; color?: number; author?: string; footer?: string; imageUrl?: string; thumbnailUrl?: string; fields?: { name: string; value: string; inline?: boolean }[] }[];
  time: string;
  text: string;
  label?: { text: string; tone: "info" | "ok" | "warn" | "danger" | "violet" };
  reactions?: number;
  replies?: number;
}

export interface MessagePage extends ApiResult<Message[]> {
  source?: "discord";
  sync?: { checked: boolean; hasMore: boolean; error?: string };
  pagination: { direction: "older" | "newer"; hasMore: boolean; nextCursor: string | null; oldestCursor: string | null; newestCursor: string | null; windowStartAt: string; windowEndAt: string };
}

export interface ForumPostPage extends ApiResult<Channel[]> {
  pagination: { hasMore: boolean; nextOffset: number | null; total?: number };
  warning?: string;
}

export type OpportunityKind = "paid-project" | "revenue-project";
export interface Opportunity {
  contentCached?: boolean;
  contentExpiresAt?: string;
  source: "retained" | "forum";
  sortAt: string;
  intent: "hiring" | "offering" | "venture";
  evidence: string[];
  id: string;
  kind: OpportunityKind;
  title: string;
  compensation: string;
  reasons: string[];
  skills: string[];
  server: { id: string; name: string; providerGuildId?: string; iconUrl?: string };
  channel: { id: string; name: string };
  message: Message;
  url: string;
  discordUrl?: string;
}
export interface OpportunityPage extends ApiResult<Opportunity[]> {
  discovery?: { running: boolean; complete: boolean; forumsTotal: number; forumsCompleted: number; postsChecked: number; failedForums: number; limitedForums: number; error?: string };
  pagination: { hasMore: boolean; nextCursor: string | null; windowStartAt: string; windowEndAt: string };
}

export interface MemberProfile {
  userId: string; displayName: string; username?: string; discriminator?: string; avatarUrl?: string; bannerUrl?: string; accentColor?: number; bio?: string; bot?: boolean;
  createdAt?: string; joinedAt?: string; roles: { id: string; name: string; color: number; emoji?: string }[]; rolesAvailable: boolean; source: "discord" | "indexed"; note: string;
  connections: { id: string; type: string; name: string; verified: boolean; url?: string }[]; connectionsAvailable: boolean;
  badges: { id: string; description: string; iconUrl: string }[]; pronouns?: string;
  relationship: "none" | "friend" | "incoming" | "outgoing" | "blocked" | "self" | "unavailable";
  presence?: { status: "online" | "idle" | "dnd" | "offline" | "unknown"; observedAt?: string; customStatus?: { text?: string; emoji?: string; emojiUrl?: string } };
  accounts: { id: string; name: string; avatarUrl?: string }[]; actingAccountId?: string;
}

export interface OverviewSummary {
  updatedAt: string;
  windowStartAt: string;
  metrics: { connectedAccounts: number; servers: number; accessibleChannels: number; indexedChannels: number; messages: number; activeJobs: number };
  activity: { hour: string; value: number }[];
  recentServers: { id: string; name: string; channels: number; accounts: number; iconUrl?: string }[];
  recentMessages: { id: string; author: string; avatarUrl?: string; text: string; time: string; channel: string; channelId: string; server: string; serverId: string }[];
}

export interface DatabaseStorage { dataBytes: number; indexBytes: number; usedBytes: number; limitBytes: number; scope: "database"; updatedAt: string }

export interface FleetStatus { totalAccounts: number; queued: number; processing: number; paused: number; workerLimit: number; intervalSeconds: number; longestWaitingSeconds: number }

export type ScanStatus = "queued" | "processing" | "completed" | "paused" | "failed" | "restricted" | "cancelled";

export interface ScanJob {
  id: string;
  accountId?: string;
  account: string;
  server: string;
  channels: number;
  servers?: number;
  messages?: number;
  skipped?: number;
  inactive?: number;
  alreadyScanned?: number;
  historyRequests?: number;
  phase?: string;
  mappedServers?: number;
  mappedChannels?: number;
  backlog?: number;
  automatic?: boolean;
  yields?: number;
  windowStartAt?: string;
  windowEndAt?: string;
  status: ScanStatus;
  progress: number;
  lastActivity: string;
  error?: string;
}

export interface BackgroundTask {
  id: string;
  name: string;
  status: "running" | "idle" | "paused";
  processed: number;
  rate: string;
}

export type SuspectPattern =
  | "Phishing"
  | "Impersonation"
  | "Suspicious Links"
  | "Fake Giveaways"
  | "Fraudulent Offers"
  | "Repetitive Spam"
  | "Fake Admin";

export type ReviewStatus = "new" | "in-review" | "reviewed" | "dismissed";

export interface EvidenceRecord {
  id: string;
  kind: "message" | "link";
  content: string;
  location: string;
  time: string;
}

export interface SuspiciousAccount {
  avatarUrl?: string;
  id: string;
  username: string;
  userId: string;
  risk: number;
  server: string;
  patterns: SuspectPattern[];
  evidence: number;
  lastSeen: string;
  status: ReviewStatus;
  firstSeen: string;
  aliases: string[];
  reasons: string[];
  evidenceRecords: EvidenceRecord[];
  notes: { at: string; text: string }[];
  history: { at: string; text: string }[];
}

export interface AIRecommendation {
  id: string;
  server: string;
  channel: string;
  summary: string;
  tags: string[];
  score: number;
  time: string;
  replies: number;
  type: string;
  account: string;
  author: string;
  original: string;
  context: string;
  safety: { label: string; tone: "ok" | "warn" | "danger"; confidence: number; note: string };
  suggestions: Record<"Professional" | "Friendly" | "Short" | "Technical", string>;
}

export interface Draft {
  revision?: number;
  id: string;
  title: string;
  body: string;
  folder: string;
  tags: string[];
  status: "ready" | "draft" | "edited";
  updatedAt: string;
  trashed?: boolean;
  template?: boolean;
  lastUsed?: string;
}

export interface AnalyticsSummary {
  updatedAt?: string;
  windowStartAt?: string;
  kpis: { label: string; value: number; delta: number }[];
  messages: { day: string; value: number }[];
  opportunities: { day: string; value: number }[];
  patterns: { name: string; value: number }[];
  channelTypes: { name: string; value: number; channels: number }[];
  riskServers: { id: string; name: string; level: "critical" | "high" | "medium" | "low"; channels: number; flags: number; trend: number }[];
  weekly: { title: string; text: string }[];
}

export interface WorkspaceSettings {
  workspaceName: string;
  orgType: string;
  defaultPage: string;
  timeZone: string;
  language: string;
  scanInterval: string;
  concurrentJobs: string;
  includeKeywords: string[];
  excludeKeywords: string[];
  autoIndex: boolean;
  notifications: Record<string, boolean>;
  retentionMessages: string;
  retentionAnalytics: string;
  aiProvider: string;
  aiTone: string;
  aiLength: string;
  aiLanguage: string;
  useContext: boolean;
  followUps: boolean;
  theme: "dark" | "light" | "system";
  density: "comfortable" | "compact";
  reducedMotion: boolean;
  scamThreshold: number;
  userThreshold: number;
}

export interface NotificationItem {
  id: string;
  title: string;
  body: string;
  time: string;
  tone: "info" | "warn" | "danger" | "ok";
  read: boolean;
  accountId?: string;
  jobId?: string;
  messages?: number;
}

export interface NotificationPage extends ApiResult<NotificationItem[]> { unread: number; nextCursor: string | null }

/** Wrapper returned by every API adapter so the UI can show loading/error/empty states. */
export interface ApiResult<T> {
  data: T;
  demo: boolean;
}

export interface SearchResult { id: string; kind: "server" | "channel" | "user" | "message"; title: string; description: string; url: string; avatarUrl?: string; time?: string }
export interface SessionInfo { id: string; current: boolean; createdAt: string; expiresAt: string; agent: string }
