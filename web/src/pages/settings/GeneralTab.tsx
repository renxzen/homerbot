import { Bot, Moon, SlidersHorizontal, Sun } from 'lucide-react';
import { useTheme } from '../../lib/theme';
import type { AckMode, RuntimeSettings } from '../../types';
import { Toggle } from '../../components/Toggle';

interface GeneralTabProps {
  form: RuntimeSettings;
  tzOptions: string[];
  onChange: (patch: Partial<RuntimeSettings>) => void;
}

export function GeneralTab({ form, tzOptions, onChange }: GeneralTabProps) {
  const [theme, setTheme] = useTheme();

  return (
    <div className="space-y-5">
      {/* Appearance Card */}
      <section className="rounded-2xl border border-slate-200 bg-white shadow-xs">
        <div className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-100 text-slate-600">
              {theme === 'dark' ? (
                <Moon className="h-4 w-4 text-emerald-600" />
              ) : (
                <Sun className="h-4 w-4 text-amber-600" />
              )}
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Appearance</h2>
              <p className="text-xs text-slate-500">
                Control panel theme (saved in this browser, defaults to Dark)
              </p>
            </div>
          </div>
          <div className="inline-flex self-start rounded-xl border border-slate-200 bg-slate-50 p-1 text-xs font-medium sm:self-auto">
            <button
              type="button"
              onClick={() => setTheme('dark')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 transition ${
                theme === 'dark'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Moon className="h-3.5 w-3.5" />
              Dark
            </button>
            <button
              type="button"
              onClick={() => setTheme('light')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 transition ${
                theme === 'light'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Sun className="h-3.5 w-3.5" />
              Light
            </button>
          </div>
        </div>
      </section>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        {/* Identity Card */}
        <section className="rounded-2xl border border-slate-200 bg-white shadow-xs">
          <div className="flex items-center gap-2.5 border-b border-slate-100 px-5 py-4">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-50 text-emerald-600">
              <Bot className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Bot Identity</h2>
              <p className="text-xs text-slate-500">Name, command prefix &amp; timezone</p>
            </div>
          </div>
          <div className="space-y-4 p-5">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Bot Name</label>
                <input
                  type="text"
                  value={form.bot_name}
                  onChange={(e) => onChange({ bot_name: e.target.value })}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  Command Prefix
                </label>
                <input
                  type="text"
                  value={form.bot_prefix}
                  onChange={(e) => onChange({ bot_prefix: e.target.value })}
                  placeholder="!"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                />
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Default Timezone
              </label>
              <select
                value={form.timezone}
                onChange={(e) => onChange({ timezone: e.target.value })}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
              >
                {tzOptions.map((tz) => (
                  <option key={tz} value={tz}>
                    {tz}
                  </option>
                ))}
              </select>
              <p className="mt-1 text-[11px] text-slate-400">
                Used to interpret relative dates &amp; display timestamps.
              </p>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Saved Location TTL (days)
              </label>
              <input
                type="number"
                min={0}
                max={365}
                value={form.location_ttl_days ?? 5}
                onChange={(e) => {
                  const parsed = Number.parseInt(e.target.value, 10);
                  onChange({
                    location_ttl_days: Number.isNaN(parsed) ? 0 : Math.max(0, Math.min(365, parsed)),
                  });
                }}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
              />
              <p className="mt-1 text-[11px] text-slate-400">
                Days before re-confirming a member&apos;s saved WhatsApp pin for Google Maps
                searches (0 = never expire).
              </p>
            </div>
          </div>
        </section>

        {/* Outgoing Replies Card */}
        <section className="rounded-2xl border border-slate-200 bg-white shadow-xs">
          <div className="flex items-center gap-2.5 border-b border-slate-100 px-5 py-4">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-50 text-amber-600">
              <SlidersHorizontal className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Outgoing Replies</h2>
              <p className="text-xs text-slate-500">Prefix labeling &amp; thinking feedback</p>
            </div>
          </div>
          <div className="space-y-4 p-5">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Thinking Acknowledgement
              </label>
              <select
                value={form.ack_mode}
                onChange={(e) => onChange({ ack_mode: e.target.value as AckMode })}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
              >
                <option value="reaction">Reaction (⏳ on message, clears on reply)</option>
                <option value="placeholder_edit">
                  Placeholder &amp; Edit (⏳ Thinking... → edit)
                </option>
                <option value="none">None (typing indicator only)</option>
              </select>
              <p className="mt-1 text-[11px] text-slate-400">
                Instant visual feedback while waiting for OpenRouter.
              </p>
            </div>

            <div className="space-y-3 rounded-xl border border-amber-200/80 bg-amber-50/40 p-3.5">
              <Toggle
                size="sm"
                checked={form.reply_prefix_enabled}
                onChange={(val) => onChange({ reply_prefix_enabled: val })}
                label="Prefix outgoing bot messages"
                description="Helps identify bot replies when sharing your personal number."
              />
              {form.reply_prefix_enabled && (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <input
                    type="text"
                    value={form.reply_prefix_text}
                    onChange={(e) => onChange({ reply_prefix_text: e.target.value })}
                    placeholder="HOMERBOT:"
                    className="w-44 rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono text-xs focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                  />
                  <span className="text-[11px] text-slate-500">
                    Preview:{' '}
                    <code className="rounded bg-white px-1.5 py-0.5 font-mono text-slate-700 ring-1 ring-slate-200">
                      {form.reply_prefix_text.trim() || 'HOMERBOT:'} Hello!
                    </code>
                  </span>
                </div>
              )}
            </div>
          </div>
        </section>

        {/* System Prompt Card */}
        <section className="rounded-2xl border border-slate-200 bg-white shadow-xs xl:col-span-2">
          <div className="border-b border-slate-100 px-5 py-4">
            <h2 className="text-sm font-semibold text-slate-900">Global System Prompt</h2>
            <p className="text-xs text-slate-500">
              Default persona &amp; instructions applied to all chats unless overridden per group.
            </p>
          </div>
          <div className="p-5">
            <textarea
              rows={5}
              value={form.system_prompt}
              onChange={(e) => onChange({ system_prompt: e.target.value })}
              className="w-full rounded-xl border border-slate-200 bg-slate-50/40 px-3.5 py-2.5 text-sm leading-relaxed focus:border-emerald-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
            />
          </div>
        </section>
      </div>
    </div>
  );
}
