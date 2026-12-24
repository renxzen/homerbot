import { ScrollText } from 'lucide-react';
import { formatShortTimeInTz, shortJid } from '../../lib/format';
import type { ModerationLogRecord } from '../../types';
import { ModActionBadge } from '../../components/Badges';
import { EmptyState } from '../../components/EmptyState';

interface ModerationLogsTabProps {
  logs: ModerationLogRecord[];
  defaultTimezone: string;
  chatName: (jid: string | null) => string;
}

export function ModerationLogsTab({
  logs,
  defaultTimezone,
  chatName,
}: ModerationLogsTabProps) {
  if (logs.length === 0) {
    return (
      <EmptyState
        icon={ScrollText}
        title="No moderation events"
        description="Triggered rules, deletions, confirmations, and rejections will appear here."
      />
    );
  }

  return (
    <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs">
      <div className="overflow-x-auto">
        <table className="min-w-full divide-y divide-slate-100 text-left text-xs">
          <thead className="bg-slate-50/80 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            <tr>
              <th className="px-4 py-3">Timestamp</th>
              <th className="px-4 py-3">Action</th>
              <th className="px-4 py-3">Chat / Sender</th>
              <th className="px-4 py-3">Pattern</th>
              <th className="px-4 py-3">Snippet</th>
              <th className="px-4 py-3">Resolved By</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {logs.map((log) => (
              <tr key={log.id} className="transition hover:bg-slate-50/60">
                <td className="whitespace-nowrap px-4 py-3 text-slate-500">
                  {formatShortTimeInTz(log.createdAtMs, defaultTimezone)}
                </td>
                <td className="whitespace-nowrap px-4 py-3">
                  <ModActionBadge action={log.action} />
                </td>
                <td className="px-4 py-3">
                  <div className="font-medium text-slate-800">{chatName(log.chatJid)}</div>
                  <div className="text-[11px] text-slate-500">
                    {log.senderName || shortJid(log.senderJid)}
                  </div>
                </td>
                <td className="px-4 py-3">
                  <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-700">
                    {log.matchedPattern}
                  </code>
                </td>
                <td className="max-w-xs break-words px-4 py-3 text-slate-700">
                  {log.snippet || '—'}
                  {log.error && (
                    <div className="mt-1 text-[11px] text-rose-600">{log.error}</div>
                  )}
                </td>
                <td className="whitespace-nowrap px-4 py-3 text-slate-500">
                  {log.resolvedBy ? shortJid(log.resolvedBy) : '—'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
