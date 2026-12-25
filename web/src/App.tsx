import { useCallback, useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { api, setOnUnauthorized } from './lib/api';
import type { AuthUser, StatusResponse, WaConnectionState } from './types';
import { Layout, type RoutePath } from './components/Layout';
import { ToastProvider, useToast } from './components/Toast';
import { LoginPage } from './pages/LoginPage';
import { OverviewPage } from './pages/OverviewPage';
import { ChatPage } from './pages/ChatPage';
import { ChatsPage } from './pages/ChatsPage';
import { MemoriesPage } from './pages/MemoriesPage';
import { ListsPage } from './pages/ListsPage';
import { RemindersPage } from './pages/RemindersPage';
import { ModerationPage } from './pages/ModerationPage';
import { SettingsPage } from './pages/SettingsPage';

const VALID_PATHS: RoutePath[] = [
  '/',
  '/chat',
  '/chats',
  '/memories',
  '/lists',
  '/reminders',
  '/moderation',
  '/settings',
];

function normalizePath(pathname: string): RoutePath {
  const clean = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  return VALID_PATHS.includes(clean as RoutePath) ? (clean as RoutePath) : '/';
}

function AppShell() {
  const toast = useToast();
  const [authChecking, setAuthChecking] = useState(true);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [path, setPath] = useState<RoutePath>(() => normalizePath(window.location.pathname));

  const [waState, setWaState] = useState<WaConnectionState>('disconnected');
  const [waPhone, setWaPhone] = useState<string | null>(null);
  const [pendingDeletions, setPendingDeletions] = useState(0);
  const [timezone, setTimezone] = useState('America/Lima');

  const navigate = useCallback((next: RoutePath) => {
    setPath(next);
    if (window.location.pathname !== next) {
      window.history.pushState({}, '', next);
    }
  }, []);

  useEffect(() => {
    const onPopState = () => {
      setPath(normalizePath(window.location.pathname));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    setOnUnauthorized(() => {
      setUser(null);
      toast.info('Session expired. Please sign in again.');
    });
    return () => setOnUnauthorized(null);
  }, [toast]);

  const applyStatus = useCallback((st: StatusResponse) => {
    setWaState(st.wa.state);
    setWaPhone(st.wa.connectedPhone);
    setPendingDeletions(st.stats.pendingDeletions);
    if (st.timezone) setTimezone(st.timezone);
  }, []);

  useEffect(() => {
    api
      .me()
      .then((res) => {
        if (res.authenticated && res.user) {
          setUser(res.user);
        } else {
          setUser(null);
        }
      })
      .catch(() => setUser(null))
      .finally(() => setAuthChecking(false));
  }, []);

  // Fetch lightweight status summary when authenticated & periodically
  useEffect(() => {
    if (!user) return;
    const syncStatus = () => {
      api
        .getStatus()
        .then(applyStatus)
        .catch(() => {});
    };
    syncStatus();
    const timer = window.setInterval(syncStatus, 20_000);
    return () => window.clearInterval(timer);
  }, [user, applyStatus]);

  const handleLogout = async () => {
    try {
      await api.logout();
    } catch {
      // Clear local state regardless
    }
    setUser(null);
    navigate('/');
  };

  if (authChecking) {
    return (
      <div className="flex h-full items-center justify-center bg-slate-950 text-slate-300">
        <div className="flex items-center gap-2.5 text-sm">
          <Loader2 className="h-5 w-5 animate-spin text-emerald-400" />
          Loading control panel...
        </div>
      </div>
    );
  }

  if (!user) {
    return <LoginPage onSuccess={(u) => setUser(u)} />;
  }

  let page;
  switch (path) {
    case '/chat':
      page = <ChatPage defaultTimezone={timezone} />;
      break;
    case '/chats':
      page = <ChatsPage />;
      break;
    case '/memories':
      page = <MemoriesPage defaultTimezone={timezone} />;
      break;
    case '/lists':
      page = <ListsPage defaultTimezone={timezone} />;
      break;
    case '/reminders':
      page = <RemindersPage defaultTimezone={timezone} />;
      break;
    case '/moderation':
      page = (
        <ModerationPage
          defaultTimezone={timezone}
          onPendingCountChange={setPendingDeletions}
        />
      );
      break;
    case '/settings':
      page = <SettingsPage onTimezoneChange={setTimezone} />;
      break;
    case '/':
    default:
      page = <OverviewPage onStatusUpdate={applyStatus} onNavigate={navigate} />;
      break;
  }

  return (
    <Layout
      currentPath={path}
      onNavigate={navigate}
      user={user}
      onLogout={() => void handleLogout()}
      waState={waState}
      waPhone={waPhone}
      pendingDeletions={pendingDeletions}
    >
      {page}
    </Layout>
  );
}

export function App() {
  return (
    <ToastProvider>
      <AppShell />
    </ToastProvider>
  );
}

export default App;
