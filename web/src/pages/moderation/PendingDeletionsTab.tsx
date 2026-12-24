import { Check, Clock, ShieldCheck, X } from 'lucide-react';
import { formatCountdown, formatShortTimeInTz, shortJid } from '../../lib/format';
import type { PendingDeletionRecord } from '../../types';
import { EmptyState } from '../../components/EmptyState';

interface PendingDeletionsTabProps {
  pending: PendingDeletionRecord[];
  nowMs: number;
  defaultTimezone: string;
  resolvingId: number | null;
  chatName: (jid: string | null) => string;
  onResolve: (item: PendingDeletionRecord, decision: 'approve' | 'reject') => void;
}

export function PendingDeletionsTab({
  pending,
  nowMs,
  defaultTimezone,
  resolvingId,
  chatName,
  onResolve,
}: PendingDeletionsTabProps) {
  if (pending.length === 0) {
    return (
      <EmptyState
        icon={ShieldCheck}
        title="All clear!"
        description="No flagged messages are currently awaiting deletion approval."
      />
    );
  }

  return (
    <div className="space-y-3">
      {pending.map((item) => {
        const expired = item.expiresAtMs <= nowMs;
        const isBusy = resolvingId === item.id;
        return (
          <div
            key={item.id}
            className="flex flex-col gap-4 rounded-2xl border border-amber-200 bg-white p-5 shadow-xs sm:flex-row sm:items-start sm:justify-between"
          >
            <div className="min-w-0 flex-1 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-medium text-indigo-700 ring-1 ring-inset ring-indigo-200">
                  {chatName(item.chatJid)}
                </span>
                <span className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-[11px] text-slate-700">
                  matched: {item.matchedPattern}
                </span>
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                    expired ? 'bg-rose-50 text-rose-700' : 'bg-amber-50 text-amber-800'
                  }`}
                >
                  <Clock className="h-3 w-3" />
                  {formatCountdown(item.expiresAtMs, nowMs)}
                </span>
              </div>

              <blockquote className="break-words rounded-xl border-l-4 border-amber-400 bg-amber-50/40 px-3.5 py-2.5 text-sm text-slate-800">
                {item.targetSnippet || (
                  <span className="italic text-slate-400">(no text preview)</span>
                )}
              </blockquote>

              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                <span>
                  Sender:{' '}
                  <span className="font-mono text-slate-700">
                    {shortJid(item.targetSenderJid)}
                  </span>
                </span>
                <span>Flagged at {formatShortTimeInTz(item.createdAtMs, defaultTimezone)}</span>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2 sm:flex-col sm:items-stretch">
              <button
                type="button"
                disabled={isBusy}
                onClick={() => onResolve(item, 'approve')}
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-rose-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-rose-700 disabled:opacity-50"
              >
                <Check className="h-3.5 w-3.5" />
                Approve & Delete
              </button>
              <button
                type="button"
                disabled={isBusy}
                onClick={() => onResolve(item, 'reject')}
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
              >
                <X className="h-3.5 w-3.5" />
                Keep
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
