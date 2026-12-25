export type RespondMode = 'disabled' | 'commands_only' | 'mention_only' | 'always';
export type DeleteMode = 'silent' | 'notify' | 'confirm';
export type RuleMode = 'log' | 'inherit' | DeleteMode;
export type RuleMatchType = 'contains' | 'regex' | 'system1';
export type Recurrence = 'none' | 'daily' | 'weekly' | 'monthly' | 'yearly';
export type ReminderStatus = 'pending' | 'sent' | 'cancelled';
export type PendingDeletionStatus = 'pending' | 'approved' | 'rejected' | 'expired' | 'failed';
export type ChatType = 'dm' | 'group';
export type WaConnectionState = 'disconnected' | 'connecting' | 'qr' | 'open' | 'logged_out';
export type ActivityLevel = 'info' | 'warn' | 'error';
export type AckMode = 'none' | 'reaction' | 'placeholder_edit';
export type WebSearchProvider = 'openrouter' | 'searxng';
export type WebSearchEngine = 'auto' | 'parallel' | 'exa' | 'perplexity';
export type ReasoningEffort = 'off' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';

export const MODEL_PRESETS = [
  'deepseek/deepseek-v4.1-flash-1214',
  'z-ai/glm-5.4',
] as const;

export interface ModelProfileRecord {
  modelId: string;
  name: string;
  supportsVision: boolean;
  supportsTools: boolean;
  reasoningSupported: boolean;
  reasoningToggle: boolean;
  allowedEfforts: Array<Exclude<ReasoningEffort, 'off'>>;
  defaultEffort: ReasoningEffort | null;
  bodyOverrides: Record<string, unknown>;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface AuthUser {
  id: number | string;
  username: string;
}

export interface RuntimeSettings {
  openrouter_model: string;
  openrouter_vision_model: string;
  openrouter_text_effort: ReasoningEffort | null;
  openrouter_vision_effort: ReasoningEffort | null;
  openrouter_max_tokens: number;
  openrouter_temperature: number | null;
  system_prompt: string;
  bot_name: string;
  bot_prefix: string;
  timezone: string;
  admin_numbers: string[];
  allow_all_chats: boolean;
  allow_self_chat: boolean;
  default_delete_mode: DeleteMode;
  default_delete_warning: string;
  default_confirm_timeout_minutes: number;
  moderation_eval_model: string | null;
  moderation_eval_effort: ReasoningEffort | null;
  moderation_eval_threshold: number;
  moderation_context_limit: number;
  memory_optimize_model: string | null;
  memory_optimize_effort: ReasoningEffort | null;
  allowed_reply_numbers: string[];
  reply_prefix_enabled: boolean;
  reply_prefix_text: string;
  ack_mode: AckMode;
  web_search_enabled: boolean;
  web_search_provider: WebSearchProvider;
  web_search_engine: WebSearchEngine;
  web_search_max_results: number;
  location_ttl_days: number;
}

export interface SettingsResponse {
  settings: RuntimeSettings;
  env: {
    openrouterApiKeyConfigured: boolean;
    openrouterBaseUrl: string;
    searxngConfigured: boolean;
    searxngBaseUrl: string | null;
    googleMapsApiKeyConfigured: boolean;
    dashboardUsername: string;
    dashboardSecureCookie: boolean;
    dataDir: string;
    defaultTimezone: string;
  };
  presets: string[];
}

export interface ChatRecord {
  jid: string;
  name: string;
  chatType: ChatType;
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
  botIsAdmin: boolean;
  messageCount: number;
  lastMessageAtMs: number | null;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface MemoryRecord {
  id: number;
  scope: string; // 'global' or chat_jid
  content: string;
  tags: string;
  createdBy: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface ListItemRecord {
  id: number;
  listId: number;
  text: string;
  done: boolean;
  createdBy: string;
  createdByName: string;
  createdAtMs: number;
  completedAtMs: number | null;
}

export interface ListRecord {
  id: number;
  scope: string; // 'global' or chat_jid
  name: string;
  description: string;
  createdBy: string;
  createdAtMs: number;
  updatedAtMs: number;
  itemCount: number;
  openCount: number;
  doneCount: number;
}

export interface ListWithItems extends ListRecord {
  items: ListItemRecord[];
}

export type MemoryMaintenanceActionType = 'update' | 'merge' | 'delete';

export interface MemoryMaintenanceAction {
  id: string;
  type: MemoryMaintenanceActionType;
  scope: string;
  targetIds: number[];
  originals: Array<{ id: number; content: string; tags: string }>;
  proposedContent: string | null;
  proposedTags: string | null;
  reason: string;
}

export interface MemoryMaintenancePreviewResponse {
  scope: string;
  model: string;
  effort: ReasoningEffort | null;
  latencyMs: number;
  memoryCount: number;
  summary: string;
  actions: MemoryMaintenanceAction[];
}

export interface MemoryMaintenanceApplyResult {
  applied: number;
  updated: number;
  merged: number;
  deleted: number;
  skipped: number;
  skippedReasons: string[];
}

export interface ReminderRecord {
  id: number;
  chatJid: string;
  creatorJid: string;
  message: string;
  dueAtMs: number;
  timezone: string;
  recurrence: Recurrence;
  checkContext: boolean;
  listId: number | null;
  status: ReminderStatus;
  lastError: string | null;
  createdAtMs: number;
  sentAtMs: number | null;
}

export interface ModerationRuleRecord {
  id: number;
  chatJid: string | null;
  chatJids: string[];
  isGlobal: boolean;
  pattern: string;
  isRegex: boolean;
  matchType: RuleMatchType;
  evalEnabled: boolean;
  evalPrompt: string | null;
  inspectImages: boolean;
  mode: RuleMode;
  notifyText: string | null;
  skipAdmins: boolean;
  enabled: boolean;
  createdBy: string;
  createdAtMs: number;
}

export interface System1EvalTestResponse {
  violates: boolean;
  reason: string | null;
  model: string;
  latencyMs: number;
  api?: 'decisions' | 'chat';
  probability?: number;
  cost?: number;
  error?: string;
}

export interface PendingDeletionRecord {
  id: number;
  chatJid: string;
  ruleId: number | null;
  matchedPattern: string;
  targetMessageId: string;
  targetSenderJid: string;
  targetParticipant: string | null;
  targetFromMe: boolean;
  targetSnippet: string;
  promptMessageId: string | null;
  status: PendingDeletionStatus;
  resolvedBy: string | null;
  error: string | null;
  expiresAtMs: number;
  createdAtMs: number;
  resolvedAtMs: number | null;
}

export interface ModerationLogRecord {
  id: number;
  ruleId: number | null;
  chatJid: string;
  senderJid: string;
  senderName: string;
  messageId: string;
  matchedPattern: string;
  action: string;
  resolvedBy: string | null;
  snippet: string;
  error: string | null;
  createdAtMs: number;
}

export interface GroupInviteInfo {
  code: string;
  jid: string;
  subject: string;
  description: string | null;
  size: number | null;
  creation: number | null;
  alreadyAdded: boolean;
}

export interface DashboardChatMessage {
  id: number;
  chatJid: string;
  role: 'user' | 'assistant';
  senderName: string;
  content: string;
  createdAtMs: number;
  // Client-only optional metadata for messages sent in this session
  model?: string;
  effort?: ReasoningEffort | null;
  latencyMs?: number;
  toolsUsed?: Array<{ name: string; ok: boolean }>;
  memoriesUsed?: number;
  imagePreviewUrl?: string;
}

export interface DashboardChatReply {
  reply: string;
  model: string;
  effort: ReasoningEffort | null;
  latencyMs: number;
  toolsUsed: Array<{ name: string; ok: boolean }>;
  memoriesUsed: number;
  historyKey: string;
}

export interface ActivityLogRecord {
  id: number;
  level: ActivityLevel;
  category: string;
  chatJid: string | null;
  summary: string;
  details: Record<string, unknown> | null;
  createdAtMs: number;
}

export interface OpenRouterModelInfo {
  id: string;
  name: string;
  contextLength: number | null;
  supportsVision: boolean;
  supportsTools: boolean;
  pricingPrompt: string | null;
  pricingCompletion: string | null;
}

export interface WaStatusInfo {
  state: WaConnectionState;
  connectedPhone: string | null;
  connectedName: string | null;
  connectedLid: string | null;
  lastDisconnectReason: string | null;
  hasQr: boolean;
  updatedAtMs: number;
}

export interface StatusResponse {
  wa: WaStatusInfo;
  stats: {
    enabledChats: number;
    totalChats: number;
    memories: number;
    pendingReminders: number;
    pendingDeletions: number;
    moderationHits24h: number;
  };
  uptimeSec: number;
  timezone: string;
}

export interface WaQrResponse {
  state: WaConnectionState;
  qrDataUrl: string | null;
  lastDisconnectReason: string | null;
}

export interface ModelTestResponse {
  ok: boolean;
  model: string;
  reply?: string;
  latencyMs: number;
  error?: string;
}
