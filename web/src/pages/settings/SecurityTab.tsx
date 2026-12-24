import React, { useState } from 'react';
import { Loader2, Lock, Server } from 'lucide-react';
import { api, getErrorMessage } from '../../lib/api';
import type { SettingsResponse } from '../../types';
import { useToast } from '../../components/Toast';

interface SecurityTabProps {
  envInfo: SettingsResponse['env'] | null;
}

export function SecurityTab({ envInfo }: SecurityTabProps) {
  const toast = useToast();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [changingPw, setChangingPw] = useState(false);

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentPassword || !newPassword) {
      toast.error('Enter both current and new passwords.');
      return;
    }
    if (newPassword.length < 8) {
      toast.error('New password must be at least 8 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      toast.error('New passwords do not match.');
      return;
    }

    setChangingPw(true);
    try {
      await api.changePassword(currentPassword, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      toast.success('Dashboard password updated.');
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to change password'));
    } finally {
      setChangingPw(false);
    }
  };

  return (
    <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
      <section className="rounded-2xl border border-slate-200 bg-white shadow-xs xl:col-span-2">
        <div className="flex items-center gap-2.5 border-b border-slate-100 px-5 py-4">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-100 text-slate-700">
            <Lock className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Change Admin Password</h2>
            <p className="text-xs text-slate-500">
              Signed in as{' '}
              <span className="font-mono font-medium text-slate-700">
                {envInfo?.dashboardUsername || 'admin'}
              </span>
            </p>
          </div>
        </div>
        <form onSubmit={handleChangePassword} className="space-y-4 p-5">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Current Password
            </label>
            <input
              type="password"
              autoComplete="current-password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
            />
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">New Password</label>
              <input
                type="password"
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Confirm New Password
              </label>
              <input
                type="password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
              />
            </div>
          </div>
          <div className="flex justify-end pt-1">
            <button
              type="submit"
              disabled={changingPw}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white transition hover:bg-slate-800 disabled:opacity-50"
            >
              {changingPw && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Update Password
            </button>
          </div>
        </form>
      </section>

      {/* Read-only Environment Card */}
      <section className="rounded-2xl border border-slate-200 bg-white shadow-xs">
        <div className="flex items-center gap-2.5 border-b border-slate-100 px-5 py-4">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-100 text-slate-600">
            <Server className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Environment (.env)</h2>
            <p className="text-xs text-slate-500">Read-only secrets &amp; runtime paths</p>
          </div>
        </div>
        <div className="space-y-3 p-5 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-500">OpenRouter API Key</span>
            <span
              className={`rounded-full px-2 py-0.5 font-medium ring-1 ring-inset ${
                envInfo?.openrouterApiKeyConfigured
                  ? 'bg-emerald-50 text-emerald-700 ring-emerald-200'
                  : 'bg-rose-50 text-rose-700 ring-rose-200'
              }`}
            >
              {envInfo?.openrouterApiKeyConfigured ? 'Configured' : 'Missing'}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-500">SearXNG Host</span>
            <span
              className={`rounded-full px-2 py-0.5 font-medium ring-1 ring-inset ${
                envInfo?.searxngConfigured
                  ? 'bg-emerald-50 text-emerald-700 ring-emerald-200'
                  : 'bg-slate-100 text-slate-600 ring-slate-200'
              }`}
            >
              {envInfo?.searxngConfigured ? 'Configured' : 'Not set'}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-500">Google Maps API Key</span>
            <span
              className={`rounded-full px-2 py-0.5 font-medium ring-1 ring-inset ${
                envInfo?.googleMapsApiKeyConfigured
                  ? 'bg-emerald-50 text-emerald-700 ring-emerald-200'
                  : 'bg-slate-100 text-slate-600 ring-slate-200'
              }`}
            >
              {envInfo?.googleMapsApiKeyConfigured ? 'Configured' : 'Not set'}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-500">Secure Cookie</span>
            <span className="font-medium text-slate-800">
              {envInfo?.dashboardSecureCookie ? 'Enabled' : 'Disabled'}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-500">Default TZ</span>
            <code className="font-mono text-slate-800">{envInfo?.defaultTimezone}</code>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-500">Data Directory</span>
            <code className="font-mono text-slate-800">{envInfo?.dataDir}</code>
          </div>
          <div className="border-t border-slate-100 pt-3">
            <div className="text-[11px] text-slate-400">Base URL</div>
            <code className="mt-0.5 block break-all font-mono text-[11px] text-slate-600">
              {envInfo?.openrouterBaseUrl}
            </code>
          </div>
          <p className="rounded-lg bg-slate-50 p-2.5 text-[11px] text-slate-500">
            Secrets cannot be viewed or overridden from the dashboard. Update them in Dokploy /{' '}
            <code className="font-mono">.env</code> and restart.
          </p>
        </div>
      </section>
    </div>
  );
}
