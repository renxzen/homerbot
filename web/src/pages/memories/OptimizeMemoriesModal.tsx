import { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Check,
  CheckCircle2,
  Edit3,
  GitMerge,
  Globe,
  Layers,
  Loader2,
  MessageSquare,
  Search,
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

interface ScopeOption {
  value: string;
  label: string;
  subLabel: string;
  count: number;
  kind: 'global' | 'group' | 'dm' | 'other';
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
  const [scopeSearch, setScopeSearch] = useState('');
  const [scopeCounts, setScopeCounts] = useState<Array<{ scope: string; count: number }>>([]);
  const [loadingScopes, setLoadingScopes] = useState(false);
  const [optimizing, setOptimizing] = useState(false);
  const [applying, setApplying] = useState(false);
  const [preview, setPreview] = useState<MemoryMaintenancePreviewResponse | null>(null);
  const [selectedActionIds, setSelectedActionIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (open) {
      setScope(initialScope || 'all');
      setScopeSearch('');
      setPreview(null);
      setSelectedActionIds(new Set());
      setLoadingScopes(true);
      api
        .getMemoryScopes()
        .then((res) => setScopeCounts(res.scopes))
        .catch(() => setScopeCounts([]))
        .finally(() => setLoadingScopes(false));
    }
  }, [open, initialScope]);

  const { totalMemories, nonEmptyScopeCount, scopeOptions } = useMemo(() => {
    const countMap = new Map<string, number>();
    let total = 0;
    for (const entry of scopeCounts) {
      countMap.set(entry.scope, entry.count);
      total += entry.count;
    }

    const seen = new Set<string>(['global']);
    const options: ScopeOption[] = [
      {
        value: 'global',
        label: 'Global',
        subLabel: 'Shared across chats',
        count: countMap.get('global') ?? 0,
        kind: 'global',
      },
    ];

    for (const c of chats) {
      seen.add(c.jid);
      options.push({
        value: c.jid,
        label: c.name || shortJid(c.jid),
        subLabel: c.chatType === 'group' ? 'Group' : 'DM',
        count: countMap.get(c.jid) ?? 0,
        kind: c.chatType,
      });
    }

    // Include any memory scopes that aren't in the discovered chats list
    for (const entry of scopeCounts) {
      if (seen.has(entry.scope)) continue;
      seen.add(entry.scope);
      options.push({
        value: entry.scope,
        label: scopeLabel(entry.scope),
        subLabel: entry.scope.endsWith('@g.us') ? 'Group' : 'Chat',
        count: entry.count,
        kind: 'other',
      });
    }

    // Keep Global first, then scopes with memories (highest count first), then alphabetical
    options.sort((a, b) => {
      if (a.value === 'global') return -1;
      if (b.value === 'global') return 1;
      if (a.count !== b.count) return b.count - a.count;
      return a.label.localeCompare(b.label);
    });

    return {
      totalMemories: total,
      nonEmptyScopeCount: scopeCounts.length,
      scopeOptions: options,
    };
  }, [chats, scopeCounts, scopeLabel]);

  const filteredScopeOptions = useMemo(() => {
    const q = scopeSearch.trim().toLowerCase();
    if (!q) return scopeOptions;
    return scopeOptions.filter(
      (opt) =>
        opt.label.toLowerCase().includes(q) ||
        opt.value.toLowerCase().includes(q) ||
        opt.subLabel.toLowerCase().includes(q)
    );
  }, [scopeOptions, scopeSearch]);

  const displayScopeLabel = (value: string) =>
    value === 'all' ? 'All Scopes' : scopeLabel(value);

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
          ? `Scope: ${displayScopeLabel(preview.scope)} · ${preview.memoryCount} scanned · ${preview.model}${preview.effort ? ` (${preview.effort})` : ''} · ${preview.latencyMs}ms`
          : 'Deduplicate, consolidate, and normalize FTS5 tags across one or all scopes with a diff before applying.'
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
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-medium text-slate-700">Scope to optimize</label>
              {loadingScopes && <Loader2 className="h-3.5 w-3.5 animate-spin text-slate-400" />}
            </div>

            {/* Pinned "All Scopes" option */}
            <button
              type="button"
              disabled={optimizing}
              onClick={() => setScope('all')}
              className={`flex w-full items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-left transition ${
                scope === 'all'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border-slate-200 bg-slate-50/70 text-slate-700 hover:bg-slate-100'
              }`}
            >
              <span className="flex min-w-0 items-center gap-2.5">
                <Layers className="h-4 w-4 shrink-0" />
                <span className="min-w-0">
                  <span className="block text-sm font-semibold">All Scopes</span>
                  <span className="block text-[11px] opacity-80">
                    Optimize every scope that has memories (each scope stays strictly isolated)
                  </span>
                </span>
              </span>
              <span className="flex shrink-0 items-center gap-2">
                <span className="rounded-full bg-white/80 px-2 py-0.5 text-[11px] font-medium text-slate-700 ring-1 ring-inset ring-slate-200">
                  {totalMemories} across {nonEmptyScopeCount}
                </span>
                {scope === 'all' && <Check className="h-4 w-4 shrink-0" />}
              </span>
            </button>

            {/* Bounded scrollable single-scope picker */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-2">
              {scopeOptions.length > 6 && (
                <div className="relative mb-2">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={scopeSearch}
                    disabled={optimizing}
                    onChange={(e) => setScopeSearch(e.target.value)}
                    placeholder="Filter chats or global..."
                    className="w-full rounded-lg border border-slate-200 bg-white py-1.5 pl-8 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                  />
                </div>
              )}

              <div className="max-h-56 space-y-1 overflow-y-auto pr-0.5">
                {filteredScopeOptions.length === 0 ? (
                  <p className="px-2 py-4 text-center text-xs text-slate-500">
                    No matching scopes.
                  </p>
                ) : (
                  filteredScopeOptions.map((opt) => {
                    const selected = scope === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        disabled={optimizing}
                        onClick={() => setScope(opt.value)}
                        className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition ${
                          selected
                            ? opt.kind === 'global'
                              ? 'bg-emerald-50 text-emerald-800'
                              : 'bg-indigo-50 text-indigo-800'
                            : 'text-slate-700 hover:bg-slate-100'
                        } ${opt.count === 0 && !selected ? 'opacity-60' : ''}`}
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          {opt.kind === 'global' ? (
                            <Globe className="h-3.5 w-3.5 shrink-0" />
                          ) : (
                            <MessageSquare className="h-3.5 w-3.5 shrink-0" />
                          )}
                          <span className="truncate font-medium">{opt.label}</span>
                          <span className="shrink-0 text-[10px] uppercase opacity-70">
                            {opt.subLabel}
                          </span>
                        </span>
                        <span className="flex shrink-0 items-center gap-1.5">
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                              opt.count > 0
                                ? 'bg-slate-200/80 text-slate-700'
                                : 'text-slate-400'
                            }`}
                          >
                            {opt.count}
                          </span>
                          {selected && <Check className="h-3.5 w-3.5 shrink-0" />}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </div>

            <p className="text-xs text-slate-500">
              Each scope is analyzed independently so chat-specific facts are never merged across
              chats or into Global.
            </p>
          </div>

          <div className="space-y-1.5 rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600">
            <div className="font-semibold text-slate-800">What this reviews:</div>
            <ul className="list-disc space-y-1 pl-4">
              <li>
                Consolidates &amp; merges memories about the same person, entity, or topic without
                losing concrete facts.
              </li>
              <li>Trims fluff and normalizes lowercase tags to improve FTS5 keyword recall.</li>
              <li>Flags strictly obsolete or redundant entries for removal.</li>
            </ul>
            <p className="pt-1 text-[11px] text-slate-500">
              Nothing is modified until you review and approve the proposed changes. Originals are
              saved in the activity log on apply. Configure the model &amp; reasoning effort in{' '}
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
                No merges, edits, or deletions are suggested for{' '}
                {preview.scope === 'all' ? 'any scope' : 'this scope'}.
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
                            {preview.scope === 'all' && (
                              <span
                                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium ring-1 ring-inset ${
                                  action.scope === 'global'
                                    ? 'bg-emerald-50 text-emerald-700 ring-emerald-200'
                                    : 'bg-indigo-50 text-indigo-700 ring-indigo-200'
                                }`}
                              >
                                {action.scope === 'global' ? (
                                  <Globe className="h-2.5 w-2.5" />
                                ) : (
                                  <MessageSquare className="h-2.5 w-2.5" />
                                )}
                                {scopeLabel(action.scope)}
                              </span>
                            )}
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
