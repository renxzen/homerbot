import React, { useState } from 'react';
import { api, getErrorMessage } from '../../lib/api';
import type { ChatRecord, ChatType, RespondMode } from '../../types';
import { Modal } from '../../components/Modal';
import { ModalFormFooter } from '../../components/ModalFormFooter';
import { Toggle } from '../../components/Toggle';
import { useToast } from '../../components/Toast';

interface AddChatModalProps {
  open: boolean;
  onClose: () => void;
  onAdded: (chat: ChatRecord) => void;
}

export function AddChatModal({ open, onClose, onAdded }: AddChatModalProps) {
  const toast = useToast();
  const [jid, setJid] = useState('');
  const [name, setName] = useState('');
  const [chatType, setChatType] = useState<ChatType>('group');
  const [respondMode, setRespondMode] = useState<RespondMode>('mention_only');
  const [moderateEnabled, setModerateEnabled] = useState(false);
  const [adding, setAdding] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!jid.trim()) {
      toast.error('Please enter a valid WhatsApp JID.');
      return;
    }
    setAdding(true);
    try {
      const res = await api.createChat({
        jid: jid.trim(),
        name: name.trim() || undefined,
        chatType,
        respondMode,
        moderateEnabled,
      });
      onAdded(res.chat);
      setJid('');
      setName('');
      onClose();
      toast.success('Chat added.');
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to add chat'));
    } finally {
      setAdding(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Add Chat JID"
      subtitle="Manually register a WhatsApp group or DM before messages arrive"
      footer={
        <ModalFormFooter
          formId="add-chat-form"
          onCancel={onClose}
          saving={adding}
          submitLabel="Add Chat"
          savingLabel="Adding..."
        />
      }
    >
      <form id="add-chat-form" onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-700">
            WhatsApp JID <span className="text-rose-500">*</span>
          </label>
          <input
            type="text"
            required
            value={jid}
            onChange={(e) => setJid(e.target.value)}
            placeholder="120363012345678901@g.us or 51999888777@s.whatsapp.net"
            className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
          />
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Display Name</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Family Group"
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Type</label>
            <select
              value={chatType}
              onChange={(e) => setChatType(e.target.value as ChatType)}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
            >
              <option value="group">Group</option>
              <option value="dm">Direct Message</option>
            </select>
          </div>
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-700">
            Initial Respond Mode
          </label>
          <select
            value={respondMode}
            onChange={(e) => setRespondMode(e.target.value as RespondMode)}
            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
          >
            <option value="disabled">Disabled</option>
            <option value="commands_only">Commands Only</option>
            <option value="mention_only">Mention Only</option>
            <option value="always">Always</option>
          </select>
        </div>
        <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5">
          <Toggle
            checked={moderateEnabled}
            onChange={setModerateEnabled}
            label="Apply global moderation rules"
            description="Evaluate global moderation rules in this group (chat-specific rules activate automatically when assigned)"
          />
        </div>
      </form>
    </Modal>
  );
}
