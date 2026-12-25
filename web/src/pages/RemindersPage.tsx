import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Plus,
  Bell,
  Clock,
  Edit3,
  Trash2,
  Ban,
  RefreshCw,
  Eye,
  ListTodo,
} from 'lucide-react';
import { api } from '../lib/api';
import {
  COMMON_TIMEZONES,
  dateTimeLocalToEpochMs,
  epochMsToDateTimeLocal,
  formatDateTimeInTz,
  formatRelativeTime,
  shortJid,
} from '../lib/format';
import type { ChatRecord, ListWithItems, Recurrence, ReminderRecord, ReminderStatus } from '../types';
import { RecurrenceBadge, ReminderStatusBadge } from '../components/Badges';
import { Modal, ConfirmDialog } from '../components/Modal';
import { Toggle } from '../components/Toggle';
import { useToast } from '../components/Toast';

interface RemindersPageProps {
  defaultTimezone: string;
}

export function RemindersPage({ defaultTimezone }: RemindersPageProps) {
  const toast = useToast();
  const [statusTab, setStatusTab] = useState<ReminderStatus>('pending');
  const [reminders, setReminders] = useState<ReminderRecord[]>([]);
  const [chats, setChats] = useState<ChatRecord[]>([]);
  const [lists, setLists] = useState<ListWithItems[]>([]);
  const [loading, setLoading] = useState(true);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Create/Edit modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<ReminderRecord | null>(null);
  const [formChatJid, setFormChatJid] = useState('');
  const [formMessage, setFormMessage] = useState('');
  const [formDateTime, setFormDateTime] = useState('');
  const [formTimezone, setFormTimezone] = useState(defaultTimezone || 'America/Lima');
  const [formRecurrence, setFormRecurrence] = useState<Recurrence>('none');
  const [formCheckContext, setFormCheckContext] = useState(false);
  const [formListId, setFormListId] = useState<string>('');
  const [saving, setSaving] = useState(false);

  // Confirm delete
  const [deleteTarget, setDeleteTarget] = useState<ReminderRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    const t = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(t);
  }, []);

  useEffect(() => {
    api
      .getChats()
      .then((res) => setChats(res.chats))
      .catch(() => {});
    api
      .getLists()
      .then((res) => setLists(res.lists))
      .catch(() => {});
  }, []);

  const chatMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const c of chats) m.set(c.jid, c.name || shortJid(c.jid));
    return m;
  }, [chats]);

  const listMap = useMemo(() => {
    const m = new Map<number, ListWithItems>();
    for (const l of lists) m.set(l.id, l);
    return m;
  }, [lists]);

  const availableListsForForm = useMemo(() => {
    const selectedId = formListId ? Number(formListId) : null;
    return lists.filter(
      (l) => l.scope === 'global' || l.scope === formChatJid || (selectedId !== null && l.id === selectedId)
    );
  }, [lists, formChatJid, formListId]);

  const loadReminders = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getReminders({ status: statusTab, limit: 200 });
      setReminders(res.reminders);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to load reminders');
    } finally {
      setLoading(false);
    }
  }, [statusTab, toast]);

  useEffect(() => {
    void loadReminders();
  }, [loadReminders]);

  const openCreate = () => {
    const tz = defaultTimezone || 'America/Lima';
    setEditing(null);
    setFormChatJid(chats[0]?.jid ?? '');
    setFormMessage('');
    setFormTimezone(tz);
    setFormDateTime(epochMsToDateTimeLocal(Date.now() + 3600_000, tz));
    setFormRecurrence('none');
    setFormCheckContext(false);
    setFormListId('');
    setModalOpen(true);
  };

  const openEdit = (rem: ReminderRecord) => {
    const tz = rem.timezone || defaultTimezone || 'America/Lima';
    setEditing(rem);
    setFormChatJid(rem.chatJid);
    setFormMessage(rem.message);
    setFormTimezone(tz);
    setFormDateTime(epochMsToDateTimeLocal(rem.dueAtMs, tz));
    setFormRecurrence(rem.recurrence);
    setFormCheckContext(Boolean(rem.checkContext));
    setFormListId(rem.listId !== null ? String(rem.listId) : '');
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formChatJid.trim()) {
      toast.error('Please select or enter a target chat JID.');
      return;
    }
    if (!formMessage.trim()) {
      toast.error('Reminder message is required.');
      return;
    }
    const dueAtMs = dateTimeLocalToEpochMs(formDateTime, formTimezone);
    if (!Number.isFinite(dueAtMs)) {
      toast.error('Please choose a valid date and time.');
      return;
    }

    const parsedListId = formListId ? Number.parseInt(formListId, 10) : null;
    const listId = parsedListId !== null && Number.isFinite(parsedListId) ? parsedListId : null;

    setSaving(true);
    try {
      if (editing) {
        await api.updateReminder(editing.id, {
          chatJid: formChatJid.trim(),
          message: formMessage.trim(),
          dueAtMs,
          timezone: formTimezone,
          recurrence: formRecurrence,
          checkContext: formCheckContext,
          listId,
        });
        toast.success('Reminder updated.');
      } else {
        await api.createReminder({
          chatJid: formChatJid.trim(),
          message: formMessage.trim(),
          dueAtMs,
          timezone: formTimezone,
          recurrence: formRecurrence,
          checkContext: formCheckContext,
          listId,
        });
        toast.success('Reminder scheduled.');
      }
      setModalOpen(false);
      await loadReminders();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save reminder');
    } finally {
      setSaving(false);
    }
  };

  const handleCancel = async (rem: ReminderRecord) => {
    try {
      await api.updateReminder(rem.id, { status: 'cancelled' });
      toast.success('Reminder cancelled.');
      await loadReminders();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to cancel reminder');
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.deleteReminder(deleteTarget.id);
      setReminders((list) => list.filter((r) => r.id !== deleteTarget.id));
      setDeleteTarget(null);
      toast.success('Reminder deleted.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to delete reminder');
    } finally {
      setDeleting(false);
    }
  };

  const tzOptions = useMemo(() => {
    const set = new Set(COMMON_TIMEZONES);
    if (defaultTimezone) set.add(defaultTimezone);
    if (formTimezone) set.add(formTimezone);
    return Array.from(set);
  }, [defaultTimezone, formTimezone]);

  const previewEpoch = formDateTime ? dateTimeLocalToEpochMs(formDateTime, formTimezone) : NaN;

  return (
    <div className="space-y-5">
      {/* Header bar with tabs */}
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs sm:flex-row sm:items-center sm:justify-between">
        <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-1 text-xs font-medium">
          {([
            { id: 'pending', label: 'Pending' },
            { id: 'sent', label: 'Sent' },
            { id: 'cancelled', label: 'Cancelled' },
          ] as const).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStatusTab(tab.id)}
              className={`rounded-lg px-3.5 py-1.5 transition ${
                statusTab === tab.id
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadReminders()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-emerald-700"
          >
            <Plus className="h-4 w-4" />
            New Reminder
          </button>
        </div>
      </div>

      {/* Table */}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs">
        {loading && reminders.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">Loading reminders...</div>
        ) : reminders.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
            <Bell className="mb-3 h-10 w-10 text-slate-300" />
            <h3 className="text-sm font-semibold text-slate-900">
              No {statusTab} reminders
            </h3>
            <p className="mt-1 max-w-sm text-xs text-slate-500">
              Schedule one-time or recurring reminders to be sent automatically to any chat.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-100 text-left text-sm">
              <thead className="bg-slate-50/80 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-5 py-3">Message</th>
                  <th className="px-4 py-3">Target Chat</th>
                  <th className="px-4 py-3">Scheduled For</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {reminders.map((rem) => {
                  const tz = rem.timezone || defaultTimezone || 'America/Lima';
                  return (
                    <tr key={rem.id} className="transition hover:bg-slate-50/60">
                      <td className="px-5 py-3.5">
                        <div className="max-w-md text-sm font-medium text-slate-900 break-words">
                          {rem.message}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                          <RecurrenceBadge recurrence={rem.recurrence} />
                          {rem.listId !== null && (
                            <span
                              className="inline-flex items-center gap-1 rounded bg-indigo-50 px-1.5 py-0.5 text-[11px] font-medium text-indigo-700"
                              title="Appends live unchecked items from this list when sent"
                            >
                              <ListTodo className="h-3 w-3" />
                              {listMap.get(rem.listId)?.name ?? `List #${rem.listId}`}
                            </span>
                          )}
                          {rem.checkContext && (
                            <span
                              className="inline-flex items-center gap-1 rounded bg-sky-50 px-1.5 py-0.5 text-[11px] font-medium text-sky-700"
                              title="Checks recent chat messages before sending"
                            >
                              <Eye className="h-3 w-3" />
                              Context check
                            </span>
                          )}
                          {rem.lastError && (
                            <span className="rounded bg-rose-50 px-1.5 py-0.5 text-[11px] text-rose-700">
                              Error: {rem.lastError}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="text-xs font-medium text-slate-800">
                          {chatMap.get(rem.chatJid) || shortJid(rem.chatJid)}
                        </div>
                        <div className="font-mono text-[11px] text-slate-400">
                          {rem.chatJid}
                        </div>
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="flex items-center gap-1.5 text-xs font-medium text-slate-800">
                          <Clock className="h-3.5 w-3.5 text-slate-400" />
                          {formatDateTimeInTz(rem.dueAtMs, tz)}
                        </div>
                        <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-slate-500">
                          <span
                            className={
                              rem.status === 'pending' && rem.dueAtMs < nowMs
                                ? 'font-medium text-rose-600'
                                : 'text-emerald-700'
                            }
                          >
                            {rem.status === 'sent' && rem.sentAtMs
                              ? `Sent ${formatRelativeTime(rem.sentAtMs, nowMs)}`
                              : formatRelativeTime(rem.dueAtMs, nowMs)}
                          </span>
                          <span className="text-slate-300">·</span>
                          <span>{tz}</span>
                        </div>
                      </td>
                      <td className="px-4 py-3.5">
                        <ReminderStatusBadge status={rem.status} />
                      </td>
                      <td className="px-5 py-3.5 text-right">
                        <div className="inline-flex items-center gap-1">
                          {rem.status === 'pending' && (
                            <>
                              <button
                                type="button"
                                onClick={() => openEdit(rem)}
                                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                                title="Edit reminder"
                              >
                                <Edit3 className="h-4 w-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleCancel(rem)}
                                className="rounded-lg p-1.5 text-slate-400 hover:bg-amber-50 hover:text-amber-700"
                                title="Cancel reminder"
                              >
                                <Ban className="h-4 w-4" />
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(rem)}
                            className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                            title="Delete reminder"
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

      {/* Create / Edit Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? 'Edit Reminder' : 'Schedule Reminder'}
        footer={
          <>
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="reminder-form"
              disabled={saving}
              className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              {saving ? 'Saving...' : editing ? 'Update Reminder' : 'Schedule'}
            </button>
          </>
        }
      >
        <form id="reminder-form" onSubmit={handleSave} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Target Chat <span className="text-rose-500">*</span>
            </label>
            {chats.length > 0 ? (
              <select
                value={formChatJid}
                onChange={(e) => {
                  const nextJid = e.target.value;
                  setFormChatJid(nextJid);
                  if (formListId) {
                    const selected = listMap.get(Number(formListId));
                    if (selected && selected.scope !== 'global' && selected.scope !== nextJid) {
                      setFormListId('');
                    }
                  }
                }}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
              >
                <option value="">Select a chat...</option>
                {chats.map((c) => (
                  <option key={c.jid} value={c.jid}>
                    {c.name || shortJid(c.jid)} ({c.chatType === 'group' ? 'Group' : 'DM'})
                  </option>
                ))}
              </select>
            ) : (
              <input
                type="text"
                required
                value={formChatJid}
                onChange={(e) => setFormChatJid(e.target.value)}
                placeholder="51999888777@s.whatsapp.net"
                className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
              />
            )}
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Message <span className="text-rose-500">*</span>
            </label>
            <textarea
              required
              rows={3}
              value={formMessage}
              onChange={(e) => setFormMessage(e.target.value)}
              placeholder="Take out the trash!"
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Date & Time <span className="text-rose-500">*</span>
              </label>
              <input
                type="datetime-local"
                required
                value={formDateTime}
                onChange={(e) => setFormDateTime(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Timezone
              </label>
              <select
                value={formTimezone}
                onChange={(e) => setFormTimezone(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
              >
                {tzOptions.map((tz) => (
                  <option key={tz} value={tz}>
                    {tz}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {Number.isFinite(previewEpoch) && (
            <div className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
              Will trigger:{' '}
              <span className="font-medium text-slate-900">
                {formatDateTimeInTz(previewEpoch, formTimezone)}
              </span>{' '}
              ({formatRelativeTime(previewEpoch, nowMs)})
            </div>
          )}

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Recurrence
            </label>
            <select
              value={formRecurrence}
              onChange={(e) => setFormRecurrence(e.target.value as Recurrence)}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
            >
              <option value="none">One-time (no repeat)</option>
              <option value="daily">Daily</option>
              <option value="weekly">Weekly</option>
              <option value="monthly">Monthly</option>
              <option value="yearly">Yearly</option>
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Attach Live List{' '}
              <span className="font-normal text-slate-400">(optional)</span>
            </label>
            <select
              value={formListId}
              onChange={(e) => setFormListId(e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
            >
              <option value="">None (message only)</option>
              {availableListsForForm.map((l) => (
                <option key={l.id} value={String(l.id)}>
                  {l.name} ({l.scope === 'global' ? 'Global' : 'Chat'} · {l.openCount} open)
                </option>
              ))}
            </select>
            <p className="mt-1 text-[11px] text-slate-500">
              When the reminder fires, the list&apos;s current unchecked items are automatically appended.
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
            <Toggle
              checked={formCheckContext}
              onChange={setFormCheckContext}
              label="Check chat context before sending"
              description="When due, inspects recent messages in this chat (since scheduling) with System 1 and appends a brief note if this follow-up looks already addressed."
              size="sm"
            />
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
        title="Delete Reminder?"
        description="This reminder will be permanently deleted."
        confirmLabel="Delete"
        loading={deleting}
      />
    </div>
  );
}
