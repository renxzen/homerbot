import React, { useEffect, useState } from 'react';
import { api, getErrorMessage } from '../../lib/api';
import { shortJid } from '../../lib/format';
import type { ChatRecord, DeleteMode, RespondMode } from '../../types';
import { Modal } from '../../components/Modal';
import { ModalFormFooter } from '../../components/ModalFormFooter';
import { PhoneChipInput } from '../../components/PhoneChipInput';
import { Toggle } from '../../components/Toggle';
import { useToast } from '../../components/Toast';

interface ConfigureChatModalProps {
  chat: ChatRecord | null;
  onClose: () => void;
  onSaved: (updated: ChatRecord) => void;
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
  memoryWriterNumbers: string[];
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
    memoryWriterNumbers: chat.memoryWriterNumbers ?? [],
    trustWaAdmins: chat.trustWaGroupAdmins,
    promptOverride: chat.systemPromptOverride ?? '',
    useGlobalMemories: chat.useGlobalMemories,
  };
}

export function ConfigureChatModal({ chat, onClose, onSaved }: ConfigureChatModalProps) {
  const toast = useToast();
  const [draft, setDraft] = useState<ChatConfigDraft | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setDraft(chat ? toDraft(chat) : null);
  }, [chat]);

  const setField = <K extends keyof ChatConfigDraft>(key: K, value: ChatConfigDraft[K]) => {
    setDraft((prev) => (prev ? { ...prev, [key]: value } : prev));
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
        memoryWriterNumbers: draft.memoryWriterNumbers,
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
      {draft && (
        <form id="configure-chat-form" onSubmit={handleSave} className="space-y-5">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Display Name</label>
              <input
                type="text"
                value={draft.name}
                onChange={(e) => setField('name', e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Respond Mode</label>
              <select
                value={draft.respondMode}
                onChange={(e) => setField('respondMode', e.target.value as RespondMode)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
              >
                <option value="disabled">Disabled</option>
                <option value="commands_only">Commands Only</option>
                <option value="mention_only">Mention Only</option>
                <option value="always">Always</option>
              </select>
            </div>
          </div>

          <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/50 p-4">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-600">
              Permissions & Admins
            </h3>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Per-group Admin Numbers
              </label>
              <PhoneChipInput
                values={draft.adminNumbers}
                onChange={(v) => setField('adminNumbers', v)}
                placeholder="e.g. 51999888777 (Enter or comma)"
                helpText="Phone numbers with country code (digits only). These users can manage rules & confirm deletions in this chat."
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
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Per-group Memory Writers{' '}
                <span className="font-normal text-slate-400">(optional)</span>
              </label>
              <PhoneChipInput
                values={draft.memoryWriterNumbers}
                onChange={(v) => setField('memoryWriterNumbers', v)}
                placeholder="e.g. 51999888777 (Enter or comma)"
                helpText="Numbers allowed to add chat-scoped memories in this group (admins & global memory writers can always add)."
              />
            </div>
            <Toggle
              checked={draft.trustWaAdmins}
              onChange={(v) => setField('trustWaAdmins', v)}
              label="Trust WhatsApp group admins"
              description="Allow native WhatsApp group admins to act as moderators and be skipped by skip-admin rules."
            />
          </div>

          <div className="space-y-4 rounded-xl border border-slate-200 bg-slate-50/50 p-4">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-600">
                Moderation Overrides
              </h3>
              <Toggle
                size="sm"
                checked={draft.moderateEnabled}
                onChange={(v) => setField('moderateEnabled', v)}
              />
            </div>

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
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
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
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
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
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
              />
            </div>
          </div>

          <div className="space-y-4 rounded-xl border border-slate-200 bg-slate-50/50 p-4">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-600">
              AI Prompt & Memory
            </h3>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                System Prompt Override
              </label>
              <textarea
                rows={3}
                value={draft.promptOverride}
                onChange={(e) => setField('promptOverride', e.target.value)}
                placeholder="Optional custom persona or instructions just for this chat..."
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
              />
            </div>
            <Toggle
              checked={draft.useGlobalMemories}
              onChange={(v) => setField('useGlobalMemories', v)}
              label="Use global memories"
              description="Include global-scoped memories when replying in this chat"
            />
          </div>
        </form>
      )}
    </Modal>
  );
}
