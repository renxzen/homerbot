import React, { useState } from 'react';
import {
  LayoutDashboard,
  MessageCircle,
  MessageSquare,
  Brain,
  ListTodo,
  Bell,
  ShieldAlert,
  Settings,
  LogOut,
  Menu,
  X,
  Bot,
} from 'lucide-react';
import type { AuthUser, WaConnectionState } from '../types';

export type RoutePath =
  | '/'
  | '/chat'
  | '/chats'
  | '/memories'
  | '/lists'
  | '/reminders'
  | '/moderation'
  | '/settings';

interface NavItem {
  path: RoutePath;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: number;
}

interface LayoutProps {
  currentPath: RoutePath;
  onNavigate: (path: RoutePath) => void;
  user: AuthUser;
  onLogout: () => void;
  waState: WaConnectionState;
  waPhone?: string | null;
  pendingDeletions: number;
  children: React.ReactNode;
}

const pageTitles: Record<RoutePath, { title: string; subtitle: string }> = {
  '/': {
    title: 'Overview',
    subtitle: 'WhatsApp connection, live metrics & recent activity',
  },
  '/chat': {
    title: 'Bot Chat',
    subtitle: 'Talk to HomerBOT directly with tool calling, memories & vision',
  },
  '/chats': {
    title: 'Chats & Groups',
    subtitle: 'Configure response modes, moderation & per-group admins',
  },
  '/memories': {
    title: 'Memories',
    subtitle: 'Searchable long-term facts scoped globally or per chat',
  },
  '/lists': {
    title: 'Lists',
    subtitle: 'Shared checklists & to-do lists scoped globally or per chat',
  },
  '/reminders': {
    title: 'Reminders',
    subtitle: 'Scheduled & recurring WhatsApp notifications',
  },
  '/moderation': {
    title: 'Moderation',
    subtitle: 'Filtering rules, pending deletion approvals & audit log',
  },
  '/settings': {
    title: 'Settings',
    subtitle: 'OpenRouter models, bot behavior, defaults & security',
  },
};

export function Layout({
  currentPath,
  onNavigate,
  user,
  onLogout,
  waState,
  waPhone,
  pendingDeletions,
  children,
}: LayoutProps) {
  const [drawerOpen, setDrawerOpen] = useState(false);

  const navItems: NavItem[] = [
    { path: '/', label: 'Overview', icon: LayoutDashboard },
    { path: '/chat', label: 'Chat', icon: MessageCircle },
    { path: '/chats', label: 'Chats', icon: MessageSquare },
    { path: '/memories', label: 'Memories', icon: Brain },
    { path: '/lists', label: 'Lists', icon: ListTodo },
    { path: '/reminders', label: 'Reminders', icon: Bell },
    {
      path: '/moderation',
      label: 'Moderation',
      icon: ShieldAlert,
      badge: pendingDeletions > 0 ? pendingDeletions : undefined,
    },
    { path: '/settings', label: 'Settings', icon: Settings },
  ];

  const handleNavClick = (path: RoutePath) => {
    onNavigate(path);
    setDrawerOpen(false);
  };

  const stateDot =
    waState === 'open'
      ? 'bg-emerald-400'
      : waState === 'qr' || waState === 'connecting'
        ? 'bg-amber-400 animate-pulse'
        : 'bg-rose-400';

  const stateText =
    waState === 'open'
      ? waPhone || 'Connected'
      : waState === 'qr'
        ? 'Awaiting QR scan'
        : waState === 'connecting'
          ? 'Connecting...'
          : waState === 'logged_out'
            ? 'Logged out'
            : 'Disconnected';

  const sidebarContent = (
    <div className="flex h-full flex-col bg-slate-900 text-slate-300">
      {/* Brand */}
      <div className="flex h-16 items-center justify-between border-b border-slate-800/80 px-5">
        <button
          type="button"
          onClick={() => handleNavClick('/')}
          className="flex items-center gap-2.5 text-left"
        >
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500 text-slate-950 shadow-sm shadow-emerald-500/30">
            <Bot className="h-5 w-5" />
          </div>
          <div>
            <div className="text-sm font-bold tracking-tight text-white">HomerBOT</div>
            <div className="text-[10px] font-medium uppercase tracking-wider text-slate-400">
              Control Panel
            </div>
          </div>
        </button>
        <button
          type="button"
          onClick={() => setDrawerOpen(false)}
          className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white lg:hidden"
          aria-label="Close navigation"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* Navigation */}
      <nav className="sidebar-scroll flex-1 space-y-1 overflow-y-auto px-3 py-4">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = currentPath === item.path;
          return (
            <button
              key={item.path}
              type="button"
              onClick={() => handleNavClick(item.path)}
              className={`group flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-sm font-medium transition ${
                active
                  ? 'bg-emerald-500/15 text-emerald-400 ring-1 ring-inset ring-emerald-500/20'
                  : 'text-slate-300 hover:bg-slate-800/70 hover:text-white'
              }`}
            >
              <span className="flex items-center gap-3">
                <Icon
                  className={`h-4 w-4 ${
                    active ? 'text-emerald-400' : 'text-slate-400 group-hover:text-slate-200'
                  }`}
                />
                {item.label}
              </span>
              {item.badge !== undefined && (
                <span className="inline-flex min-w-5 items-center justify-center rounded-full bg-amber-500 px-1.5 py-0.5 text-[11px] font-semibold text-slate-950">
                  {item.badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Connection status + User footer */}
      <div className="space-y-3 border-t border-slate-800/80 p-3">
        <button
          type="button"
          onClick={() => handleNavClick('/')}
          className="flex w-full items-center gap-2.5 rounded-lg bg-slate-800/70 px-3 py-2 text-left transition hover:bg-slate-800"
        >
          <span className={`h-2 w-2 shrink-0 rounded-full ${stateDot}`} />
          <div className="min-w-0 flex-1">
            <div className="text-[11px] font-medium uppercase tracking-wide text-slate-400">
              WhatsApp
            </div>
            <div className="truncate text-xs font-medium text-slate-100">{stateText}</div>
          </div>
        </button>

        <div className="flex items-center justify-between gap-2 px-1">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-800 text-xs font-semibold uppercase text-emerald-400 ring-1 ring-slate-700">
              {user.username.slice(0, 2)}
            </div>
            <div className="min-w-0">
              <div className="truncate text-xs font-medium text-white">{user.username}</div>
              <div className="text-[11px] text-slate-400">Administrator</div>
            </div>
          </div>
          <button
            type="button"
            onClick={onLogout}
            title="Sign out"
            className="rounded-lg p-2 text-slate-400 transition hover:bg-slate-800 hover:text-rose-400"
            aria-label="Sign out"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );

  const meta = pageTitles[currentPath];

  return (
    <div className="flex h-full overflow-hidden bg-slate-50">
      {/* Desktop Sidebar */}
      <aside className="hidden w-64 shrink-0 lg:block">{sidebarContent}</aside>

      {/* Mobile Drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden" role="dialog" aria-modal="true">
          <div
            className="fixed inset-0 bg-slate-950/60 backdrop-blur-[1px]"
            onClick={() => setDrawerOpen(false)}
          />
          <aside className="relative z-10 h-full w-64 max-w-[82vw] shadow-2xl">
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <header className="sticky top-0 z-30 flex h-16 shrink-0 items-center justify-between gap-4 border-b border-slate-200 bg-white/90 px-4 backdrop-blur sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 lg:hidden"
              aria-label="Open menu"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="min-w-0">
              <h1 className="truncate text-base font-semibold text-slate-900 sm:text-lg">
                {meta.title}
              </h1>
              <p className="hidden truncate text-xs text-slate-500 sm:block">
                {meta.subtitle}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span className="hidden items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-600 sm:inline-flex">
              <span className={`h-2 w-2 rounded-full ${stateDot}`} />
              {waState === 'open' ? 'WA Online' : waState === 'qr' ? 'QR Ready' : waState}
            </span>
          </div>
        </header>

        <main className="flex-1 overflow-y-auto px-4 py-5 sm:px-6 sm:py-6 lg:px-8">
          <div className="mx-auto max-w-7xl animate-fade-in">{children}</div>
        </main>
      </div>
    </div>
  );
}
