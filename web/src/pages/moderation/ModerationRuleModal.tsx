import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Globe,
  Loader2,
  MessageSquare,
  Play,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import { api, getErrorMessage } from '../../lib/api';
import { shortJid } from '../../lib/format';
import type {
  ChatRecord,
  ModerationRuleRecord,
  RuleMatchType,
  RuleMode,
  System1EvalTestResponse,
} from '../../types';
import { Modal } from '../../components/Modal';
import { ModalFormFooter } from '../../components/ModalFormFooter';
import { Toggle } from '../../components/Toggle';
import { useToast } from '../../components/Toast';

export function getRuleChatJids(rule: ModerationRuleRecord): string[] {
  return rule.chatJids?.length ? rule.chatJids : rule.chatJid ? [rule.chatJid] : [];
}

interface RuleDraft {
  scopeMode: 'global' | 'chats';
  chatJids: string[];
  pattern: string;
  matchType: RuleMatchType;
  evalEnabled: boolean;
  evalPrompt: string;
  inspectImages: boolean;
  mode: RuleMode;
  notifyText: string;
  skipAdmins: boolean;
  enabled: boolean;
}

function createInitialDraft(rule: ModerationRuleRecord | null): RuleDraft {
  if (!rule) {
    return {
      scopeMode: 'global',
      chatJids: [],
      pattern: '',
      matchType: 'contains',
      evalEnabled: false,
      evalPrompt: '',
      inspectImages: false,
      mode: 'inherit',
      notifyText: '',
      skipAdmins: true,
      enabled: true,
    };
  }
  const jids = getRuleChatJids(rule);
  return {
    scopeMode: rule.isGlobal ? 'global' : 'chats',
    chatJids: jids,
    pattern: rule.pattern,
    matchType: rule.matchType ?? (rule.isRegex ? 'regex' : 'contains'),
    evalEnabled: Boolean(rule.evalEnabled) || rule.matchType === 'system1',
    evalPrompt: rule.evalPrompt ?? '',
    inspectImages: Boolean(rule.inspectImages),
    mode: rule.mode,
    notifyText: rule.notifyText ?? '',
    skipAdmins: rule.skipAdmins,
    enabled: rule.enabled,
  };
}

interface ModerationRuleModalProps {
  open: boolean;
  editingRule: ModerationRuleRecord | null;
  chats: ChatRecord[];
  onClose: () => void;
  onSaved: (rule: ModerationRuleRecord, isEdit: boolean) => void;
}

export function ModerationRuleModal({
  open,
  editingRule,
  chats,
  onClose,
  onSaved,
}: ModerationRuleModalProps) {
  const toast = useToast();
  const [draft, setDraft] = useState<RuleDraft>(() => createInitialDraft(null));
  const [saving, setSaving] = useState(false);
  const [testMessage, setTestMessage] = useState('');
  const [testingEval, setTestingEval] = useState(false);
  const [evalTestResult, setEvalTestResult] = useState<System1EvalTestResponse | null>(null);

  useEffect(() => {
    if (open) {
      setDraft(createInitialDraft(editingRule));
      setTestMessage('');
      setEvalTestResult(null);
    }
  }, [open, editingRule]);

  const setField = <K extends keyof RuleDraft>(key: K, value: RuleDraft[K]) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
  };

  const toggleChatJid = (jid: string) => {
    setDraft((prev) => ({
      ...prev,
      chatJids: prev.chatJids.includes(jid)
        ? prev.chatJids.filter((item) => item !== jid)
        : [...prev.chatJids, jid],
    }));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingRule && draft.scopeMode === 'chats' && draft.chatJids.length === 0) {
      toast.error('Select at least one chat, or switch scope to Global.');
      return;
    }
    if (!draft.pattern.trim()) {
      toast.error(
        draft.matchType === 'system1' ? 'Rule name / label is required.' : 'Pattern is required.'
      );
      return;
    }
    if (draft.matchType === 'regex') {
      try {
        new RegExp(draft.pattern.trim(), 'i');
      } catch (err) {
        toast.error(`Invalid regex: ${getErrorMessage(err, 'syntax error')}`);
        return;
      }
    }
    const evalRequired = draft.matchType === 'system1' || draft.evalEnabled;
    const promptRequired = evalRequired || draft.inspectImages;
    if (promptRequired && !draft.evalPrompt.trim()) {
      toast.error('Please enter the written rule description.');
      return;
    }

    setSaving(true);
    const scopedChatJids = draft.scopeMode === 'global' ? [] : draft.chatJids;
    const payload = {
      isGlobal: draft.scopeMode === 'global',
      chatJid: scopedChatJids.length === 1 ? scopedChatJids[0]! : null,
      chatJids: scopedChatJids,
      pattern: draft.pattern.trim(),
      isRegex: draft.matchType === 'regex',
      matchType: draft.matchType,
      evalEnabled: evalRequired,
      evalPrompt: promptRequired ? draft.evalPrompt.trim() : null,
      inspectImages: draft.inspectImages,
      mode: draft.mode,
      notifyText: draft.notifyText.trim() === '' ? null : draft.notifyText.trim(),
      skipAdmins: draft.skipAdmins,
      enabled: draft.enabled,
    };

    try {
      if (editingRule) {
        const res = await api.updateModerationRule(editingRule.id, payload);
        onSaved(res.rule, true);
        toast.success('Rule updated.');
      } else {
        const res = await api.createModerationRule(payload);
        onSaved(res.rule, false);
        toast.success('Rule created.');
      }
      onClose();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to save rule'));
    } finally {
      setSaving(false);
    }
  };

  const handleTestEval = async () => {
    if (!draft.evalPrompt.trim() || !testMessage.trim()) {
      toast.error('Enter both a rule description and a sample message to test.');
      return;
    }
    setTestingEval(true);
    setEvalTestResult(null);
    try {
      const res = await api.testModerationEval({
        message: testMessage.trim(),
        rulePrompt: draft.evalPrompt.trim(),
        ruleLabel: draft.pattern.trim() || undefined,
      });
      setEvalTestResult(res);
    } catch (err) {
      const msg = getErrorMessage(err, 'System 1 test failed');
      setEvalTestResult({ violates: false, reason: null, model: '', latencyMs: 0, error: msg });
      toast.error(msg);
    } finally {
      setTestingEval(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editingRule ? 'Edit Moderation Rule' : 'New Moderation Rule'}
      footer={
        <ModalFormFooter
          formId="rule-form"
          onCancel={onClose}
          saving={saving}
          submitLabel={editingRule ? 'Update Rule' : 'Create Rule'}
        />
      }
    >
      <form id="rule-form" onSubmit={handleSave} className="space-y-4">
        <div className="space-y-2">
          <label className="block text-xs font-medium text-slate-700">Scope</label>
          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-1">
            <button
              type="button"
              onClick={() => setField('scopeMode', 'global')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
                draft.scopeMode === 'global'
                  ? 'bg-white text-emerald-700 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Globe className="h-3.5 w-3.5" />
              Global (groups with global rules enabled)
            </button>
            <button
              type="button"
              onClick={() => setField('scopeMode', 'chats')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
                draft.scopeMode === 'chats'
                  ? 'bg-white text-indigo-700 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <MessageSquare className="h-3.5 w-3.5" />
              Selected chats{draft.chatJids.length > 0 ? ` (${draft.chatJids.length})` : ''}
            </button>
          </div>

          {draft.scopeMode === 'chats' && (
            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-2">
              {chats.length === 0 && draft.chatJids.length === 0 ? (
                <p className="px-2 py-3 text-center text-xs text-slate-500">
                  No discovered chats yet.
                </p>
              ) : (
                <div className="max-h-40 space-y-1 overflow-y-auto">
                  {[
                    ...chats.map((c) => ({
                      jid: c.jid,
                      label: c.name || shortJid(c.jid),
                      sub: c.chatType === 'group' ? 'Group' : 'DM',
                    })),
                    ...draft.chatJids
                      .filter((jid) => !chats.some((c) => c.jid === jid))
                      .map((jid) => ({ jid, label: shortJid(jid), sub: 'Saved JID' })),
                  ].map((opt) => {
                    const checked = draft.chatJids.includes(opt.jid);
                    return (
                      <label
                        key={opt.jid}
                        className={`flex cursor-pointer items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-xs transition ${
                          checked
                            ? 'bg-indigo-50 text-indigo-800'
                            : 'text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleChatJid(opt.jid)}
                            className="h-3.5 w-3.5 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                          />
                          <span className="truncate font-medium">{opt.label}</span>
                        </span>
                        <span className="shrink-0 text-[10px] uppercase text-slate-500">
                          {opt.sub}
                        </span>
                      </label>
                    );
                  })}
                </div>
              )}
              <p className="mt-2 px-1 text-[11px] text-slate-500">
                Adding a group chat here automatically enables this rule for that group — no
                separate chat toggle needed.
                {draft.chatJids.length === 0 && (
                  <span className="mt-0.5 block font-medium text-amber-700">
                    No chats selected yet — this rule will stay inactive until assigned to a chat.
                  </span>
                )}
              </p>
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Action Mode</label>
            <select
              value={draft.mode}
              onChange={(e) => setField('mode', e.target.value as RuleMode)}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
            >
              <option value="inherit">Inherit (chat or global default)</option>
              <option value="log">Log only (do not delete)</option>
              <option value="silent">Silent delete</option>
              <option value="notify">Notify & delete</option>
              <option value="confirm">Ask admin confirmation</option>
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Match Type</label>
            <select
              value={draft.matchType}
              onChange={(e) => {
                const next = e.target.value as RuleMatchType;
                setDraft((prev) => ({
                  ...prev,
                  matchType: next,
                  evalEnabled: next === 'system1' ? true : prev.evalEnabled,
                }));
              }}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
            >
              <option value="contains">Contains (substring)</option>
              <option value="regex">Regular expression (RegEx)</option>
              <option value="system1">System 1 (LLM rule only)</option>
            </select>
          </div>
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium text-slate-700">
            {draft.matchType === 'system1' ? 'Rule Name / Label' : 'Pattern'}{' '}
            <span className="text-rose-500">*</span>
          </label>
          <input
            type="text"
            required
            value={draft.pattern}
            onChange={(e) => setField('pattern', e.target.value)}
            placeholder={
              draft.matchType === 'regex'
                ? 'https?://spam\\.example\\.com'
                : draft.matchType === 'system1'
                  ? 'No crypto scams'
                  : 'forbidden phrase'
            }
            className={`w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 ${
              draft.matchType === 'system1' ? '' : 'font-mono'
            }`}
          />
        </div>

        <div className="space-y-3 rounded-xl border border-sky-200 bg-sky-50/40 p-4">
          <Toggle
            checked={draft.matchType === 'system1' ? true : draft.evalEnabled}
            disabled={draft.matchType === 'system1'}
            onChange={(v) => setField('evalEnabled', v)}
            label="Evaluate with System 1 LLM"
            description={
              draft.matchType === 'system1'
                ? 'Every message in moderated chats is evaluated against the written rule below.'
                : 'Optional second step: when the pattern matches, ask System 1 true/false before moderating.'
            }
          />

          <div className="border-t border-sky-200/70 pt-3">
            <Toggle
              checked={draft.inspectImages}
              onChange={(v) => setField('inspectImages', v)}
              label="Inspect photos (Vision LLM)"
              description="Evaluates photos with your Vision model when text is absent or does not violate the rule (uses the rule description below)."
            />
          </div>

          {(draft.matchType === 'system1' || draft.evalEnabled || draft.inspectImages) && (
            <div className="space-y-3 border-t border-sky-200/70 pt-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  Written Rule Description <span className="text-rose-500">*</span>
                </label>
                <textarea
                  rows={3}
                  required
                  value={draft.evalPrompt}
                  onChange={(e) => setField('evalPrompt', e.target.value)}
                  placeholder="True if the message or photo is promoting a scam, spam, or unsolicited link. False if the user is warning others, asking a question, or joking."
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                />
              </div>

              <div className="space-y-2 rounded-lg border border-slate-200 bg-white p-3">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  Test System 1 Rule
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={testMessage}
                    onChange={(e) => setTestMessage(e.target.value)}
                    placeholder="Paste a sample message to classify..."
                    className="min-w-0 flex-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                  />
                  <button
                    type="button"
                    disabled={testingEval || !draft.evalPrompt.trim() || !testMessage.trim()}
                    onClick={() => void handleTestEval()}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                  >
                    {testingEval ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Play className="h-3.5 w-3.5" />
                    )}
                    Test
                  </button>
                </div>

                {evalTestResult && (
                  <div
                    className={`rounded-lg border px-3 py-2 text-xs ${
                      evalTestResult.error
                        ? 'border-amber-200 bg-amber-50 text-amber-900'
                        : evalTestResult.violates
                          ? 'border-rose-200 bg-rose-50 text-rose-900'
                          : 'border-emerald-200 bg-emerald-50 text-emerald-900'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 font-semibold">
                      <span className="inline-flex items-center gap-1">
                        {evalTestResult.error ? (
                          <XCircle className="h-3.5 w-3.5" />
                        ) : evalTestResult.violates ? (
                          <ShieldAlert className="h-3.5 w-3.5" />
                        ) : (
                          <CheckCircle2 className="h-3.5 w-3.5" />
                        )}
                        {evalTestResult.error
                          ? 'Eval Error (fail-open)'
                          : evalTestResult.violates
                            ? 'TRUE — Would Moderate'
                            : 'FALSE — Allowed'}
                      </span>
                      {evalTestResult.latencyMs > 0 && (
                        <span className="font-mono text-[10px] opacity-80">
                          {evalTestResult.model} · {evalTestResult.latencyMs}ms
                          {evalTestResult.api === 'decisions' ? ' · Decisions API' : ''}
                          {typeof evalTestResult.cost === 'number' && evalTestResult.cost > 0
                            ? ` · $${evalTestResult.cost.toFixed(6)}`
                            : ''}
                        </span>
                      )}
                    </div>
                    {(evalTestResult.reason || evalTestResult.error) && (
                      <p className="mt-1 opacity-90">
                        {evalTestResult.error ?? evalTestResult.reason}
                      </p>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium text-slate-700">
            Custom Warning Text{' '}
            <span className="font-normal text-slate-400">(optional, used in notify mode)</span>
          </label>
          <input
            type="text"
            value={draft.notifyText}
            onChange={(e) => setField('notifyText', e.target.value)}
            placeholder="Leave blank to use chat/global warning text"
            className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
          />
        </div>

        <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/60 p-4">
          <Toggle
            checked={draft.skipAdmins}
            onChange={(v) => setField('skipAdmins', v)}
            label="Skip admins"
            description="Do not trigger this rule for global, per-group, or trusted WA group admins"
          />
          <Toggle
            checked={draft.enabled}
            onChange={(v) => setField('enabled', v)}
            label="Rule enabled"
          />
        </div>
      </form>
    </Modal>
  );
}
