import { useEffect, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Edit3,
  GitMerge,
  Loader2,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { api, getErrorMessage } from '../../lib/api';
import { shortJid } from '../../lib/format';
import type {
  ChatRecord,
  MemoryMaintenanceAction,
  MemoryMaintenancePreviewResponse,
} from '../../types';
import { Modal } from '../../components/Modal';
import { useToast } from '../../components/Toast';

interface OptimizeMemoriesModalProps {
  open: boolean;
  initialScope: string;
  chats: ChatRecord[];
  scopeLabel: (scope: string) => string;
  onClose: () => void;
  onApplied: () => Promise<void> | void;
}

export function OptimizeMemoriesModal({
  open,
  initialScope,
  chats,
  scopeLabel,
  onClose,
  onApplied,
}: OptimizeMemoriesModalProps) {
  const toast = useToast();
  const [scope, setScope] = useState(initialScope);
  const [optimizing, setOptimizing] = useState(false);
  const [applying, setApplying] = useState(false);
  const [preview, setPreview] = useState<MemoryMaintenancePreviewResponse | null>(null);
  const [selectedActionIds, setSelectedActionIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (open) {
      setScope(initialScope);
      setPreview(null);
      setSelectedActionIds(new Set());
    }
  }, [open, initialScope]);

  const handleAnalyze = async () => {
    setOptimizing(true);
    try {
      const res = await api.previewMemoryOptimization(scope);
      setPreview(res);
      setSelectedActionIds(new Set(res.actions.map((a) => a.id)));
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to analyze memories'));
    } finally {
      setOptimizing(false);
    }
  };

  const toggleAction = (id: string) => {
    setSelectedActionIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleApply = async () => {
    if (!preview) return;
    const chosen: MemoryMaintenanceAction[] = preview.actions.filter((a) =>
      selectedActionIds.has(a.id)
    );
    if (chosen.length === 0) return;

    setApplying(true);
    try {
      const res = await api.applyMemoryOptimization(preview.scope, chosen);
      const parts: string[] = [];
      if (res.updated > 0) parts.push(`${res.updated} updated`);
      if (res.merged > 0) parts.push(`${res.merged} merged`);
      if (res.deleted > 0) parts.push(`${res.deleted} deleted`);
      if (res.skipped > 0) parts.push(`${res.skipped} skipped`);
      toast.success(
        parts.length > 0 ? `Optimization applied (${parts.join(', ')}).` : 'No changes applied.'
      );
      onClose();
      await onApplied();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to apply optimization'));
    } finally {
      setApplying(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={optimizing || applying ? () => {} : onClose}
      title="Optimize Memories"
      subtitle={
        preview
          ? `Scope: ${scopeLabel(preview.scope)} · ${preview.memoryCount} scanned · ${preview.model}${preview.effort ? ` (${preview.effort})` : ''} · ${preview.latencyMs}ms`
          : 'Deduplicate, tighten wording, and normalize FTS5 tags per scope with a diff before applying.'
      }
      size="xl"
      footer={
        preview ? (
          <>
            <button
              type="button"
              disabled={optimizing || applying}
              onClick={() => {
                setPreview(null);
                setSelectedActionIds(new Set());
              }}
              className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              Change Scope
            </button>
            <button
              type="button"
              disabled={optimizing || applying}
              onClick={() => void handleAnalyze()}
              className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              {optimizing ? 'Analyzing...' : 'Re-analyze'}
            </button>
            <button
              type="button"
              disabled={applying || optimizing || selectedActionIds.size === 0}
              onClick={() => void handleApply()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              {applying && <Loader2 className="h-4 w-4 animate-spin" />}
              {applying
                ? 'Applying...'
                : `Apply ${selectedActionIds.size} Change${selectedActionIds.size === 1 ? '' : 's'}`}
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              disabled={optimizing}
              onClick={onClose}
              className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={optimizing}
              onClick={() => void handleAnalyze()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              {optimizing ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Sparkles className="h-4 w-4" />
              )}
              {optimizing ? 'Analyzing...' : 'Analyze Memories'}
            </button>
          </>
        )
      }
    >
      {!preview ? (
        <div className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Scope to optimize
            </label>
            <select
              value={scope}
              disabled={optimizing}
              onChange={(e) => setScope(e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
            >
              <option value="global">Global (shared across chats)</option>
              {chats.map((c) => (
                <option key={c.jid} value={c.jid}>
                  {c.name || shortJid(c.jid)} ({c.chatType === 'group' ? 'Group' : 'DM'})
                </option>
              ))}
            </select>
            <p className="mt-1.5 text-xs text-slate-500">
              Runs strictly within one scope so chat-specific facts are never merged into Global.
            </p>
          </div>

          <div className="space-y-1.5 rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600">
            <div className="font-semibold text-slate-800">What this reviews:</div>
            <ul className="list-disc space-y-1 pl-4">
              <li>
                Merges exact or overlapping same-topic duplicates without losing concrete facts.
              </li>
              <li>Trims fluff and normalizes lowercase tags to improve FTS5 keyword recall.</li>
              <li>Flags strictly obsolete or redundant entries for removal.</li>
            </ul>
            <p className="pt-1 text-[11px] text-slate-500">
              Nothing is modified until you review and approve the proposed changes. Originals are
              saved in the activity log on apply. Configure the model & reasoning effort in{' '}
              <span className="font-medium text-slate-700">Settings → AI Models</span>.
            </p>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-700">
            {preview.summary}
          </div>

          {preview.actions.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-xl border border-emerald-100 bg-emerald-50/40 px-6 py-10 text-center">
              <CheckCircle2 className="mb-2 h-8 w-8 text-emerald-600" />
              <div className="text-sm font-semibold text-slate-900">Memories look clean</div>
              <p className="mt-1 text-xs text-slate-500">
                No merges, edits, or deletions are suggested for this scope.
              </p>
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between text-xs text-slate-600">
                <span>
                  {selectedActionIds.size} of {preview.actions.length} proposed change
                  {preview.actions.length === 1 ? '' : 's'} selected
                </span>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedActionIds(new Set(preview.actions.map((a) => a.id)))
                    }
                    className="font-medium text-emerald-700 hover:underline"
                  >
                    Select all
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedActionIds(new Set())}
                    className="font-medium text-slate-500 hover:underline"
                  >
                    Clear
                  </button>
                </div>
              </div>

              <div className="space-y-3">
                {preview.actions.map((action) => {
                  const checked = selectedActionIds.has(action.id);
                  const badgeClass =
                    action.type === 'delete'
                      ? 'bg-rose-50 text-rose-700 ring-rose-200'
                      : action.type === 'merge'
                        ? 'bg-amber-50 text-amber-800 ring-amber-200'
                        : 'bg-sky-50 text-sky-700 ring-sky-200';
                  const Icon =
                    action.type === 'delete'
                      ? Trash2
                      : action.type === 'merge'
                        ? GitMerge
                        : Edit3;

                  return (
                    <div
                      key={action.id}
                      className={`rounded-xl border p-4 transition ${
                        checked
                          ? 'border-slate-300 bg-white shadow-xs'
                          : 'border-slate-200 bg-slate-50/50 opacity-70'
                      }`}
                    >
                      <label className="flex cursor-pointer items-start gap-3">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleAction(action.id)}
                          className="mt-0.5 h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                        />
                        <div className="min-w-0 flex-1 space-y-2.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ring-1 ring-inset ${badgeClass}`}
                            >
                              <Icon className="h-3 w-3" />
                              {action.type}
                            </span>
                            <span className="font-mono text-[11px] text-slate-400">
                              {action.targetIds.map((id) => `#${id}`).join(', ')}
                            </span>
                            <span className="text-xs text-slate-600">{action.reason}</span>
                          </div>

                          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                            <div className="space-y-1.5 rounded-lg border border-slate-200 bg-slate-50 p-2.5">
                              <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                                Before
                              </div>
                              {action.originals.map((orig) => (
                                <div
                                  key={orig.id}
                                  className="rounded border border-slate-200/80 bg-white p-2 text-xs text-slate-700"
                                >
                                  <div className="whitespace-pre-wrap break-words">
                                    <span className="mr-1.5 font-mono text-[10px] text-slate-400">
                                      #{orig.id}
                                    </span>
                                    {orig.content}
                                  </div>
                                  {orig.tags && (
                                    <div className="mt-1 text-[10px] text-slate-400">
                                      Tags: {orig.tags}
                                    </div>
                                  )}
                                </div>
                              ))}
                            </div>

                            <div
                              className={`space-y-1.5 rounded-lg border p-2.5 ${
                                action.type === 'delete'
                                  ? 'border-rose-200 bg-rose-50/50'
                                  : 'border-emerald-200 bg-emerald-50/40'
                              }`}
                            >
                              <div className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                                <ArrowRight className="h-3 w-3" />
                                After
                              </div>
                              {action.type === 'delete' ? (
                                <div className="rounded border border-rose-200/80 bg-white/80 p-2 text-xs font-medium text-rose-700">
                                  Will be deleted
                                </div>
                              ) : (
                                <div className="rounded border border-emerald-200/80 bg-white p-2 text-xs text-slate-800">
                                  <div className="whitespace-pre-wrap break-words">
                                    {action.proposedContent}
                                  </div>
                                  {action.proposedTags && (
                                    <div className="mt-1 text-[10px] font-medium text-emerald-700">
                                      Tags: {action.proposedTags}
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>
                          </div>
                        </div>
                      </label>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      )}
    </Modal>
  );
}
