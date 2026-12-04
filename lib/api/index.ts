/**
 * API adapter layer. Every function here is the seam where the real backend
 * (Node.js + MongoDB) plugs in. Accounts, scans, the overview, notifications,
 * servers, channels, messages, reports, AI, drafts, and settings use the authenticated backend.
 */
import type {
  Account, AIRecommendation, AnalyticsSummary, ApiResult, Channel, DatabaseStorage, Draft, Message,
  FleetStatus, ForumPostPage, MemberProfile, MessagePage, NotificationItem, NotificationPage, OverviewSummary, Opportunity, OpportunityKind, OpportunityPage, ScanJob, Server, SearchResult, SessionInfo, SuspiciousAccount, WorkspaceSettings,
} from "@/types";

export const API_BASE = process.env.NEXT_PUBLIC_API_BASE_URL ?? "";

/** Aggregate read-only reports that can take longer than a normal request on large workspaces. */
const SLOW_REPORT_TIMEOUT = 60000;

async function backendRequest<T>(path: string, body?: object, timeout = 20000): Promise<ApiResult<T>> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE}/api${path}`, {
      method: body ? "POST" : "GET", credentials: "include", cache: "no-store",
      ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(timeout),
    });
  } catch { throw new Error("Can't reach the OrbitSentry service. Please try again."); }
  const result = await response.json().catch(() => null);
  if (!response.ok) throw new Error(response.status === 401 ? "Your sign-in session has expired. Sign in again to continue." : result?.error ?? "The request failed. Please try again.");
  if (!result || result.demo !== false || result.data === undefined) throw new Error("The OrbitSentry service returned an unexpected response.");
  return result as ApiResult<T>;
}

export const api = {
  getOverview: () => backendRequest<OverviewSummary>("/overview", undefined, SLOW_REPORT_TIMEOUT),
  getDatabaseStorage: () => backendRequest<DatabaseStorage>("/database-storage"),
  getFleetStatus: () => backendRequest<FleetStatus>("/scan-status"),
  bulkAccounts: async (accountIds: string[], action: "scan" | "pause" | "resume"): Promise<ApiResult<{ accepted: number; skipped: number }>> => {
    const ids = [...new Set(accountIds)]; const total = { accepted: 0, skipped: 0 };
    for (let index = 0; index < ids.length; index += 500) { const result = await backendRequest<typeof total>("/accounts/actions", { accountIds: ids.slice(index, index + 500), action }); total.accepted += result.data.accepted; total.skipped += result.data.skipped; }
    return { data: total, demo: false };
  },
  getAccounts: () => backendRequest<Account[]>("/accounts"),
  importAccount: (cookieData: string) => backendRequest<Account>("/accounts/import", { cookieData }),
  disconnectAccount: (id: string) => backendRequest<{ id: string; removed: true }>(`/accounts/${encodeURIComponent(id)}/disconnect`, {}),
  clearAccounts: () => backendRequest<{ removed: number }>("/accounts/clear", {}),
  startScan: (id: string) => backendRequest<ScanJob>(`/accounts/${encodeURIComponent(id)}/scan`, {}),
  controlScan: (id: string, action: "pause" | "resume" | "cancel") => backendRequest<ScanJob>(`/scan-jobs/${encodeURIComponent(id)}/${action}`, {}),
  getServers: () => backendRequest<Server[]>("/servers", undefined, SLOW_REPORT_TIMEOUT),
  setAutomaticScan: (accountId: string, enabled: boolean) => backendRequest<{ enabled: boolean; nextScanAt?: string }>(`/accounts/${encodeURIComponent(accountId)}/auto-scan`, { enabled }),
  getServerStructure: (serverId: string) => backendRequest<{ id: string; providerChannelId?: string; name: string; type: number; parentProviderChannelId?: string | null; category?: string; restricted?: boolean }[]>(`/servers/${encodeURIComponent(serverId)}/structure`),
  getChannels: (serverId: string) => serverId ? backendRequest<Channel[]>(`/servers/${encodeURIComponent(serverId)}/channels`) : Promise.resolve({ data: [], demo: false }),
  getChannelInfo: (channelId: string) => backendRequest<Channel>(`/channels/${encodeURIComponent(channelId)}/details`),
  getForumPosts: (channelId: string, options: { offset?: number; q?: string } = {}) => {
    const query = new URLSearchParams(Object.entries(options).filter(([, value]) => value !== undefined).map(([key, value]) => [key, String(value)]));
    return backendRequest<Channel[]>(`/channels/${encodeURIComponent(channelId)}/posts${query.size ? `?${query}` : ""}`, undefined, 45000) as Promise<ForumPostPage>;
  },
  getMessages: (channelId: string, options: { before?: string; after?: string; until?: string; limit?: number; source?: "discord" } = {}) => {
    const query = new URLSearchParams(Object.entries(options).filter(([, value]) => value !== undefined).map(([key, value]) => [key, String(value)]));
    return backendRequest<Message[]>(`/channels/${encodeURIComponent(channelId)}/messages${query.size ? `?${query}` : ""}`, undefined, 45000) as Promise<MessagePage>;
  },
  getScanJobs: () => backendRequest<ScanJob[]>("/scan-jobs"),
  getUserProfile: (channelId: string, userId: string, accountId?: string, messageId?: string) => {
    const query = new URLSearchParams({ ...(accountId ? { accountId } : {}), ...(messageId ? { messageId } : {}) });
    return backendRequest<MemberProfile>(`/channels/${encodeURIComponent(channelId)}/users/${encodeURIComponent(userId)}/profile${query.size ? `?${query}` : ""}`);
  },
  saveUserNote: (channelId: string, userId: string, note: string, messageId?: string) => backendRequest<{ note: string }>(`/channels/${encodeURIComponent(channelId)}/users/${encodeURIComponent(userId)}/note`, { note, ...(messageId ? { messageId } : {}) }),
  profileAction: (channelId: string, userId: string, accountId: string, action: "friend" | "message", messageId?: string) => backendRequest<{ relationship?: MemberProfile["relationship"]; url?: string }>(`/channels/${encodeURIComponent(channelId)}/users/${encodeURIComponent(userId)}/actions`, { accountId, action, ...(messageId ? { messageId } : {}) }),
  clearScanHistory: () => backendRequest<{ removed: number; before: string }>("/scan-jobs/clear-history", {}),
  getSuspiciousAccounts: () => backendRequest<SuspiciousAccount[]>("/signals?refresh=true", undefined, SLOW_REPORT_TIMEOUT),
  reviewSignal: (key: string, action: { status?: SuspiciousAccount["status"]; note?: string }) => backendRequest<{ saved: true }>(`/signals/${encodeURIComponent(key)}/review`, action),
  getRecommendations: () => backendRequest<AIRecommendation[]>("/recommendations?refresh=true", undefined, SLOW_REPORT_TIMEOUT),
  generateReply: (id: string, options: { tone: string; length: string; language: string; goal: string; useContext: boolean }) => backendRequest<{ text: string; model: string }>(`/recommendations/${encodeURIComponent(id)}/reply`, options, 60000),
  getAIStatus: () => backendRequest<{ configured: boolean; provider: string; model: string }>("/ai/status"),
  getOpportunities: (options: { kind?: "all" | OpportunityKind; q?: string; serverId?: string; before?: string; until?: string } = {}) => {
    const query = new URLSearchParams(Object.entries(options).filter(([, value]) => value !== undefined && value !== "").map(([key, value]) => [key, String(value)]));
    return backendRequest<Opportunity[]>(`/opportunities${query.size ? `?${query}` : ""}`, undefined, SLOW_REPORT_TIMEOUT) as Promise<OpportunityPage>;
  },
  refreshOpportunities: () => backendRequest<{ ok: boolean }>("/opportunities/refresh", {}),
  getOpportunityOriginal: (channelId: string, messageId: string) => backendRequest<Pick<Opportunity, "message" | "kind" | "intent" | "title" | "compensation" | "reasons" | "skills" | "evidence" | "contentCached" | "contentExpiresAt">>(`/opportunities/forum/${encodeURIComponent(channelId)}/${encodeURIComponent(messageId)}`, undefined, 60000),
  getDrafts: () => backendRequest<Draft[]>("/drafts"),
  createDraft: (draft: Pick<Draft, "title" | "body" | "folder" | "tags" | "status" | "template">) => backendRequest<Draft>("/drafts", draft),
  updateDraft: (draft: Draft, action: "save" | "trash" | "restore" | "used") => backendRequest<Draft>(`/drafts/${encodeURIComponent(draft.id)}`, { revision: draft.revision ?? 0, action, ...(action === "save" ? { value: { title: draft.title, body: draft.body, folder: draft.folder, tags: draft.tags, status: draft.status, template: !!draft.template } } : {}) }),
  deleteDraft: (draft: Draft) => backendRequest<{ removed: true }>(`/drafts/${encodeURIComponent(draft.id)}`, { revision: draft.revision ?? 0, action: "delete" }),
  getAnalytics: (options: { hours?: number; accountId?: string; serverId?: string } = {}) => backendRequest<AnalyticsSummary>(`/analytics?${new URLSearchParams(Object.entries({ ...options, refresh: "true" }).filter(([, value]) => value !== undefined && value !== "").map(([key, value]) => [key, String(value)]))}`, undefined, SLOW_REPORT_TIMEOUT),
  getSettings: () => backendRequest<WorkspaceSettings>("/settings") as Promise<ApiResult<WorkspaceSettings> & { revision: number }>,
  saveSettings: (value: WorkspaceSettings, revision: number) => backendRequest<WorkspaceSettings>("/settings", { value, revision }) as Promise<ApiResult<WorkspaceSettings> & { revision: number }>,
  getSessions: () => backendRequest<SessionInfo[]>("/auth/sessions"),
  revokeSession: (id: string) => backendRequest<{ removed: boolean }>(`/auth/sessions/${encodeURIComponent(id)}/revoke`, {}),
  search: (query: string) => backendRequest<SearchResult[]>(`/search?q=${encodeURIComponent(query)}`, undefined, SLOW_REPORT_TIMEOUT),
  getNotifications: (before?: string) => backendRequest<NotificationItem[]>(`/notifications?limit=50${before ? `&before=${encodeURIComponent(before)}` : ""}`) as Promise<NotificationPage>,
  readNotifications: async (items: Pick<NotificationItem, "id" | "time">[]): Promise<ApiResult<{ read: number }>> => {
    let read = 0;
    for (let index = 0; index < items.length; index += 100) read += (await backendRequest<{ read: number }>("/notifications/read", { items: items.slice(index, index + 100) })).data.read;
    return { data: { read }, demo: false };
  },

  /**
   * Sign-in goes straight to the backend (NEXT_PUBLIC_API_BASE_URL) so the API sees the real client address
   * for the network allowlist. Cookies are shared with the dashboard because both are on the same host.
   */
  login: async (id: string, password: string, remember: boolean): Promise<{ ok: boolean; error?: string }> => {
    try {
      const res = await fetch(`${API_BASE}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ id, password, remember }),
      });
      if (res.ok) return { ok: true };
      if (res.status === 429) return { ok: false, error: "Too many attempts. Please wait a minute and try again." };
      const body = await res.json().catch(() => null);
      return { ok: false, error: body?.error ?? "Sign-in failed." };
    } catch {
      return { ok: false, error: "Can't reach the server. Please try again." };
    }
  },

  logout: async () => {
    const response = await fetch(`${API_BASE}/api/auth/logout`, { method: "POST", credentials: "include", signal: AbortSignal.timeout(15000) }).catch(() => null);
    if (!response?.ok) throw new Error("Sign-out could not be confirmed. Check the connection and retry.");
    window.location.href = "/login";
  },
};
