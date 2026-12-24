import React, { useCallback, useEffect, useState } from 'react';
import {
  RefreshCw,
  QrCode,
  Smartphone,
  LogOut,
  MessageSquare,
  Brain,
  Bell,
  ShieldAlert,
  Clock,
  Activity,
  Copy,
  Check,
  Wifi,
  AlertTriangle,
} from 'lucide-react';
import { api } from '../lib/api';
import { formatRelativeTime, formatShortTimeInTz, formatUptime } from '../lib/format';
import type { ActivityLogRecord, StatusResponse, WaQrResponse } from '../types';
import { ActivityLevelBadge, WaStateBadge } from '../components/Badges';
import { ConfirmDialog } from '../components/Modal';
import { useToast } from '../components/Toast';
import type { RoutePath } from '../components/Layout';

interface OverviewPageProps {
  onStatusUpdate: (status: StatusResponse) => void;
  onNavigate: (path: RoutePath) => void;
}

export function OverviewPage({ onStatusUpdate, onNavigate }: OverviewPageProps) {
  const toast = useToast();
  const [status, setStatus] = useState<StatusResponse | null>(null);
  const [qr, setQr] = useState<WaQrResponse | null>(null);
  const [activity, setActivity] = useState<ActivityLogRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Pairing state
  const [phoneNumber, setPhoneNumber] = useState('');
  const [pairingCode, setPairingCode] = useState<string | null>(null);
  const [pairingLoading, setPairingLoading] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);

  // Disconnect confirm
  const [confirmLogoutOpen, setConfirmLogoutOpen] = useState(false);
  const [loggingOutWa, setLoggingOutWa] = useState(false);

  const loadAll = useCallback(
    async (quiet = false) => {
      if (!quiet) setRefreshing(true);
      try {
        const [st, act] = await Promise.all([
          api.getStatus(),
          api.getActivity({ limit: 25 }),
        ]);
        setStatus(st);
        onStatusUpdate(st);
        setActivity(act.logs);

        if (st.wa.state === 'qr' || st.wa.state === 'connecting' || st.wa.state === 'disconnected' || st.wa.state === 'logged_out') {
          const qrRes = await api.getWaQr();
          setQr(qrRes);
        } else {
          setQr(null);
        }
      } catch (err) {
        if (!quiet) {
          toast.error(err instanceof Error ? err.message : 'Failed to load dashboard status');
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [onStatusUpdate, toast]
  );

  useEffect(() => {
    void loadAll(true);
  }, [loadAll]);

  // Poll every 3s while in qr or connecting state; every 15s otherwise
  useEffect(() => {
    const waState = status?.wa.state;
    const isTransitioning = waState === 'qr' || waState === 'connecting';
    const intervalMs = isTransitioning ? 3000 : 15000;

    const timer = window.setInterval(async () => {
      try {
        if (isTransitioning) {
          const [st, qrRes] = await Promise.all([api.getStatus(), api.getWaQr()]);
          setStatus(st);
          onStatusUpdate(st);
          setQr(qrRes);
          if (st.wa.state === 'open') {
            setPairingCode(null);
            toast.success('WhatsApp connected!');
            const act = await api.getActivity({ limit: 25 });
            setActivity(act.logs);
          }
        } else {
          const [st, act] = await Promise.all([
            api.getStatus(),
            api.getActivity({ limit: 25 }),
          ]);
          setStatus(st);
          onStatusUpdate(st);
          setActivity(act.logs);
        }
      } catch {
        // Ignore silent background poll failures
      }
    }, intervalMs);

    return () => window.clearInterval(timer);
  }, [status?.wa.state, onStatusUpdate, toast]);

  const handleRequestPairCode = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = phoneNumber.replace(/[^\d]/g, '');
    if (cleaned.length < 7) {
      toast.error('Enter a valid phone number with country code (digits only).');
      return;
    }
    setPairingLoading(true);
    try {
      const res = await api.pairWa(cleaned);
      setPairingCode(res.pairingCode);
      toast.success('Pairing code generated. Enter it in WhatsApp Linked Devices.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to request pairing code');
    } finally {
      setPairingLoading(false);
    }
  };

  const handleCopyCode = async () => {
    if (!pairingCode) return;
    try {
      await navigator.clipboard.writeText(pairingCode);
      setCopiedCode(true);
      window.setTimeout(() => setCopiedCode(false), 2000);
    } catch {
      toast.error('Could not copy code');
    }
  };

  const handleWaLogout = async () => {
    setLoggingOutWa(true);
    try {
      await api.logoutWa();
      setPairingCode(null);
      setConfirmLogoutOpen(false);
      toast.success('WhatsApp session disconnected. Ready to re-pair.');
      await loadAll(true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to disconnect WhatsApp');
    } finally {
      setLoggingOutWa(false);
    }
  };

  if (loading && !status) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 7 }).map((_, i) => (
            <div key={i} className="h-24 animate-pulse rounded-xl border border-slate-200 bg-white" />
          ))}
        </div>
        <div className="h-64 animate-pulse rounded-xl border border-slate-200 bg-white" />
      </div>
    );
  }

  const wa = status?.wa;
  const stats = status?.stats;
  const tz = status?.timezone || 'America/Lima';

  const statCards: {
    label: string;
    value: string | number;
    sub?: string;
    icon: React.ComponentType<{ className?: string }>;
    iconCls: string;
    onClick?: () => void;
    highlight?: boolean;
  }[] = [
    {
      label: 'Enabled Chats',
      value: stats?.enabledChats ?? 0,
      sub: `${stats?.totalChats ?? 0} total discovered`,
      icon: MessageSquare,
      iconCls: 'bg-emerald-50 text-emerald-600',
      onClick: () => onNavigate('/chats'),
    },
    {
      label: 'Memories',
      value: stats?.memories ?? 0,
      sub: 'Global & chat-scoped',
      icon: Brain,
      iconCls: 'bg-indigo-50 text-indigo-600',
      onClick: () => onNavigate('/memories'),
    },
    {
      label: 'Pending Reminders',
      value: stats?.pendingReminders ?? 0,
      sub: `Timezone: ${tz}`,
      icon: Bell,
      iconCls: 'bg-sky-50 text-sky-600',
      onClick: () => onNavigate('/reminders'),
    },
    {
      label: 'Pending Deletions',
      value: stats?.pendingDeletions ?? 0,
      sub: (stats?.pendingDeletions ?? 0) > 0 ? 'Needs your review' : 'Queue clear',
      icon: ShieldAlert,
      iconCls:
        (stats?.pendingDeletions ?? 0) > 0
          ? 'bg-amber-100 text-amber-700'
          : 'bg-slate-100 text-slate-600',
      onClick: () => onNavigate('/moderation'),
      highlight: (stats?.pendingDeletions ?? 0) > 0,
    },
    {
      label: 'Mod Hits (24h)',
      value: stats?.moderationHits24h ?? 0,
      sub: 'Rules triggered today',
      icon: AlertTriangle,
      iconCls: 'bg-rose-50 text-rose-600',
      onClick: () => onNavigate('/moderation'),
    },
    {
      label: 'Uptime',
      value: formatUptime(status?.uptimeSec ?? 0),
      sub: 'Process runtime',
      icon: Clock,
      iconCls: 'bg-slate-100 text-slate-600',
    },
  ];

  return (
    <div className="space-y-6">
      {/* WA Connection Hero Card */}
      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 px-5 py-4 sm:px-6">
          <div className="flex items-center gap-3">
            <div
              className={`flex h-10 w-10 items-center justify-center rounded-xl ${
                wa?.state === 'open'
                  ? 'bg-emerald-50 text-emerald-600'
                  : 'bg-amber-50 text-amber-600'
              }`}
            >
              <Wifi className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-semibold text-slate-900 sm:text-base">
                  WhatsApp Connection
                </h2>
                {wa && <WaStateBadge state={wa.state} />}
              </div>
              <p className="mt-0.5 text-xs text-slate-500">
                {wa?.state === 'open' ? (
                  <>
                    Linked as{' '}
                    <span className="font-medium text-slate-700">
                      {wa.connectedName || 'Bot'}
                    </span>
                    {wa.connectedPhone && (
                      <span className="font-mono text-slate-600"> · {wa.connectedPhone}</span>
                    )}
                  </>
                ) : wa?.lastDisconnectReason ? (
                  <>Last disconnect: {wa.lastDisconnectReason}</>
                ) : (
                  'Scan the QR code or use an 8-digit pairing code to link WhatsApp'
                )}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void loadAll(false)}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            <button
              type="button"
              onClick={() => setConfirmLogoutOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-medium text-rose-700 transition hover:bg-rose-100"
            >
              <LogOut className="h-3.5 w-3.5" />
              Disconnect / Re-pair
            </button>
          </div>
        </div>

        {/* Pairing panel when not connected */}
        {wa?.state !== 'open' && (
          <div className="grid grid-cols-1 gap-6 p-5 sm:p-6 md:grid-cols-2">
            {/* QR Code */}
            <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 bg-slate-50/70 p-6 text-center">
              <div className="mb-3 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
                <QrCode className="h-4 w-4 text-slate-400" />
                QR Code Pairing
                {(wa?.state === 'qr' || wa?.state === 'connecting') && (
                  <span className="ml-1 inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-medium normal-case text-emerald-700">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
                    Auto-refreshing
                  </span>
                )}
              </div>

              {qr?.qrDataUrl ? (
                <div className="keep-light rounded-xl border border-slate-200 bg-white p-3 shadow-xs">
                  <img
                    src={qr.qrDataUrl}
                    alt="WhatsApp QR pairing code"
                    className="h-52 w-52 object-contain"
                  />
                </div>
              ) : (
                <div className="flex h-52 w-52 flex-col items-center justify-center rounded-xl border border-slate-200 bg-white p-4 text-slate-400">
                  <QrCode className="mb-2 h-10 w-10 opacity-40" />
                  <p className="text-xs">
                    {wa?.state === 'connecting'
                      ? 'Waiting for QR code...'
                      : 'No active QR code yet.'}
                  </p>
                </div>
              )}
              <p className="mt-3 max-w-xs text-xs text-slate-500">
                Open WhatsApp → Linked Devices → Link a Device, and scan this code.
              </p>
            </div>

            {/* 8-digit phone pairing code */}
            <div className="flex flex-col justify-center rounded-xl border border-slate-200 bg-white p-6">
              <div className="mb-1 flex items-center gap-2 text-sm font-semibold text-slate-900">
                <Smartphone className="h-4 w-4 text-emerald-600" />
                Pair with Phone Number
              </div>
              <p className="mb-4 text-xs leading-relaxed text-slate-500">
                Prefer not to scan a QR? Enter the bot phone number including country code (e.g.,{' '}
                <span className="font-mono text-slate-700">51999888777</span>) to receive an 8-digit
                pairing code.
              </p>

              <form onSubmit={handleRequestPairCode} className="space-y-3">
                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    type="tel"
                    value={phoneNumber}
                    onChange={(e) => setPhoneNumber(e.target.value)}
                    placeholder="e.g. 51999888777"
                    className="flex-1 rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                  />
                  <button
                    type="submit"
                    disabled={pairingLoading}
                    className="inline-flex shrink-0 items-center justify-center rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white transition hover:bg-slate-800 disabled:opacity-50"
                  >
                    {pairingLoading ? 'Generating...' : 'Get Code'}
                  </button>
                </div>
              </form>

              {pairingCode && (
                <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50/70 p-4">
                  <div className="text-[11px] font-medium uppercase tracking-wide text-emerald-700">
                    Your 8-digit Pairing Code
                  </div>
                  <div className="mt-1.5 flex items-center justify-between gap-2">
                    <span className="font-mono text-2xl font-bold tracking-[0.2em] text-emerald-950">
                      {pairingCode}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopyCode()}
                      className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-white px-2.5 py-1.5 text-xs font-medium text-emerald-700 hover:bg-emerald-50"
                    >
                      {copiedCode ? (
                        <>
                          <Check className="h-3.5 w-3.5" /> Copied
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" /> Copy
                        </>
                      )}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </section>

      {/* Stat Cards */}
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        {statCards.map((card) => {
          const Icon = card.icon;
          const Tag = card.onClick ? 'button' : 'div';
          return (
            <Tag
              key={card.label}
              type={card.onClick ? 'button' : undefined}
              onClick={card.onClick}
              className={`flex flex-col justify-between rounded-xl border bg-white p-4 text-left shadow-xs transition ${
                card.highlight
                  ? 'border-amber-300 ring-1 ring-amber-200'
                  : 'border-slate-200'
              } ${card.onClick ? 'hover:border-slate-300 hover:shadow-sm' : ''}`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-500">{card.label}</span>
                <span className={`flex h-7 w-7 items-center justify-center rounded-lg ${card.iconCls}`}>
                  <Icon className="h-4 w-4" />
                </span>
              </div>
              <div className="mt-3">
                <div className="text-2xl font-bold tracking-tight text-slate-900">
                  {card.value}
                </div>
                {card.sub && (
                  <div className="mt-0.5 truncate text-[11px] text-slate-500">{card.sub}</div>
                )}
              </div>
            </Tag>
          );
        })}
      </section>

      {/* Activity Feed */}
      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs">
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4 sm:px-6">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-slate-400" />
            <h2 className="text-sm font-semibold text-slate-900">Recent Activity</h2>
          </div>
          <span className="text-xs text-slate-500">Latest {activity.length} events</span>
        </div>

        {activity.length === 0 ? (
          <div className="px-6 py-12 text-center text-sm text-slate-500">
            No activity logged yet. Events will appear here once the bot runs.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {activity.map((item) => (
              <div
                key={item.id}
                className="flex flex-col gap-1.5 px-5 py-3 transition hover:bg-slate-50/70 sm:flex-row sm:items-center sm:justify-between sm:gap-4 sm:px-6"
              >
                <div className="flex min-w-0 items-start gap-2.5">
                  <div className="mt-0.5 shrink-0">
                    <ActivityLevelBadge level={item.level} />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm text-slate-800 break-words">{item.summary}</p>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500">
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600">
                        {item.category}
                      </span>
                      {item.chatJid && (
                        <span className="font-mono text-slate-400">{item.chatJid}</span>
                      )}
                    </div>
                  </div>
                </div>
                <div className="shrink-0 text-right text-[11px] text-slate-400 sm:pl-4">
                  <div className="font-medium text-slate-500">
                    {formatRelativeTime(item.createdAtMs)}
                  </div>
                  <div>{formatShortTimeInTz(item.createdAtMs, tz)}</div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <ConfirmDialog
        open={confirmLogoutOpen}
        onClose={() => setConfirmLogoutOpen(false)}
        onConfirm={handleWaLogout}
        title="Disconnect WhatsApp Session?"
        description="This will log out the current WhatsApp session and clear auth credentials so you can scan a new QR code or pair a different phone number."
        confirmLabel="Disconnect & Re-pair"
        variant="danger"
        loading={loggingOutWa}
      />
    </div>
  );
}
