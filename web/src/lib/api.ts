import type {
  ActivityLogRecord,
  AuthUser,
  ChatRecord,
  ChatType,
  DashboardChatMessage,
  DashboardChatReply,
  DeleteMode,
  GroupInviteInfo,
  ListItemRecord,
  ListWithItems,
  MemoryRecord,
  MemoryMaintenanceAction,
  MemoryMaintenanceApplyResult,
  MemoryMaintenancePreviewResponse,
  ModelProfileRecord,
  ModerationLogRecord,
  ModerationRuleRecord,
  ModelTestResponse,
  OpenRouterModelInfo,
  PendingDeletionRecord,
  PendingDeletionStatus,
  ReasoningEffort,
  Recurrence,
  ReminderRecord,
  ReminderStatus,
  RespondMode,
  RuleMatchType,
  RuleMode,
  RuntimeSettings,
  SettingsResponse,
  StatusResponse,
  System1EvalTestResponse,
  WaQrResponse,
} from '../types';

export class ApiError extends Error {
  status: number;
  data: unknown;

  constructor(message: string, status: number, data?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.data = data;
  }
}

export function getErrorMessage(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback;
}

let onUnauthorizedCallback: (() => void) | null = null;

export function setOnUnauthorized(cb: (() => void) | null) {
  onUnauthorizedCallback = cb;
}

function withQuery(
  path: string,
  params: Record<string, string | number | boolean | null | undefined>
): string {
  const qs = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') {
      qs.set(key, String(value));
    }
  }
  const qStr = qs.toString();
  return qStr ? `${path}?${qStr}` : path;
}

async function request<T>(
  path: string,
  options: RequestInit = {},
  suppressAuthRedirect = false
): Promise<T> {
  const headers = new Headers(options.headers);
  if (options.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(path, {
    ...options,
    headers,
    credentials: 'include',
  });

  const text = await res.text();
  let json: unknown = null;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
  }

  if (!res.ok) {
    const errMessage =
      (json &&
      typeof json === 'object' &&
      'error' in json &&
      typeof (json as { error: unknown }).error === 'string'
        ? (json as { error: string }).error
        : null) ||
      res.statusText ||
      `Request failed (${res.status})`;

    if (res.status === 401 && !suppressAuthRedirect && onUnauthorizedCallback) {
      onUnauthorizedCallback();
    }

    throw new ApiError(errMessage, res.status, json);
  }

  return json as T;
}

const post = <T>(path: string, body?: unknown, suppressAuthRedirect = false) =>
  request<T>(
    path,
    { method: 'POST', ...(body !== undefined ? { body: JSON.stringify(body) } : {}) },
    suppressAuthRedirect
  );

const put = <T>(path: string, body: unknown) =>
  request<T>(path, { method: 'PUT', body: JSON.stringify(body) });

const patch = <T>(path: string, body: unknown) =>
  request<T>(path, { method: 'PATCH', body: JSON.stringify(body) });

const del = <T>(path: string) => request<T>(path, { method: 'DELETE' });

export interface ChatUpdateInput {
  name: string;
  respondMode: RespondMode;
  moderateEnabled: boolean;
  moderationMode: DeleteMode | null;
  deleteWarningText: string | null;
  confirmTimeoutMinutes: number | null;
  adminNumbers: string[];
  allowedReplyNumbers: string[] | null;
  trustWaGroupAdmins: boolean;
  systemPromptOverride: string | null;
  useGlobalMemories: boolean;
}

export interface ReminderInput {
  chatJid: string;
  message: string;
  dueAtMs: number;
  timezone?: string;
  recurrence?: Recurrence;
  checkContext?: boolean;
  listId?: number | null;
}

export interface ModerationRuleInput {
  chatJid?: string | null;
  chatJids?: string[];
  isGlobal?: boolean;
  pattern: string;
  isRegex?: boolean;
  matchType?: RuleMatchType;
  evalEnabled?: boolean;
  evalPrompt?: string | null;
  inspectImages?: boolean;
  mode: RuleMode;
  notifyText: string | null;
  skipAdmins: boolean;
  enabled: boolean;
}

export interface ModelProfileFields {
  name: string;
  supportsVision?: boolean;
  supportsTools?: boolean;
  reasoningSupported?: boolean;
  reasoningToggle?: boolean;
  allowedEfforts?: Array<Exclude<ReasoningEffort, 'off'>>;
  defaultEffort?: ReasoningEffort | null;
  bodyOverrides?: Record<string, unknown>;
}

export const api = {
  // Auth
  me: () => request<{ authenticated: boolean; user?: AuthUser }>('/api/auth/me', {}, true),
  login: (username: string, password: string) =>
    post<{ user: AuthUser }>('/api/auth/login', { username, password }, true),
  logout: () => post<{ ok: true }>('/api/auth/logout', undefined, true),
  changePassword: (currentPassword: string, newPassword: string) =>
    post<{ ok: true }>('/api/auth/password', { currentPassword, newPassword }),

  // Status & WA
  getStatus: () => request<StatusResponse>('/api/status'),
  getWaQr: () => request<WaQrResponse>('/api/wa/qr'),
  pairWa: (phoneNumber: string) => post<{ pairingCode: string }>('/api/wa/pair', { phoneNumber }),
  logoutWa: () => post<{ ok: true }>('/api/wa/logout'),
  lookupInvite: (inviteLink: string) =>
    post<{ invite: GroupInviteInfo }>('/api/wa/invite/info', { inviteLink }),
  joinInvite: (body: { inviteLink: string; respondMode?: RespondMode; moderateEnabled?: boolean }) =>
    post<{ joined: boolean; jid: string; chat: ChatRecord }>('/api/wa/invite/join', body),

  // Chats
  getChats: () => request<{ chats: ChatRecord[] }>('/api/chats'),
  createChat: (body: {
    jid: string;
    name?: string;
    chatType?: ChatType;
    respondMode?: RespondMode;
    moderateEnabled?: boolean;
  }) => post<{ chat: ChatRecord }>('/api/chats', body),
  updateChat: (jid: string, body: Partial<ChatUpdateInput>) =>
    patch<{ chat: ChatRecord }>(`/api/chats/${encodeURIComponent(jid)}`, body),
  deleteChat: (jid: string) => del<{ ok: true }>(`/api/chats/${encodeURIComponent(jid)}`),

  // Memories
  getMemories: (params: { scope?: string; q?: string; limit?: number } = {}) =>
    request<{ memories: MemoryRecord[] }>(withQuery('/api/memories', params)),
  getMemoryScopes: () =>
    request<{ scopes: Array<{ scope: string; count: number }> }>('/api/memories/scopes'),
  createMemory: (body: { scope: string; content: string; tags?: string }) =>
    post<{ memory: MemoryRecord }>('/api/memories', body),
  updateMemory: (id: number, body: Partial<{ scope: string; content: string; tags: string }>) =>
    patch<{ memory: MemoryRecord }>(`/api/memories/${id}`, body),
  deleteMemory: (id: number) => del<{ ok: true }>(`/api/memories/${id}`),
  previewMemoryOptimization: (scope: string) =>
    post<MemoryMaintenancePreviewResponse>('/api/memories/optimize/preview', { scope }),
  applyMemoryOptimization: (scope: string, actions: MemoryMaintenanceAction[]) =>
    post<MemoryMaintenanceApplyResult>('/api/memories/optimize/apply', {
      scope,
      actions: actions.map((a) => ({
        id: a.id,
        type: a.type,
        scope: a.scope,
        targetIds: a.targetIds,
        proposedContent: a.proposedContent,
        proposedTags: a.proposedTags,
        reason: a.reason,
      })),
    }),

  // Lists
  getLists: (params: { scope?: string; includeGlobal?: boolean } = {}) =>
    request<{ lists: ListWithItems[] }>(withQuery('/api/lists', params)),
  createList: (body: { scope: string; name: string; description?: string; items?: string[] }) =>
    post<{ list: ListWithItems }>('/api/lists', body),
  updateList: (id: number, body: Partial<{ scope: string; name: string; description: string }>) =>
    patch<{ list: ListWithItems }>(`/api/lists/${id}`, body),
  deleteList: (id: number) => del<{ ok: true }>(`/api/lists/${id}`),
  addListItems: (listId: number, body: { text?: string; items?: string[] }) =>
    post<{ items: ListItemRecord[]; list: ListWithItems }>(`/api/lists/${listId}/items`, body),
  updateListItem: (listId: number, itemId: number, body: { text?: string; done?: boolean }) =>
    patch<{ item: ListItemRecord; list: ListWithItems }>(
      `/api/lists/${listId}/items/${itemId}`,
      body
    ),
  deleteListItem: (listId: number, itemId: number) =>
    del<{ ok: true; list: ListWithItems }>(`/api/lists/${listId}/items/${itemId}`),
  clearCompletedListItems: (listId: number) =>
    post<{ ok: true; removed: number; list: ListWithItems }>(
      `/api/lists/${listId}/clear-completed`
    ),

  // Reminders
  getReminders: (
    params: { status?: ReminderStatus | ''; chatJid?: string; limit?: number } = {}
  ) => request<{ reminders: ReminderRecord[] }>(withQuery('/api/reminders', params)),
  createReminder: (body: ReminderInput) => post<{ reminder: ReminderRecord }>('/api/reminders', body),
  updateReminder: (id: number, body: Partial<ReminderInput & { status: ReminderStatus }>) =>
    patch<{ reminder: ReminderRecord }>(`/api/reminders/${id}`, body),
  deleteReminder: (id: number) => del<{ ok: true }>(`/api/reminders/${id}`),

  // Moderation
  getModerationRules: (chatJid?: string, includeGlobal?: boolean) =>
    request<{ rules: ModerationRuleRecord[] }>(
      withQuery('/api/moderation/rules', { chatJid, includeGlobal })
    ),
  createModerationRule: (body: ModerationRuleInput) =>
    post<{ rule: ModerationRuleRecord }>('/api/moderation/rules', body),
  updateModerationRule: (id: number, body: Partial<ModerationRuleInput>) =>
    patch<{ rule: ModerationRuleRecord }>(`/api/moderation/rules/${id}`, body),
  addChatToModerationRule: (id: number, chatJid: string) =>
    post<{ rule: ModerationRuleRecord }>(`/api/moderation/rules/${id}/chats`, { chatJid }),
  removeChatFromModerationRule: (id: number, chatJid: string) =>
    del<{ rule: ModerationRuleRecord }>(
      `/api/moderation/rules/${id}/chats/${encodeURIComponent(chatJid)}`
    ),
  deleteModerationRule: (id: number) => del<{ ok: true }>(`/api/moderation/rules/${id}`),
  testModerationEval: (body: { message: string; rulePrompt: string; ruleLabel?: string }) =>
    post<System1EvalTestResponse>('/api/moderation/eval/test', body),
  getPendingDeletions: (status?: PendingDeletionStatus | '') =>
    request<{ pending: PendingDeletionRecord[] }>(
      withQuery('/api/moderation/pending', { status })
    ),
  resolvePendingDeletion: (id: number, decision: 'approve' | 'reject') =>
    post<{ pending: PendingDeletionRecord }>(`/api/moderation/pending/${id}/resolve`, { decision }),
  getModerationLogs: (params: { chatJid?: string; limit?: number } = {}) =>
    request<{ logs: ModerationLogRecord[] }>(withQuery('/api/moderation/logs', params)),

  // Settings & Models
  getSettings: () => request<SettingsResponse>('/api/settings'),
  updateSettings: (body: Partial<RuntimeSettings>) => put<SettingsResponse>('/api/settings', body),
  getModels: (refresh = false) =>
    request<{ models: OpenRouterModelInfo[]; cached: boolean }>(
      withQuery('/api/models', { refresh: refresh ? 1 : undefined })
    ),
  getDecisionModels: (refresh = false) =>
    request<{ models: OpenRouterModelInfo[]; cached: boolean }>(
      withQuery('/api/models/decisions', { refresh: refresh ? 1 : undefined })
    ),
  testModel: (model: string, effort?: ReasoningEffort | null) =>
    post<ModelTestResponse>('/api/models/test', {
      model,
      ...(effort !== undefined ? { effort } : {}),
    }),
  getModelProfiles: () => request<{ profiles: ModelProfileRecord[] }>('/api/model-profiles'),
  createModelProfile: (body: ModelProfileFields & { modelId: string }) =>
    post<{ profile: ModelProfileRecord }>('/api/model-profiles', body),
  updateModelProfile: (modelId: string, body: Partial<ModelProfileFields>) =>
    put<{ profile: ModelProfileRecord }>(
      `/api/model-profiles/${encodeURIComponent(modelId)}`,
      body
    ),
  deleteModelProfile: (modelId: string) =>
    del<{ ok: true }>(`/api/model-profiles/${encodeURIComponent(modelId)}`),

  // Dashboard Chat
  getDashboardChatHistory: (scope = 'global', limit = 50) =>
    request<{ historyKey: string; messages: DashboardChatMessage[] }>(
      withQuery('/api/chat', { scope, limit })
    ),
  sendDashboardChatMessage: (body: {
    message: string;
    scope?: string;
    targetChatJid?: string | null;
    imageDataUrl?: string | null;
  }) => post<DashboardChatReply>('/api/chat', body),
  clearDashboardChatHistory: (scope = 'global') =>
    del<{ ok: true }>(withQuery('/api/chat', { scope })),

  // Activity
  getActivity: (params: { limit?: number; category?: string } = {}) =>
    request<{ logs: ActivityLogRecord[] }>(withQuery('/api/activity', params)),
};
