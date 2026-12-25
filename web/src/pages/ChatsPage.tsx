import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Search,
  Plus,
  Settings2,
  ShieldCheck,
  Trash2,
  RefreshCw,
  MessageSquare,
  Users,
  User,
  Link2,
} from 'lucide-react';
import { api, getErrorMessage, type ChatUpdateInput } from '../lib/api';
import { formatRelativeTime, shortJid } from '../lib/format';
import type { ChatRecord, ChatType, ModerationRuleRecord, RespondMode } from '../types';
import { ChatTypeBadge } from '../components/Badges';
import { ConfirmDialog } from '../components/Modal';
import { EmptyState } from '../components/EmptyState';
import { useToast } from '../components/Toast';
import { AddChatModal } from './chats/AddChatModal';
import { InviteLinkModal } from './chats/InviteLinkModal';
import { ConfigureChatModal, type ConfigureChatTab } from './chats/ConfigureChatModal';
import { getRuleChatJids } from './moderation/ModerationRuleModal';

export function ChatsPage() {
  const toast = useToast();
  const [chats, setChats] = useState<ChatRecord[]>([]);
  const [rules, setRules] = useState<ModerationRuleRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | ChatType>('all');
  const [enabledOnly, setEnabledOnly] = useState(false);

  const [addOpen, setAddOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [editingChat, setEditingChat] = useState<ChatRecord | null>(null);
  const [editingInitialTab, setEditingInitialTab] = useState<ConfigureChatTab>('general');
  const [deleteTarget, setDeleteTarget] = useState<ChatRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  const loadRules = useCallback(async () => {
    try {
      const res = await api.getModerationRules();
      setRules(res.rules);
    } catch {
      // Non-fatal: chat list still renders
    }
  }, []);

  const loadChats = useCallback(async () => {
    setLoading(true);
    try {
      const [chatsRes, rulesRes] = await Promise.all([
        api.getChats(),
        api.getModerationRules().catch(() => ({ rules: [] as ModerationRuleRecord[] })),
      ]);
      setChats(chatsRes.chats);
      setRules(rulesRes.rules);
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to load chats'));
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void loadChats();
  }, [loadChats]);

  const { assignedRuleCountByChat, enabledGlobalRulesCount } = useMemo(() => {
    const counts = new Map<string, number>();
    let globalEnabled = 0;
    for (const rule of rules) {
      if (!rule.enabled) continue;
      if (rule.isGlobal) {
        globalEnabled += 1;
        continue;
      }
      for (const jid of getRuleChatJids(rule)) {
        counts.set(jid, (counts.get(jid) ?? 0) + 1);
      }
    }
    return { assignedRuleCountByChat: counts, enabledGlobalRulesCount: globalEnabled };
  }, [rules]);

  const openConfigure = (chat: ChatRecord, initialTab: ConfigureChatTab = 'general') => {
    setEditingInitialTab(initialTab);
    setEditingChat(chat);
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return chats.filter((chat) => {
      if (typeFilter !== 'all' && chat.chatType !== typeFilter) return false;
      const assignedCount = assignedRuleCountByChat.get(chat.jid) ?? 0;
      if (
        enabledOnly &&
        chat.respondMode === 'disabled' &&
        !chat.moderateEnabled &&
        assignedCount === 0
      ) {
        return false;
      }
      if (q) {
        return chat.name.toLowerCase().includes(q) || chat.jid.toLowerCase().includes(q);
      }
      return true;
    });
  }, [chats, search, typeFilter, enabledOnly, assignedRuleCountByChat]);

  const patchChatOptimistic = async (
    chat: ChatRecord,
    patch: Partial<ChatUpdateInput>,
    successMsg: string,
    errorFallback: string
  ) => {
    setChats((list) => list.map((c) => (c.jid === chat.jid ? { ...c, ...patch } : c)));
    try {
      const res = await api.updateChat(chat.jid, patch);
      setChats((list) => list.map((c) => (c.jid === chat.jid ? res.chat : c)));
      toast.success(successMsg);
    } catch (err) {
      setChats((list) => list.map((c) => (c.jid === chat.jid ? chat : c)));
      toast.error(getErrorMessage(err, errorFallback));
    }
  };

  const upsertChat = (chat: ChatRecord) => {
    setChats((list) => [chat, ...list.filter((c) => c.jid !== chat.jid)]);
  };

  const handleDeleteChat = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.deleteChat(deleteTarget.jid);
      setChats((list) => list.filter((c) => c.jid !== deleteTarget.jid));
      setDeleteTarget(null);
      toast.success('Chat removed.');
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to delete chat'));
    } finally {
      setDeleting(false);
    }
  };

  const groupCount = chats.filter((c) => c.chatType === 'group').length;
  const dmCount = chats.filter((c) => c.chatType === 'dm').length;

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-1 flex-wrap items-center gap-2.5">
          <div className="relative min-w-[220px] flex-1 sm:max-w-xs">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name or JID..."
              className="w-full rounded-lg border border-slate-200 bg-slate-50 py-2 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
            />
          </div>

          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs font-medium">
            {(
              [
                { id: 'all', label: `All (${chats.length})` },
                { id: 'group', label: `Groups (${groupCount})` },
                { id: 'dm', label: `DMs (${dmCount})` },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setTypeFilter(opt.id)}
                className={`rounded-md px-2.5 py-1.5 transition ${
                  typeFilter === opt.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50">
            <input
              type="checkbox"
              checked={enabledOnly}
              onChange={(e) => setEnabledOnly(e.target.checked)}
              className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
            />
            Active only
          </label>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadChats()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => setInviteOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Link2 className="h-3.5 w-3.5" />
            Invite Link
          </button>
          <button
            type="button"
            onClick={() => setAddOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-emerald-700"
          >
            <Plus className="h-4 w-4" />
            Add Chat JID
          </button>
        </div>
      </div>

      {/* Chats Table */}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs">
        {loading && chats.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">Loading chats...</div>
        ) : filtered.length === 0 ? (
          <EmptyState
            icon={MessageSquare}
            title="No chats found"
            description="Chats appear automatically as messages arrive, or you can add a JID manually."
            className="border-0 shadow-none"
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-100 text-left text-sm">
              <thead className="bg-slate-50/80 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-5 py-3">Chat</th>
                  <th className="px-4 py-3">Respond Mode</th>
                  <th className="px-4 py-3 text-center">Moderate</th>
                  <th className="hidden px-4 py-3 md:table-cell">Mod Mode</th>
                  <th className="hidden px-4 py-3 lg:table-cell">Activity</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((chat) => (
                  <tr key={chat.jid} className="transition hover:bg-slate-50/60">
                    <td className="px-5 py-3.5">
                      <div className="flex items-start gap-3">
                        <div
                          className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                            chat.chatType === 'group'
                              ? 'bg-indigo-50 text-indigo-600'
                              : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {chat.chatType === 'group' ? (
                            <Users className="h-4 w-4" />
                          ) : (
                            <User className="h-4 w-4" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-medium text-slate-900">
                              {chat.name || shortJid(chat.jid)}
                            </span>
                            <ChatTypeBadge type={chat.chatType} />
                            {chat.botIsAdmin && (
                              <span className="inline-flex items-center gap-0.5 rounded-md bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 ring-1 ring-inset ring-emerald-200">
                                <ShieldCheck className="h-3 w-3" />
                                Bot Admin
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 truncate font-mono text-[11px] text-slate-400">
                            {chat.jid}
                          </div>
                          {chat.adminNumbers.length > 0 && (
                            <div className="mt-1 text-[11px] text-slate-500">
                              {chat.adminNumbers.length} custom admin
                              {chat.adminNumbers.length === 1 ? '' : 's'}
                            </div>
                          )}
                        </div>
                      </div>
                    </td>

                    <td className="px-4 py-3.5">
                      <select
                        value={chat.respondMode}
                        onChange={(e) =>
                          void patchChatOptimistic(
                            chat,
                            { respondMode: e.target.value as RespondMode },
                            `Updated respond mode for ${chat.name || shortJid(chat.jid)}`,
                            'Failed to update respond mode'
                          )
                        }
                        className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium outline-none transition focus:ring-2 focus:ring-emerald-500/20 ${
                          chat.respondMode === 'disabled'
                            ? 'border-slate-200 bg-slate-50 text-slate-500'
                            : 'border-emerald-200 bg-emerald-50/50 text-emerald-900'
                        }`}
                      >
                        <option value="disabled">Disabled</option>
                        <option value="commands_only">Commands Only</option>
                        <option value="mention_only">Mention Only</option>
                        <option value="always">Always</option>
                      </select>
                    </td>

                    <td className="px-4 py-3.5 text-center">
                      {(() => {
                        const assignedCount = assignedRuleCountByChat.get(chat.jid) ?? 0;
                        const globalActive = chat.moderateEnabled;
                        let label = 'Off';
                        let active = false;
                        if (globalActive && assignedCount > 0) {
                          label = `Global + ${assignedCount}`;
                          active = true;
                        } else if (assignedCount > 0) {
                          label = `${assignedCount} ${assignedCount === 1 ? 'rule' : 'rules'}`;
                          active = true;
                        } else if (globalActive) {
                          label =
                            enabledGlobalRulesCount > 0
                              ? `Global (${enabledGlobalRulesCount})`
                              : 'Global';
                          active = true;
                        }
                        return (
                          <button
                            type="button"
                            onClick={() => openConfigure(chat, 'moderation')}
                            title="Manage moderation rules for this chat"
                            className={`inline-flex items-center justify-center rounded-full px-2.5 py-0.5 text-[11px] font-medium ring-1 ring-inset transition ${
                              active
                                ? 'bg-emerald-50 text-emerald-700 ring-emerald-200 hover:bg-emerald-100'
                                : 'bg-slate-100 text-slate-500 ring-slate-200 hover:bg-slate-200/70 hover:text-slate-700'
                            }`}
                          >
                            {label}
                          </button>
                        );
                      })()}
                    </td>

                    <td className="hidden px-4 py-3.5 md:table-cell">
                      <span className="inline-flex rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium capitalize text-slate-600">
                        {chat.moderationMode ?? 'Inherit'}
                      </span>
                    </td>

                    <td className="hidden px-4 py-3.5 lg:table-cell">
                      <div className="text-xs font-medium text-slate-700">
                        {chat.messageCount} msgs
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {chat.lastMessageAtMs
                          ? formatRelativeTime(chat.lastMessageAtMs)
                          : 'No messages'}
                      </div>
                    </td>

                    <td className="px-5 py-3.5 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openConfigure(chat, 'general')}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
                        >
                          <Settings2 className="h-3.5 w-3.5" />
                          Configure
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(chat)}
                          className="rounded-lg p-1.5 text-slate-400 transition hover:bg-rose-50 hover:text-rose-600"
                          title="Delete chat record"
                          aria-label="Delete chat"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <AddChatModal open={addOpen} onClose={() => setAddOpen(false)} onAdded={upsertChat} />

      <InviteLinkModal
        open={inviteOpen}
        onClose={() => setInviteOpen(false)}
        onJoined={upsertChat}
      />

      <ConfigureChatModal
        chat={editingChat}
        initialTab={editingInitialTab}
        onClose={() => setEditingChat(null)}
        onSaved={(updated) =>
          setChats((list) => list.map((c) => (c.jid === updated.jid ? updated : c)))
        }
        onRulesChanged={() => void loadRules()}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDeleteChat}
        title="Delete Chat Record?"
        description={`Remove "${deleteTarget?.name || shortJid(deleteTarget?.jid)}" (${deleteTarget?.jid}) from the dashboard? If new messages arrive later, the chat will be re-discovered automatically.`}
        confirmLabel="Delete"
        loading={deleting}
      />
    </div>
  );
}
