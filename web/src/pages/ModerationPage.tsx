import { useCallback, useEffect, useState } from 'react';
import {
  ShieldAlert,
  ShieldCheck,
  Plus,
  Edit3,
  Trash2,
  RefreshCw,
  ScrollText,
  Clock,
  Globe,
  MessageSquare,
  Sparkles,
  Image as ImageIcon,
} from 'lucide-react';
import { api, getErrorMessage } from '../lib/api';
import { useChats } from '../lib/useChats';
import type {
  ModerationLogRecord,
  ModerationRuleRecord,
  PendingDeletionRecord,
} from '../types';
import { RuleModeBadge } from '../components/Badges';
import { Toggle } from '../components/Toggle';
import { ConfirmDialog } from '../components/Modal';
import { EmptyState } from '../components/EmptyState';
import { useToast } from '../components/Toast';
import { ModerationRuleModal, getRuleChatJids } from './moderation/ModerationRuleModal';
import { PendingDeletionsTab } from './moderation/PendingDeletionsTab';
import { ModerationLogsTab } from './moderation/ModerationLogsTab';

type ModTab = 'rules' | 'pending' | 'logs';

interface ModerationPageProps {
  defaultTimezone: string;
  onPendingCountChange: (count: number) => void;
}

export function ModerationPage({
  defaultTimezone,
  onPendingCountChange,
}: ModerationPageProps) {
  const toast = useToast();
  const { chats, chatName: lookupChatName } = useChats();
  const [tab, setTab] = useState<ModTab>('rules');
  const [rules, setRules] = useState<ModerationRuleRecord[]>([]);
  const [pending, setPending] = useState<PendingDeletionRecord[]>([]);
  const [logs, setLogs] = useState<ModerationLogRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [resolvingId, setResolvingId] = useState<number | null>(null);

  const [ruleModalOpen, setRuleModalOpen] = useState(false);
  const [editingRule, setEditingRule] = useState<ModerationRuleRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ModerationRuleRecord | null>(null);
  const [deletingRule, setDeletingRule] = useState(false);

  useEffect(() => {
    const t = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [rulesRes, pendingRes, logsRes] = await Promise.all([
        api.getModerationRules(),
        api.getPendingDeletions('pending'),
        api.getModerationLogs({ limit: 150 }),
      ]);
      setRules(rulesRes.rules);
      setPending(pendingRes.pending);
      onPendingCountChange(pendingRes.pending.length);
      setLogs(logsRes.logs);
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to load moderation data'));
    } finally {
      setLoading(false);
    }
  }, [onPendingCountChange, toast]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleToggleRule = async (rule: ModerationRuleRecord, enabled: boolean) => {
    setRules((list) => list.map((r) => (r.id === rule.id ? { ...r, enabled } : r)));
    try {
      const res = await api.updateModerationRule(rule.id, { enabled });
      setRules((list) => list.map((r) => (r.id === rule.id ? res.rule : r)));
    } catch (err) {
      setRules((list) =>
        list.map((r) => (r.id === rule.id ? { ...r, enabled: rule.enabled } : r))
      );
      toast.error(getErrorMessage(err, 'Failed to toggle rule'));
    }
  };

  const handleDeleteRule = async () => {
    if (!deleteTarget) return;
    setDeletingRule(true);
    try {
      await api.deleteModerationRule(deleteTarget.id);
      setRules((list) => list.filter((r) => r.id !== deleteTarget.id));
      setDeleteTarget(null);
      toast.success('Rule deleted.');
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to delete rule'));
    } finally {
      setDeletingRule(false);
    }
  };

  const handleResolve = async (
    item: PendingDeletionRecord,
    decision: 'approve' | 'reject'
  ) => {
    setResolvingId(item.id);
    try {
      await api.resolvePendingDeletion(item.id, decision);
      const next = pending.filter((p) => p.id !== item.id);
      setPending(next);
      onPendingCountChange(next.length);
      toast.success(
        decision === 'approve'
          ? 'Message approved for deletion.'
          : 'Message kept (deletion rejected).'
      );
      const logsRes = await api.getModerationLogs({ limit: 150 });
      setLogs(logsRes.logs);
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to resolve item'));
    } finally {
      setResolvingId(null);
    }
  };

  const chatName = useCallback(
    (jid: string | null) => (jid ? lookupChatName(jid) : 'Global'),
    [lookupChatName]
  );

  return (
    <div className="space-y-5">
      {/* Tabs & Actions */}
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs sm:flex-row sm:items-center sm:justify-between">
        <div className="inline-flex flex-wrap rounded-xl border border-slate-200 bg-slate-50 p-1 text-xs font-medium">
          <button
            type="button"
            onClick={() => setTab('rules')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 transition ${
              tab === 'rules'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <ShieldAlert className="h-3.5 w-3.5" />
            Rules
            <span className="rounded-full bg-slate-200/80 px-1.5 py-0.5 text-[10px] text-slate-700">
              {rules.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setTab('pending')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 transition ${
              tab === 'pending'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Clock className="h-3.5 w-3.5" />
            Pending Confirmations
            {pending.length > 0 && (
              <span className="inline-flex min-w-5 items-center justify-center rounded-full bg-amber-500 px-1.5 py-0.5 text-[10px] font-bold text-slate-950">
                {pending.length}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setTab('logs')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 transition ${
              tab === 'logs'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <ScrollText className="h-3.5 w-3.5" />
            Audit Log
          </button>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadAll()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          {tab === 'rules' && (
            <button
              type="button"
              onClick={() => {
                setEditingRule(null);
                setRuleModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white shadow-xs hover:bg-emerald-700"
            >
              <Plus className="h-4 w-4" />
              New Rule
            </button>
          )}
        </div>
      </div>

      {/* Rules Tab */}
      {tab === 'rules' && (
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs">
          {rules.length === 0 ? (
            <EmptyState
              icon={ShieldCheck}
              title="No moderation rules"
              description="Create keyword or regex rules to log, delete, or flag messages for admin approval."
              className="border-0 shadow-none"
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-100 text-left text-sm">
                <thead className="bg-slate-50/80 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="px-5 py-3">Enabled</th>
                    <th className="px-4 py-3">Pattern</th>
                    <th className="px-4 py-3">Scope</th>
                    <th className="px-4 py-3">Mode</th>
                    <th className="hidden px-4 py-3 md:table-cell">Options</th>
                    <th className="px-5 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rules.map((rule) => {
                    const ruleChatJids = getRuleChatJids(rule);
                    const isGlobal = rule.isGlobal;
                    const isUnassigned = !isGlobal && ruleChatJids.length === 0;
                    const scopeLabel = isGlobal
                      ? 'Global'
                      : isUnassigned
                        ? 'No chats'
                        : ruleChatJids.length === 1
                          ? chatName(ruleChatJids[0]!)
                          : `${ruleChatJids.length} chats`;
                    const scopeTitle = isGlobal
                      ? 'Global (all groups with global rules enabled)'
                      : isUnassigned
                        ? 'Not assigned to any chat yet'
                        : ruleChatJids.map((jid) => chatName(jid)).join(', ');

                    return (
                      <tr
                        key={rule.id}
                        className={`transition hover:bg-slate-50/60 ${
                          !rule.enabled ? 'opacity-60' : ''
                        }`}
                      >
                        <td className="px-5 py-3.5">
                          <Toggle
                            size="sm"
                            checked={rule.enabled}
                            onChange={(val) => void handleToggleRule(rule, val)}
                          />
                        </td>
                        <td className="px-4 py-3.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <code className="break-all rounded bg-slate-100 px-2 py-0.5 font-mono text-xs text-slate-900">
                              {rule.pattern}
                            </code>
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
                          </div>
                          {rule.evalPrompt && (
                            <div className="mt-1 line-clamp-2 max-w-md text-[11px] text-slate-500">
                              Eval: &ldquo;{rule.evalPrompt}&rdquo;
                            </div>
                          )}
                          {rule.notifyText && (
                            <div className="mt-0.5 text-[11px] text-slate-500">
                              Warning: &ldquo;{rule.notifyText}&rdquo;
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3.5">
                          <span
                            title={scopeTitle}
                            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium ring-1 ring-inset ${
                              isGlobal
                                ? 'bg-emerald-50 text-emerald-700 ring-emerald-200'
                                : isUnassigned
                                  ? 'bg-amber-50 text-amber-700 ring-amber-200'
                                  : 'bg-indigo-50 text-indigo-700 ring-indigo-200'
                            }`}
                          >
                            {isGlobal ? (
                              <Globe className="h-3 w-3" />
                            ) : (
                              <MessageSquare className="h-3 w-3" />
                            )}
                            {scopeLabel}
                          </span>
                        </td>
                        <td className="px-4 py-3.5">
                          <RuleModeBadge mode={rule.mode} />
                        </td>
                        <td className="hidden px-4 py-3.5 md:table-cell">
                          <span className="text-xs text-slate-500">
                            {rule.skipAdmins ? 'Skips admins' : 'Applies to everyone'}
                          </span>
                        </td>
                        <td className="px-5 py-3.5 text-right">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingRule(rule);
                                setRuleModalOpen(true);
                              }}
                              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                              title="Edit rule"
                            >
                              <Edit3 className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(rule)}
                              className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                              title="Delete rule"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {tab === 'pending' && (
        <PendingDeletionsTab
          pending={pending}
          nowMs={nowMs}
          defaultTimezone={defaultTimezone}
          resolvingId={resolvingId}
          chatName={chatName}
          onResolve={(item, decision) => void handleResolve(item, decision)}
        />
      )}

      {tab === 'logs' && (
        <ModerationLogsTab
          logs={logs}
          defaultTimezone={defaultTimezone}
          chatName={chatName}
        />
      )}

      <ModerationRuleModal
        open={ruleModalOpen}
        editingRule={editingRule}
        chats={chats}
        onClose={() => setRuleModalOpen(false)}
        onSaved={(rule, isEdit) => {
          setRules((list) =>
            isEdit ? list.map((r) => (r.id === rule.id ? rule : r)) : [rule, ...list]
          );
        }}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDeleteRule}
        title="Delete Moderation Rule?"
        description={`Delete rule matching "${deleteTarget?.pattern}"? This takes effect immediately.`}
        confirmLabel="Delete"
        loading={deletingRule}
      />
    </div>
  );
}
