import React, { useEffect, useState } from 'react';
import { Copy } from 'lucide-react';
import { api, getErrorMessage } from '../../lib/api';
import { shortJid } from '../../lib/format';
import type { ChatRecord, GroupInviteInfo, RespondMode } from '../../types';
import { Modal } from '../../components/Modal';
import { Toggle } from '../../components/Toggle';
import { useToast } from '../../components/Toast';

interface InviteLinkModalProps {
  open: boolean;
  onClose: () => void;
  onJoined: (chat: ChatRecord) => void;
}

export function InviteLinkModal({ open, onClose, onJoined }: InviteLinkModalProps) {
  const toast = useToast();
  const [inviteLink, setInviteLink] = useState('');
  const [inviteInfo, setInviteInfo] = useState<GroupInviteInfo | null>(null);
  const [respondMode, setRespondMode] = useState<RespondMode>('mention_only');
  const [moderateEnabled, setModerateEnabled] = useState(false);
  const [lookingUp, setLookingUp] = useState(false);
  const [joining, setJoining] = useState(false);

  useEffect(() => {
    if (open) setInviteInfo(null);
  }, [open]);

  const handleLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteLink.trim()) {
      toast.error('Paste a WhatsApp group invite link or code.');
      return;
    }
    setLookingUp(true);
    setInviteInfo(null);
    try {
      const res = await api.lookupInvite(inviteLink.trim());
      setInviteInfo(res.invite);
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to look up invite link'));
    } finally {
      setLookingUp(false);
    }
  };

  const handleJoin = async () => {
    if (!inviteLink.trim()) return;
    setJoining(true);
    try {
      const res = await api.joinInvite({
        inviteLink: inviteLink.trim(),
        respondMode,
        moderateEnabled,
      });
      onJoined(res.chat);
      setInviteLink('');
      setInviteInfo(null);
      onClose();
      toast.success(`Joined and added "${res.chat.name || shortJid(res.jid)}".`);
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to join group'));
    } finally {
      setJoining(false);
    }
  };

  const handleCopyJid = async (jid: string) => {
    try {
      await navigator.clipboard.writeText(jid);
      toast.success('Group JID copied to clipboard.');
    } catch {
      toast.error('Could not copy to clipboard.');
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Look up / Join Group via Invite Link"
      subtitle="Paste a chat.whatsapp.com invite link or raw code to preview its JID and join"
      size="md"
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            Close
          </button>
          {inviteInfo && (
            <button
              type="button"
              onClick={() => void handleJoin()}
              disabled={joining}
              className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              {joining
                ? 'Joining...'
                : inviteInfo.alreadyAdded
                  ? 'Join / Sync Group'
                  : 'Join & Add Group'}
            </button>
          )}
        </>
      }
    >
      <div className="space-y-4">
        <form onSubmit={handleLookup} className="flex gap-2">
          <input
            type="text"
            value={inviteLink}
            onChange={(e) => setInviteLink(e.target.value)}
            placeholder="https://chat.whatsapp.com/..."
            className="min-w-0 flex-1 rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
          />
          <button
            type="submit"
            disabled={lookingUp || !inviteLink.trim()}
            className="shrink-0 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
          >
            {lookingUp ? 'Looking up...' : 'Look up'}
          </button>
        </form>

        {inviteInfo && (
          <div className="space-y-4 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="text-sm font-semibold text-slate-900">{inviteInfo.subject}</div>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                  {inviteInfo.size !== null && <span>{inviteInfo.size} members</span>}
                  {inviteInfo.alreadyAdded && (
                    <span className="rounded-full bg-emerald-100 px-2 py-0.5 font-medium text-emerald-700">
                      Already in Chats
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div>
              <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Group JID
              </div>
              <div className="flex items-center gap-2">
                <code className="min-w-0 flex-1 truncate rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-800">
                  {inviteInfo.jid}
                </code>
                <button
                  type="button"
                  onClick={() => void handleCopyJid(inviteInfo.jid)}
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Copy className="h-3.5 w-3.5" />
                  Copy
                </button>
              </div>
            </div>

            {inviteInfo.description && (
              <div>
                <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  Description
                </div>
                <p className="max-h-24 overflow-y-auto whitespace-pre-wrap text-xs text-slate-600">
                  {inviteInfo.description}
                </p>
              </div>
            )}

            <div className="space-y-3 border-t border-slate-200 pt-3">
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
              <Toggle
                checked={moderateEnabled}
                onChange={setModerateEnabled}
                label="Apply global moderation rules"
                description="Evaluate global moderation rules in this group (chat-specific rules activate automatically when assigned)"
              />
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
