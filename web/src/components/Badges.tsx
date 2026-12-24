import type {
  ActivityLevel,
  ChatType,
  Recurrence,
  ReminderStatus,
  RuleMode,
  WaConnectionState,
} from '../types';

export function WaStateBadge({ state }: { state: WaConnectionState }) {
  const map: Record<WaConnectionState, { label: string; cls: string; dot: string }> = {
    open: {
      label: 'Connected',
      cls: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
      dot: 'bg-emerald-500',
    },
    qr: {
      label: 'Scan QR',
      cls: 'bg-amber-50 text-amber-700 ring-amber-200',
      dot: 'bg-amber-500 animate-pulse',
    },
    connecting: {
      label: 'Connecting',
      cls: 'bg-sky-50 text-sky-700 ring-sky-200',
      dot: 'bg-sky-500 animate-pulse',
    },
    disconnected: {
      label: 'Disconnected',
      cls: 'bg-slate-100 text-slate-700 ring-slate-200',
      dot: 'bg-slate-400',
    },
    logged_out: {
      label: 'Logged Out',
      cls: 'bg-rose-50 text-rose-700 ring-rose-200',
      dot: 'bg-rose-500',
    },
  };

  const info = map[state] ?? map.disconnected;
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset ${info.cls}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${info.dot}`} />
      {info.label}
    </span>
  );
}

export function ChatTypeBadge({ type }: { type: ChatType }) {
  return type === 'group' ? (
    <span className="inline-flex items-center rounded-md bg-indigo-50 px-1.5 py-0.5 text-[11px] font-medium text-indigo-700 ring-1 ring-inset ring-indigo-200">
      Group
    </span>
  ) : (
    <span className="inline-flex items-center rounded-md bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600 ring-1 ring-inset ring-slate-200">
      DM
    </span>
  );
}

export function RuleModeBadge({ mode }: { mode: RuleMode }) {
  const map: Record<RuleMode, string> = {
    inherit: 'bg-slate-100 text-slate-700 ring-slate-200',
    log: 'bg-sky-50 text-sky-700 ring-sky-200',
    silent: 'bg-slate-800 text-slate-100 ring-slate-700',
    notify: 'bg-amber-50 text-amber-800 ring-amber-200',
    confirm: 'bg-purple-50 text-purple-700 ring-purple-200',
  };
  const labelMap: Record<RuleMode, string> = {
    inherit: 'Inherit',
    log: 'Log Only',
    silent: 'Silent Delete',
    notify: 'Notify & Delete',
    confirm: 'Ask Confirm',
  };
  return (
    <span
      className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${map[mode]}`}
    >
      {labelMap[mode]}
    </span>
  );
}

export function ModActionBadge({ action }: { action: string }) {
  const normalized = action.toLowerCase();
  let cls = 'bg-slate-100 text-slate-700 ring-slate-200';
  if (normalized.includes('delete') || normalized === 'approved' || normalized === 'silent' || normalized === 'notify') {
    cls = 'bg-rose-50 text-rose-700 ring-rose-200';
  } else if (normalized.includes('pending') || normalized.includes('confirm') || normalized.includes('flag')) {
    cls = 'bg-amber-50 text-amber-800 ring-amber-200';
  } else if (normalized.includes('reject') || normalized.includes('kept') || normalized.includes('keep') || normalized.includes('cleared')) {
    cls = 'bg-emerald-50 text-emerald-700 ring-emerald-200';
  } else if (normalized.includes('error') || normalized.includes('fail')) {
    cls = 'bg-rose-100 text-rose-800 ring-rose-300';
  } else if (normalized.includes('log') || normalized.includes('expire')) {
    cls = 'bg-sky-50 text-sky-700 ring-sky-200';
  }

  return (
    <span
      className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium capitalize ring-1 ring-inset ${cls}`}
    >
      {action.replace(/_/g, ' ')}
    </span>
  );
}

export function ReminderStatusBadge({ status }: { status: ReminderStatus }) {
  const map: Record<ReminderStatus, string> = {
    pending: 'bg-amber-50 text-amber-800 ring-amber-200',
    sent: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
    cancelled: 'bg-slate-100 text-slate-600 ring-slate-200',
  };
  return (
    <span
      className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium capitalize ring-1 ring-inset ${map[status]}`}
    >
      {status}
    </span>
  );
}

export function RecurrenceBadge({ recurrence }: { recurrence: Recurrence }) {
  if (recurrence === 'none') return null;
  return (
    <span className="inline-flex items-center rounded-md bg-teal-50 px-1.5 py-0.5 text-[11px] font-medium capitalize text-teal-700 ring-1 ring-inset ring-teal-200">
      {recurrence}
    </span>
  );
}

export function ActivityLevelBadge({ level }: { level: ActivityLevel }) {
  const map: Record<ActivityLevel, string> = {
    info: 'bg-sky-50 text-sky-700 ring-sky-200',
    warn: 'bg-amber-50 text-amber-700 ring-amber-200',
    error: 'bg-rose-50 text-rose-700 ring-rose-200',
  };
  return (
    <span
      className={`inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ring-1 ring-inset ${map[level]}`}
    >
      {level}
    </span>
  );
}
