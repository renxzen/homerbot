import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Globe,
  Image as ImageIcon,
  Info,
  Loader2,
  Plus,
  Settings2,
  ShieldAlert,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import { api, getErrorMessage } from '../../lib/api';
import { shortJid } from '../../lib/format';
import type { ChatRecord, DeleteMode, ModerationRuleRecord, RespondMode } from '../../types';
import { Modal } from '../../components/Modal';
import { ModalFormFooter } from '../../components/ModalFormFooter';
import { PhoneChipInput } from '../../components/PhoneChipInput';
import { RuleModeBadge } from '../../components/Badges';
import { Toggle } from '../../components/Toggle';
import { useToast } from '../../components/Toast';
import { getRuleChatJids } from '../moderation/ModerationRuleModal';

export type ConfigureChatTab = 'general' | 'moderation' | 'access';

interface ConfigureChatModalProps {
  chat: ChatRecord | null;
  initialTab?: ConfigureChatTab;
  onClose: () => void;
  onSaved: (updated: ChatRecord) => void;
  onRulesChanged?: () => void;
}

interface ChatConfigDraft {
  name: string;
  respondMode: RespondMode;
  moderateEnabled: boolean;
  moderationMode: 'inherit' | DeleteMode;
  warningText: string;
  timeout: string;
  adminNumbers: string[];
  allowedReplyNumbers: string[];
  trustWaAdmins: boolean;
  promptOverride: string;
  useGlobalMemories: boolean;
}

function toDraft(chat: ChatRecord): ChatConfigDraft {
  return {
    name: chat.name,
    respondMode: chat.respondMode,
    moderateEnabled: chat.moderateEnabled,
    moderationMode: chat.moderationMode ?? 'inherit',
    warningText: chat.deleteWarningText ?? '',
    timeout: chat.confirmTimeoutMinutes !== null ? String(chat.confirmTimeoutMinutes) : '',
    adminNumbers: chat.adminNumbers ?? [],
    allowedReplyNumbers: chat.allowedReplyNumbers ?? [],
    trustWaAdmins: chat.trustWaGroupAdmins,
    promptOverride: chat.systemPromptOverride ?? '',
    useGlobalMemories: chat.useGlobalMemories,
  };
}

function RuleMatchBadges({ rule }: { rule: ModerationRuleRecord }) {
  return (
    <>
      {(rule.matchType === 'regex' || rule.isRegex) && (
        <span className="rounded bg-purple-50 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-purple-700 ring-1 ring-inset ring-purple-200">
          Regex
        </span>
      )}
      {(rule.matchType === 'system1' || rule.evalEnabled) && (
        <span className="inline-flex items-center gap-0.5 rounded bg-sky-50 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-sky-700 ring-1 ring-inset ring-sky-200">
          <Sparkles className="h-2.5 w-2.5" />
          {rule.matchType === 'system1' ? 'System 1' : '+ System 1'}
        </span>
      )}
      {rule.inspectImages && (
        <span className="inline-flex items-center gap-0.5 rounded bg-teal-50 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-teal-700 ring-1 ring-inset ring-teal-200">
          <ImageIcon className="h-2.5 w-2.5" />
          Images
        </span>
      )}
    </>
  );
}

export function ConfigureChatModal({
  chat,
  initialTab = 'general',
  onClose,
  onSaved,
  onRulesChanged,
}: ConfigureChatModalProps) {
  const toast = useToast();
  const [draft, setDraft] = useState<ChatConfigDraft | null>(null);
  const [tab, setTab] = useState<ConfigureChatTab>(initialTab);
  const [saving, setSaving] = useState(false);

  const [allRules, setAllRules] = useState<ModerationRuleRecord[]>([]);
  const [loadingRules, setLoadingRules] = useState(false);
  const [selectedRuleId, setSelectedRuleId] = useState('');
  const [mutatingRuleId, setMutatingRuleId] = useState<number | null>(null);

  const loadRules = useCallback(async () => {
    setLoadingRules(true);
    try {
      const res = await api.getModerationRules();
      setAllRules(res.rules);
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to load moderation rules'));
    } finally {
      setLoadingRules(false);
    }
  }, [toast]);

  useEffect(() => {
    if (chat) {
      setDraft(toDraft(chat));
      setTab(initialTab);
      setSelectedRuleId('');
      void loadRules();
    } else {
      setDraft(null);
      setAllRules([]);
      setSelectedRuleId('');
    }
  }, [chat, initialTab, loadRules]);

  const setField = <K extends keyof ChatConfigDraft>(key: K, value: ChatConfigDraft[K]) => {
    setDraft((prev) => (prev ? { ...prev, [key]: value } : prev));
  };

  const { assignedRules, globalRules, availableRules, activeRuleCount } = useMemo(() => {
    if (!chat) {
      return { assignedRules: [], globalRules: [], availableRules: [], activeRuleCount: 0 };
    }
    const assigned: ModerationRuleRecord[] = [];
    const global: ModerationRuleRecord[] = [];
    const available: ModerationRuleRecord[] = [];
    for (const rule of allRules) {
      if (rule.isGlobal) {
        global.push(rule);
      } else if (getRuleChatJids(rule).includes(chat.jid)) {
        assigned.push(rule);
      } else {
        available.push(rule);
      }
    }
    const activeAssignedCount = assigned.filter((r) => r.enabled).length;
    const activeGlobalCount = draft?.moderateEnabled
      ? global.filter((r) => r.enabled).length
      : 0;
    return {
      assignedRules: assigned,
      globalRules: global,
      availableRules: available,
      activeRuleCount: activeAssignedCount + activeGlobalCount,
    };
  }, [allRules, chat, draft?.moderateEnabled]);

  const handleAssignRule = async () => {
    if (!chat || !selectedRuleId) return;
    const id = Number.parseInt(selectedRuleId, 10);
    if (!Number.isFinite(id)) return;
    setMutatingRuleId(id);
    try {
      const res = await api.addChatToModerationRule(id, chat.jid);
      setAllRules((prev) => prev.map((r) => (r.id === id ? res.rule : r)));
      setSelectedRuleId('');
      onRulesChanged?.();
      toast.success('Rule assigned to this chat.');
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to assign rule'));
    } finally {
      setMutatingRuleId(null);
    }
  };

  const handleRemoveRule = async (rule: ModerationRuleRecord) => {
    if (!chat) return;
    setMutatingRuleId(rule.id);
    try {
      const res = await api.removeChatFromModerationRule(rule.id, chat.jid);
      setAllRules((prev) => prev.map((r) => (r.id === rule.id ? res.rule : r)));
      onRulesChanged?.();
      toast.success('Chat removed from rule.');
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to remove chat from rule'));
    } finally {
      setMutatingRuleId(null);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!chat || !draft) return;

    const timeoutVal =
      draft.timeout.trim() === '' ? null : Number.parseInt(draft.timeout.trim(), 10);
    if (timeoutVal !== null && (!Number.isFinite(timeoutVal) || timeoutVal < 1)) {
      toast.error('Confirm timeout must be a positive number of minutes.');
      return;
    }

    setSaving(true);
    try {
      const res = await api.updateChat(chat.jid, {
        name: draft.name.trim() || chat.name,
        respondMode: draft.respondMode,
        moderateEnabled: draft.moderateEnabled,
        moderationMode: draft.moderationMode === 'inherit' ? null : draft.moderationMode,
        deleteWarningText: draft.warningText.trim() === '' ? null : draft.warningText.trim(),
        confirmTimeoutMinutes: timeoutVal,
        adminNumbers: draft.adminNumbers,
        allowedReplyNumbers:
          draft.allowedReplyNumbers.length > 0 ? draft.allowedReplyNumbers : null,
        trustWaGroupAdmins: draft.trustWaAdmins,
        systemPromptOverride:
          draft.promptOverride.trim() === '' ? null : draft.promptOverride.trim(),
        useGlobalMemories: draft.useGlobalMemories,
      });
      onSaved(res.chat);
      onClose();
      toast.success('Chat configuration saved.');
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to save configuration'));
    } finally {
      setSaving(false);
    }
  };

  const tabs: Array<{
    id: ConfigureChatTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: number;
  }> = [
    { id: 'general', label: 'General', icon: Settings2 },
    {
      id: 'moderation',
      label: 'Moderation',
      icon: ShieldAlert,
      badge: activeRuleCount > 0 ? activeRuleCount : undefined,
    },
    { id: 'access', label: 'Access', icon: Users },
  ];

  return (
    <Modal
      open={Boolean(chat && draft)}
      onClose={onClose}
      title={`Configure ${chat?.name || shortJid(chat?.jid)}`}
      subtitle={chat?.jid}
      size="lg"
      footer={
        <ModalFormFooter
          formId="configure-chat-form"
          onCancel={onClose}
          saving={saving}
          submitLabel="Save Changes"
        />
      }
    >
      {chat && draft && (
        <form id="configure-chat-form" onSubmit={handleSave} className="space-y-4">
          {/* Pill Tab Bar */}
          <div className="inline-flex w-full rounded-xl border border-slate-200 bg-slate-50 p-1 text-xs font-medium sm:w-auto">
            {tabs.map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3.5 py-1.5 transition sm:flex-initial ${
                    active
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Icon className={`h-3.5 w-3.5 ${active ? 'text-emerald-600' : 'text-slate-400'}`} />
                  <span>{item.label}</span>
                  {item.badge !== undefined && (
                    <span
                      className={`inline-flex min-w-4 items-center justify-center rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
                        active
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-slate-200 text-slate-700'
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* General Tab */}
          {tab === 'general' && (
            <div className="space-y-4">
              <section className="space-y-4 rounded-xl border border-slate-200 bg-slate-50/50 p-4">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-600">
                  Custom Prompt &amp; Memory
                </h3>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    System Prompt Override
                  </label>
                  <textarea
                    rows={4}
                    value={draft.promptOverride}
                    onChange={(e) => setField('promptOverride', e.target.value)}
                    placeholder="Optional custom persona, tone, or instructions just for this chat..."
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                  />
                  <p className="mt-1 text-[11px] text-slate-500">
                    Replaces the global system prompt for replies in this chat (leave blank to use the global prompt).
                  </p>
                </div>
                <div className="border-t border-slate-200/70 pt-3">
                  <Toggle
                    checked={draft.useGlobalMemories}
                    onChange={(v) => setField('useGlobalMemories', v)}
                    label="Use global memories"
                    description="Include global-scoped memories when replying in this chat"
                  />
                </div>
              </section>

              <section className="space-y-4 rounded-xl border border-slate-200 bg-slate-50/50 p-4">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-600">
                  Chat Basics
                </h3>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">
                      Display Name
                    </label>
                    <input
                      type="text"
                      value={draft.name}
                      onChange={(e) => setField('name', e.target.value)}
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">
                      Respond Mode
                    </label>
                    <select
                      value={draft.respondMode}
                      onChange={(e) => setField('respondMode', e.target.value as RespondMode)}
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                    >
                      <option value="disabled">Disabled</option>
                      <option value="commands_only">Commands Only</option>
                      <option value="mention_only">Mention Only</option>
                      <option value="always">Always</option>
                    </select>
                  </div>
                </div>
              </section>
            </div>
          )}

          {/* Moderation Tab */}
          {tab === 'moderation' && (
            <div className="space-y-4">
              <section className="space-y-4 rounded-xl border border-slate-200 bg-slate-50/50 p-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-600">
                    Active Moderation Rules
                  </h3>
                  {loadingRules && <Loader2 className="h-3.5 w-3.5 animate-spin text-slate-400" />}
                </div>

                {chat.chatType === 'dm' && (
                  <div className="flex items-start gap-2 rounded-lg border border-sky-200 bg-sky-50/70 px-3 py-2 text-xs text-sky-900">
                    <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-600" />
                    <span>Automatic moderation rules only run on group chats.</span>
                  </div>
                )}

                {/* Rules assigned specifically to this chat */}
                <div className="space-y-2">
                  <div className="text-xs font-medium text-slate-700">
                    Chat-specific rules ({assignedRules.length})
                  </div>
                  {assignedRules.length === 0 ? (
                    <div className="rounded-lg border border-dashed border-slate-200 bg-white px-3 py-2.5 text-xs text-slate-500">
                      No rules are assigned directly to this chat.
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      {assignedRules.map((rule) => (
                        <div
                          key={rule.id}
                          className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 ${
                            !rule.enabled ? 'opacity-65' : ''
                          }`}
                        >
                          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                            <code className="break-all rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs text-slate-900">
                              {rule.pattern}
                            </code>
                            <RuleMatchBadges rule={rule} />
                            <RuleModeBadge mode={rule.mode} />
                            {!rule.enabled && (
                              <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500">
                                Disabled
                              </span>
                            )}
                          </div>
                          <button
                            type="button"
                            disabled={mutatingRuleId === rule.id}
                            onClick={() => void handleRemoveRule(rule)}
                            className="inline-flex shrink-0 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-rose-600 transition hover:border-rose-200 hover:bg-rose-50 disabled:opacity-50"
                          >
                            {mutatingRuleId === rule.id ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <X className="h-3 w-3" />
                            )}
                            Remove
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  {availableRules.length > 0 && (
                    <div className="flex flex-col gap-2 pt-1 sm:flex-row">
                      <select
                        value={selectedRuleId}
                        onChange={(e) => setSelectedRuleId(e.target.value)}
                        className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-700 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                      >
                        <option value="">Add existing rule to this chat...</option>
                        {availableRules.map((rule) => (
                          <option key={rule.id} value={String(rule.id)}>
                            {rule.pattern}
                            {!rule.enabled ? ' (disabled)' : ''}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={!selectedRuleId || mutatingRuleId !== null}
                        onClick={() => void handleAssignRule()}
                        className="inline-flex shrink-0 items-center justify-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-100 disabled:opacity-50"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Add Rule
                      </button>
                    </div>
                  )}
                </div>

                {/* Global moderation rules toggle & read-only list */}
                <div className="space-y-2.5 border-t border-slate-200/70 pt-3">
                  <Toggle
                    checked={draft.moderateEnabled}
                    onChange={(v) => setField('moderateEnabled', v)}
                    label="Apply global moderation rules"
                    description="Also run global moderation rules in this group"
                  />

                  {globalRules.length > 0 && (
                    <div className="space-y-1.5">
                      {globalRules.map((rule) => (
                        <div
                          key={rule.id}
                          className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 ${
                            !draft.moderateEnabled || !rule.enabled ? 'opacity-55' : ''
                          }`}
                        >
                          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                            <code className="break-all rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs text-slate-900">
                              {rule.pattern}
                            </code>
                            <RuleMatchBadges rule={rule} />
                            <RuleModeBadge mode={rule.mode} />
                            {!rule.enabled && (
                              <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500">
                                Disabled
                              </span>
                            )}
                          </div>
                          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-700 ring-1 ring-inset ring-emerald-200">
                            <Globe className="h-2.5 w-2.5" />
                            Global
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </section>

              <section className="space-y-4 rounded-xl border border-slate-200 bg-slate-50/50 p-4">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-600">
                  Moderation Overrides
                </h3>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">
                      Deletion Mode
                    </label>
                    <select
                      value={draft.moderationMode}
                      onChange={(e) =>
                        setField('moderationMode', e.target.value as 'inherit' | DeleteMode)
                      }
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                    >
                      <option value="inherit">Inherit (global default)</option>
                      <option value="silent">Silent (delete immediately)</option>
                      <option value="notify">Notify (delete + send warning)</option>
                      <option value="confirm">Confirm (ask admin approval)</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">
                      Confirm Timeout (minutes)
                    </label>
                    <input
                      type="number"
                      min={1}
                      value={draft.timeout}
                      onChange={(e) => setField('timeout', e.target.value)}
                      placeholder="Inherit global default"
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Custom Delete Warning Text
                  </label>
                  <input
                    type="text"
                    value={draft.warningText}
                    onChange={(e) => setField('warningText', e.target.value)}
                    placeholder="Leave blank to inherit global warning text"
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                  />
                </div>
              </section>
            </div>
          )}

          {/* Access Tab */}
          {tab === 'access' && (
            <section className="space-y-4 rounded-xl border border-slate-200 bg-slate-50/50 p-4">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-600">
                Permissions &amp; Admins
              </h3>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  Per-group Admin Numbers
                </label>
                <PhoneChipInput
                  values={draft.adminNumbers}
                  onChange={(v) => setField('adminNumbers', v)}
                  placeholder="e.g. 51999888777 (Enter or comma)"
                  helpText="Phone numbers with country code (digits only). These users can manage rules, memories, lists & confirm deletions in this chat."
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  Per-group Reply Whitelist{' '}
                  <span className="font-normal text-slate-400">(optional override)</span>
                </label>
                <PhoneChipInput
                  values={draft.allowedReplyNumbers}
                  onChange={(v) => setField('allowedReplyNumbers', v)}
                  placeholder="Leave empty to inherit global whitelist"
                  helpText="When non-empty, only these numbers (plus admins) get bot replies in this chat. Moderation still runs on everyone."
                />
              </div>
              {chat.chatType === 'group' && (
                <div className="border-t border-slate-200/70 pt-3">
                  <Toggle
                    checked={draft.trustWaAdmins}
                    onChange={(v) => setField('trustWaAdmins', v)}
                    label="Trust WhatsApp group admins"
                    description="Allow native WhatsApp group admins to act as moderators and be skipped by skip-admin rules."
                  />
                </div>
              )}
            </section>
          )}
        </form>
      )}
    </Modal>
  );
}
