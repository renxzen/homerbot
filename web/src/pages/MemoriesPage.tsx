import React, { useCallback, useEffect, useState } from 'react';
import {
  Search,
  Plus,
  Edit3,
  Trash2,
  Brain,
  Globe,
  MessageSquare,
  Tag,
  Sparkles,
} from 'lucide-react';
import { api, getErrorMessage } from '../lib/api';
import { formatDateTimeInTz, parseTags, shortJid } from '../lib/format';
import { useChats } from '../lib/useChats';
import type { MemoryRecord } from '../types';
import { Modal, ConfirmDialog } from '../components/Modal';
import { ModalFormFooter } from '../components/ModalFormFooter';
import { EmptyState } from '../components/EmptyState';
import { useToast } from '../components/Toast';
import { OptimizeMemoriesModal } from './memories/OptimizeMemoriesModal';

interface MemoriesPageProps {
  defaultTimezone: string;
}

export function MemoriesPage({ defaultTimezone }: MemoriesPageProps) {
  const toast = useToast();
  const { chats, chatName } = useChats();
  const [memories, setMemories] = useState<MemoryRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [scopeFilter, setScopeFilter] = useState<string>('');

  // Create/Edit modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<MemoryRecord | null>(null);
  const [formScope, setFormScope] = useState('global');
  const [formContent, setFormContent] = useState('');
  const [formTags, setFormTags] = useState('');
  const [saving, setSaving] = useState(false);

  // Delete confirm
  const [deleteTarget, setDeleteTarget] = useState<MemoryRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Optimize modal
  const [optimizeOpen, setOptimizeOpen] = useState(false);

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedQuery(query.trim()), 200);
    return () => window.clearTimeout(t);
  }, [query]);

  const loadMemories = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getMemories({
        scope: scopeFilter || undefined,
        q: debouncedQuery || undefined,
        limit: 150,
      });
      setMemories(res.memories);
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to load memories'));
    } finally {
      setLoading(false);
    }
  }, [scopeFilter, debouncedQuery, toast]);

  useEffect(() => {
    void loadMemories();
  }, [loadMemories]);

  const openCreate = () => {
    setEditing(null);
    setFormScope(scopeFilter || 'global');
    setFormContent('');
    setFormTags('');
    setModalOpen(true);
  };

  const openEdit = (mem: MemoryRecord) => {
    setEditing(mem);
    setFormScope(mem.scope);
    setFormContent(mem.content);
    setFormTags(mem.tags);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formContent.trim()) {
      toast.error('Memory content cannot be empty.');
      return;
    }
    setSaving(true);
    try {
      if (editing) {
        const res = await api.updateMemory(editing.id, {
          scope: formScope,
          content: formContent.trim(),
          tags: formTags.trim(),
        });
        setMemories((list) => list.map((m) => (m.id === editing.id ? res.memory : m)));
        toast.success('Memory updated.');
      } else {
        const res = await api.createMemory({
          scope: formScope,
          content: formContent.trim(),
          tags: formTags.trim() || undefined,
        });
        setMemories((list) => [res.memory, ...list]);
        toast.success('Memory saved.');
      }
      setModalOpen(false);
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to save memory'));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.deleteMemory(deleteTarget.id);
      setMemories((list) => list.filter((m) => m.id !== deleteTarget.id));
      setDeleteTarget(null);
      toast.success('Memory deleted.');
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to delete memory'));
    } finally {
      setDeleting(false);
    }
  };

  const scopeLabel = useCallback(
    (scope: string) => (scope === 'global' ? 'Global' : chatName(scope)),
    [chatName]
  );

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-1 flex-wrap items-center gap-2.5">
          <div className="relative min-w-[220px] flex-1 sm:max-w-md">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Instant full-text search (FTS5)..."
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
            onClick={() => setOptimizeOpen(true)}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 shadow-xs transition hover:border-emerald-300 hover:bg-emerald-50/50 hover:text-emerald-800"
          >
            <Sparkles className="h-4 w-4 text-emerald-600" />
            Optimize
          </button>
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-emerald-700"
          >
            <Plus className="h-4 w-4" />
            New Memory
          </button>
        </div>
      </div>

      {/* Results */}
      {loading && memories.length === 0 ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-32 animate-pulse rounded-xl border border-slate-200 bg-white" />
          ))}
        </div>
      ) : memories.length === 0 ? (
        <EmptyState
          icon={Brain}
          title="No memories found"
          description={
            debouncedQuery
              ? `No memories matched "${debouncedQuery}".`
              : 'Save facts, preferences, or instructions so the bot remembers them across conversations.'
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {memories.map((mem) => {
            const tags = parseTags(mem.tags);
            const isGlobal = mem.scope === 'global';
            return (
              <div
                key={mem.id}
                className="group flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5 shadow-xs transition hover:border-slate-300 hover:shadow-sm"
              >
                <div>
                  <div className="mb-3 flex items-start justify-between gap-2">
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium ring-1 ring-inset ${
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
                      {scopeLabel(mem.scope)}
                    </span>

                    <div className="flex items-center gap-0.5 opacity-80 transition group-hover:opacity-100">
                      <button
                        type="button"
                        onClick={() => openEdit(mem)}
                        className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                        title="Edit memory"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(mem)}
                        className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                        title="Delete memory"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-800">
                    {mem.content}
                  </p>

                  {tags.length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {tags.map((tag) => (
                        <span
                          key={tag}
                          className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600"
                        >
                          <Tag className="h-2.5 w-2.5 text-slate-400" />
                          {tag}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3 text-[11px] text-slate-400">
                  <span>By {mem.createdBy || 'admin'}</span>
                  <span>{formatDateTimeInTz(mem.updatedAtMs, defaultTimezone)}</span>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Create / Edit Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? 'Edit Memory' : 'Create Memory'}
        footer={
          <ModalFormFooter
            formId="memory-form"
            onCancel={() => setModalOpen(false)}
            saving={saving}
            submitLabel={editing ? 'Update Memory' : 'Save Memory'}
          />
        }
      >
        <form id="memory-form" onSubmit={handleSave} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Scope</label>
            <select
              value={formScope}
              onChange={(e) => setFormScope(e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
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
              Content <span className="text-rose-500">*</span>
            </label>
            <textarea
              required
              rows={5}
              value={formContent}
              onChange={(e) => setFormContent(e.target.value)}
              placeholder="e.g. Wi-Fi password for home network is..."
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Tags <span className="font-normal text-slate-400">(comma-separated)</span>
            </label>
            <input
              type="text"
              value={formTags}
              onChange={(e) => setFormTags(e.target.value)}
              placeholder="home, wifi, credentials"
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
            />
          </div>
        </form>
      </Modal>

      <OptimizeMemoriesModal
        open={optimizeOpen}
        initialScope={scopeFilter || 'global'}
        chats={chats}
        scopeLabel={scopeLabel}
        onClose={() => setOptimizeOpen(false)}
        onApplied={loadMemories}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
        title="Delete Memory?"
        description="This memory will be permanently removed from the FTS5 index and will no longer be retrieved in conversations."
        confirmLabel="Delete"
        loading={deleting}
      />
    </div>
  );
}
