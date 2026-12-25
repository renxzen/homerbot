import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  CheckCheck,
  Edit3,
  Globe,
  ListTodo,
  Loader2,
  MessageSquare,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { api, getErrorMessage } from '../lib/api';
import { formatDateTimeInTz, shortJid } from '../lib/format';
import { useChats } from '../lib/useChats';
import type { ListItemRecord, ListWithItems } from '../types';
import { ConfirmDialog, Modal } from '../components/Modal';
import { ModalFormFooter } from '../components/ModalFormFooter';
import { EmptyState } from '../components/EmptyState';
import { useToast } from '../components/Toast';

interface ListsPageProps {
  defaultTimezone: string;
}

function sortItemsOpenFirst(items: ListItemRecord[]): ListItemRecord[] {
  return [...items].sort((a, b) => {
    if (a.done !== b.done) return a.done ? 1 : -1;
    return a.createdAtMs - b.createdAtMs;
  });
}

export function ListsPage({ defaultTimezone }: ListsPageProps) {
  const toast = useToast();
  const { chats, chatName } = useChats();
  const [lists, setLists] = useState<ListWithItems[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [scopeFilter, setScopeFilter] = useState('');

  // Quick-add input text per list id
  const [draftItems, setDraftItems] = useState<Record<number, string>>({});
  const [addingListId, setAddingListId] = useState<number | null>(null);
  const [clearingListId, setClearingListId] = useState<number | null>(null);

  // Create / Edit modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<ListWithItems | null>(null);
  const [formName, setFormName] = useState('');
  const [formScope, setFormScope] = useState('global');
  const [formDescription, setFormDescription] = useState('');
  const [formInitialItems, setFormInitialItems] = useState('');
  const [saving, setSaving] = useState(false);

  // Delete confirm
  const [deleteTarget, setDeleteTarget] = useState<ListWithItems | null>(null);
  const [deleting, setDeleting] = useState(false);

  const loadLists = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getLists({
        scope: scopeFilter || undefined,
      });
      setLists(res.lists);
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to load lists'));
    } finally {
      setLoading(false);
    }
  }, [scopeFilter, toast]);

  useEffect(() => {
    void loadLists();
  }, [loadLists]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return lists;
    return lists.filter(
      (list) =>
        list.name.toLowerCase().includes(q) ||
        list.description.toLowerCase().includes(q) ||
        list.items.some((item) => item.text.toLowerCase().includes(q))
    );
  }, [lists, search]);

  const scopeLabel = useCallback(
    (scope: string) => (scope === 'global' ? 'Global' : chatName(scope)),
    [chatName]
  );

  const openCreate = () => {
    setEditing(null);
    setFormName('');
    setFormScope(scopeFilter || 'global');
    setFormDescription('');
    setFormInitialItems('');
    setModalOpen(true);
  };

  const openEdit = (list: ListWithItems) => {
    setEditing(list);
    setFormName(list.name);
    setFormScope(list.scope);
    setFormDescription(list.description);
    setFormInitialItems('');
    setModalOpen(true);
  };

  const handleSaveList = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formName.trim()) {
      toast.error('List name is required.');
      return;
    }
    setSaving(true);
    try {
      if (editing) {
        const res = await api.updateList(editing.id, {
          name: formName.trim(),
          scope: formScope,
          description: formDescription.trim(),
        });
        setLists((prev) => prev.map((l) => (l.id === editing.id ? res.list : l)));
        toast.success('List updated.');
      } else {
        const initialItems = formInitialItems
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter(Boolean);
        const res = await api.createList({
          name: formName.trim(),
          scope: formScope,
          description: formDescription.trim() || undefined,
          items: initialItems.length > 0 ? initialItems : undefined,
        });
        setLists((prev) => [res.list, ...prev]);
        toast.success('List created.');
      }
      setModalOpen(false);
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to save list'));
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteList = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.deleteList(deleteTarget.id);
      setLists((prev) => prev.filter((l) => l.id !== deleteTarget.id));
      setDeleteTarget(null);
      toast.success('List deleted.');
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to delete list'));
    } finally {
      setDeleting(false);
    }
  };

  const handleAddItem = async (listId: number, e?: React.FormEvent) => {
    e?.preventDefault();
    const text = (draftItems[listId] ?? '').trim();
    if (!text) return;
    setAddingListId(listId);
    try {
      const res = await api.addListItems(listId, { text });
      setLists((prev) => prev.map((l) => (l.id === listId ? res.list : l)));
      setDraftItems((prev) => ({ ...prev, [listId]: '' }));
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to add item'));
    } finally {
      setAddingListId(null);
    }
  };

  const handleToggleItem = async (list: ListWithItems, item: ListItemRecord) => {
    const nextDone = !item.done;
    // Optimistic update
    setLists((prev) =>
      prev.map((l) => {
        if (l.id !== list.id) return l;
        const items = l.items.map((it) =>
          it.id === item.id
            ? { ...it, done: nextDone, completedAtMs: nextDone ? Date.now() : null }
            : it
        );
        const doneCount = items.filter((it) => it.done).length;
        return {
          ...l,
          items,
          doneCount,
          openCount: items.length - doneCount,
        };
      })
    );
    try {
      const res = await api.updateListItem(list.id, item.id, { done: nextDone });
      setLists((prev) => prev.map((l) => (l.id === list.id ? res.list : l)));
    } catch (err) {
      setLists((prev) => prev.map((l) => (l.id === list.id ? list : l)));
      toast.error(getErrorMessage(err, 'Failed to update item'));
    }
  };

  const handleDeleteItem = async (listId: number, itemId: number) => {
    try {
      const res = await api.deleteListItem(listId, itemId);
      setLists((prev) => prev.map((l) => (l.id === listId ? res.list : l)));
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to delete item'));
    }
  };

  const handleClearCompleted = async (listId: number) => {
    setClearingListId(listId);
    try {
      const res = await api.clearCompletedListItems(listId);
      setLists((prev) => prev.map((l) => (l.id === listId ? res.list : l)));
      toast.success(
        `Removed ${res.removed} completed item${res.removed === 1 ? '' : 's'}.`
      );
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to clear completed items'));
    } finally {
      setClearingListId(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-1 flex-wrap items-center gap-2.5">
          <div className="relative min-w-[220px] flex-1 sm:max-w-md">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search lists or items..."
              className="w-full rounded-lg border border-slate-200 bg-slate-50 py-2 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
            />
          </div>

          <select
            value={scopeFilter}
            onChange={(e) => setScopeFilter(e.target.value)}
            className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
          >
            <option value="">All Scopes</option>
            <option value="global">Global Only</option>
            {chats.map((c) => (
              <option key={c.jid} value={c.jid}>
                {c.name || shortJid(c.jid)} ({c.chatType === 'group' ? 'Group' : 'DM'})
              </option>
            ))}
          </select>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={() => void loadLists()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-emerald-700"
          >
            <Plus className="h-4 w-4" />
            New List
          </button>
        </div>
      </div>

      {/* Grid of Lists */}
      {loading && lists.length === 0 ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="h-56 animate-pulse rounded-2xl border border-slate-200 bg-white" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={ListTodo}
          title="No lists found"
          description={
            search.trim()
              ? `No lists or items matched "${search.trim()}".`
              : 'Create shared checklists like groceries, packing, or tasks scoped globally or per chat.'
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {filtered.map((list) => {
            const isGlobal = list.scope === 'global';
            const sortedItems = sortItemsOpenFirst(list.items);
            const draftValue = draftItems[list.id] ?? '';
            const isAdding = addingListId === list.id;
            const isClearing = clearingListId === list.id;

            return (
              <div
                key={list.id}
                className="flex flex-col rounded-2xl border border-slate-200 bg-white shadow-xs transition hover:border-slate-300 hover:shadow-sm"
              >
                {/* Header */}
                <div className="space-y-2 border-b border-slate-100 p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <h2 className="truncate text-base font-semibold text-slate-900">
                        {list.name}
                      </h2>
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset ${
                            isGlobal
                              ? 'bg-emerald-50 text-emerald-700 ring-emerald-200'
                              : 'bg-indigo-50 text-indigo-700 ring-indigo-200'
                          }`}
                        >
                          {isGlobal ? (
                            <Globe className="h-3 w-3" />
                          ) : (
                            <MessageSquare className="h-3 w-3" />
                          )}
                          {scopeLabel(list.scope)}
                        </span>
                        <span className="inline-flex rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                          {list.itemCount === 0
                            ? 'Empty'
                            : list.openCount > 0
                              ? `${list.openCount} open · ${list.doneCount}/${list.itemCount} done`
                              : `All ${list.itemCount} done`}
                        </span>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-0.5">
                      <button
                        type="button"
                        onClick={() => openEdit(list)}
                        className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
                        title="Edit list"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                      </button>
                      {list.doneCount > 0 && (
                        <button
                          type="button"
                          disabled={isClearing}
                          onClick={() => void handleClearCompleted(list.id)}
                          className="rounded-lg p-1.5 text-slate-400 transition hover:bg-emerald-50 hover:text-emerald-700 disabled:opacity-50"
                          title={`Clear ${list.doneCount} completed`}
                        >
                          {isClearing ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <CheckCheck className="h-3.5 w-3.5" />
                          )}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(list)}
                        className="rounded-lg p-1.5 text-slate-400 transition hover:bg-rose-50 hover:text-rose-600"
                        title="Delete list"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  {list.description && (
                    <p className="text-xs leading-relaxed text-slate-500">{list.description}</p>
                  )}
                </div>

                {/* Items */}
                <div className="max-h-72 flex-1 space-y-1 overflow-y-auto p-3">
                  {sortedItems.length === 0 ? (
                    <p className="px-2 py-6 text-center text-xs text-slate-400">
                      No items yet. Add one below.
                    </p>
                  ) : (
                    sortedItems.map((item) => {
                      const showCreator =
                        item.createdByName && item.createdByName.toLowerCase() !== 'admin';
                      return (
                        <div
                          key={item.id}
                          className="group/item flex items-start gap-2.5 rounded-lg px-2 py-1.5 transition hover:bg-slate-50"
                        >
                          <button
                            type="button"
                            onClick={() => void handleToggleItem(list, item)}
                            aria-label={item.done ? 'Mark incomplete' : 'Mark complete'}
                            className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border transition ${
                              item.done
                                ? 'border-emerald-600 bg-emerald-600 text-white'
                                : 'border-slate-300 bg-white hover:border-emerald-500'
                            }`}
                          >
                            {item.done && <Check className="h-3 w-3 stroke-[3]" />}
                          </button>

                          <div className="min-w-0 flex-1">
                            <span
                              className={`block break-words text-sm leading-snug ${
                                item.done ? 'text-slate-400 line-through' : 'text-slate-800'
                              }`}
                            >
                              {item.text}
                            </span>
                            {showCreator && (
                              <span className="mt-0.5 block text-[10px] text-slate-400">
                                Added by {item.createdByName}
                              </span>
                            )}
                          </div>

                          <button
                            type="button"
                            onClick={() => void handleDeleteItem(list.id, item.id)}
                            aria-label="Delete item"
                            title="Delete item"
                            className="mt-0.5 shrink-0 rounded p-0.5 text-slate-300 opacity-0 transition hover:bg-rose-50 hover:text-rose-600 group-hover/item:opacity-100 focus:opacity-100"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      );
                    })
                  )}
                </div>

                {/* Quick Add Footer */}
                <form
                  onSubmit={(e) => void handleAddItem(list.id, e)}
                  className="border-t border-slate-100 bg-slate-50/50 p-3"
                >
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={draftValue}
                      onChange={(e) =>
                        setDraftItems((prev) => ({ ...prev, [list.id]: e.target.value }))
                      }
                      placeholder="Add item..."
                      className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                    />
                    <button
                      type="submit"
                      disabled={isAdding || !draftValue.trim()}
                      aria-label="Add item"
                      className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-600 text-white transition hover:bg-emerald-700 disabled:opacity-50"
                    >
                      {isAdding ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Plus className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                  <div className="mt-2 flex items-center justify-between text-[10px] text-slate-400">
                    <span>Updated {formatDateTimeInTz(list.updatedAtMs, defaultTimezone)}</span>
                    {list.doneCount > 0 && (
                      <button
                        type="button"
                        disabled={isClearing}
                        onClick={() => void handleClearCompleted(list.id)}
                        className="font-medium text-emerald-700 hover:underline disabled:opacity-50"
                      >
                        Clear completed
                      </button>
                    )}
                  </div>
                </form>
              </div>
            );
          })}
        </div>
      )}

      {/* Create / Edit Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? 'Edit List' : 'Create List'}
        footer={
          <ModalFormFooter
            formId="list-form"
            onCancel={() => setModalOpen(false)}
            saving={saving}
            submitLabel={editing ? 'Update List' : 'Create List'}
          />
        }
      >
        <form id="list-form" onSubmit={handleSaveList} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Name <span className="text-rose-500">*</span>
            </label>
            <input
              type="text"
              required
              value={formName}
              onChange={(e) => setFormName(e.target.value)}
              placeholder="e.g. Groceries, Weekend Trip, To-Do"
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Scope</label>
            <select
              value={formScope}
              onChange={(e) => setFormScope(e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
            >
              <option value="global">Global (shared across chats)</option>
              {chats.map((c) => (
                <option key={c.jid} value={c.jid}>
                  {c.name || shortJid(c.jid)} ({c.jid})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Description <span className="font-normal text-slate-400">(optional)</span>
            </label>
            <input
              type="text"
              value={formDescription}
              onChange={(e) => setFormDescription(e.target.value)}
              placeholder="Short note about this checklist..."
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
            />
          </div>

          {!editing && (
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Initial items{' '}
                <span className="font-normal text-slate-400">(optional, one per line)</span>
              </label>
              <textarea
                rows={4}
                value={formInitialItems}
                onChange={(e) => setFormInitialItems(e.target.value)}
                placeholder={'Milk\nEggs\nBread'}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
              />
            </div>
          )}
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDeleteList}
        title="Delete List?"
        description={`Delete "${deleteTarget?.name}" and all ${deleteTarget?.itemCount ?? 0} item${deleteTarget?.itemCount === 1 ? '' : 's'}? This cannot be undone.`}
        confirmLabel="Delete"
        loading={deleting}
      />
    </div>
  );
}
