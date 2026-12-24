import { Shield, Sparkles } from 'lucide-react';
import type {
  DeleteMode,
  ModelProfileRecord,
  OpenRouterModelInfo,
  ReasoningEffort,
  RuntimeSettings,
} from '../../types';
import { getEffortOptions, SYSTEM1_PRESETS } from './shared';

interface ModerationTabProps {
  form: RuntimeSettings;
  profiles: ModelProfileRecord[];
  decisionModels: OpenRouterModelInfo[];
  evalProfile: ModelProfileRecord | undefined;
  onChange: (patch: Partial<RuntimeSettings>) => void;
}

export function ModerationTab({
  form,
  profiles,
  decisionModels,
  evalProfile,
  onChange,
}: ModerationTabProps) {
  return (
    <div className="space-y-5">
      {/* Default Action Card */}
      <section className="rounded-2xl border border-slate-200 bg-white shadow-xs">
        <div className="flex items-center gap-2.5 border-b border-slate-100 px-5 py-4">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-rose-50 text-rose-600">
            <Shield className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Default Action</h2>
            <p className="text-xs text-slate-500">
              Fallback behavior when a rule or chat is set to Inherit
            </p>
          </div>
        </div>
        <div className="grid grid-cols-1 gap-4 p-5 md:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Default Delete Mode
            </label>
            <select
              value={form.default_delete_mode}
              onChange={(e) => onChange({ default_delete_mode: e.target.value as DeleteMode })}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
            >
              <option value="silent">Silent (delete immediately)</option>
              <option value="notify">Notify (delete + send warning)</option>
              <option value="confirm">Confirm (ask admin approval)</option>
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Confirm Timeout (minutes)
            </label>
            <input
              type="number"
              min={1}
              max={1440}
              value={form.default_confirm_timeout_minutes}
              onChange={(e) =>
                onChange({
                  default_confirm_timeout_minutes: Number.parseInt(e.target.value, 10) || 1,
                })
              }
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Default Delete Warning
            </label>
            <input
              type="text"
              value={form.default_delete_warning}
              onChange={(e) => onChange({ default_delete_warning: e.target.value })}
              placeholder="Message removed by moderation."
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Recent Actions in Bot Context
            </label>
            <input
              type="number"
              min={0}
              max={50}
              value={form.moderation_context_limit ?? 10}
              onChange={(e) => {
                const parsed = Number.parseInt(e.target.value, 10);
                onChange({
                  moderation_context_limit: Number.isNaN(parsed)
                    ? 0
                    : Math.max(0, Math.min(50, parsed)),
                });
              }}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
            />
            <p className="mt-1 text-xs text-slate-500">
              Number of recent moderation actions injected into the group system prompt (0–50, 0
              disables).
            </p>
          </div>
        </div>
      </section>

      {/* System 1 Evaluator Card */}
      <section className="rounded-2xl border border-slate-200 bg-white shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-50 text-sky-600">
              <Sparkles className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900">System 1 Rule Evaluator</h2>
              <p className="text-xs text-slate-500">
                Evaluates semantic &amp; two-step moderation rules via OpenRouter Decisions API
              </p>
            </div>
          </div>
          <span className="rounded-full bg-sky-50 px-2.5 py-0.5 font-mono text-[10px] font-medium text-sky-700 ring-1 ring-inset ring-sky-200">
            POST /api/v1/decisions
          </span>
        </div>

        <div className="space-y-4 p-5">
          <div>
            <div className="mb-2 text-xs font-medium text-slate-700">Quick Presets</div>
            <div className="flex flex-wrap gap-1.5">
              {SYSTEM1_PRESETS.map((preset) => {
                const active = (form.moderation_eval_model || '~typesafe/jev-latest') === preset;
                return (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => onChange({ moderation_eval_model: preset })}
                    className={`rounded-lg border px-2.5 py-1 font-mono text-[11px] transition ${
                      active
                        ? 'border-sky-500 bg-sky-50 font-semibold text-sky-900 ring-1 ring-sky-500/20'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    {preset}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <div className="lg:col-span-2">
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Decision Model ID
              </label>
              <input
                type="text"
                list="decision-model-ids"
                value={form.moderation_eval_model ?? ''}
                onChange={(e) =>
                  onChange({
                    moderation_eval_model: e.target.value.trim() ? e.target.value : null,
                  })
                }
                placeholder="~typesafe/jev-latest"
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
              />
              <datalist id="decision-model-ids">
                {decisionModels.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
                {profiles.map((p) => (
                  <option key={p.modelId} value={p.modelId}>
                    {p.name}
                  </option>
                ))}
              </datalist>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Chat-LLM Fallback Effort
              </label>
              <select
                value={form.moderation_eval_effort ?? ''}
                onChange={(e) =>
                  onChange({
                    moderation_eval_effort: (e.target.value || null) as ReasoningEffort | null,
                  })
                }
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
              >
                {getEffortOptions(evalProfile).map((opt) => (
                  <option key={opt.value || 'default'} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-4">
            <div className="mb-1.5 flex items-center justify-between">
              <label className="text-xs font-medium text-slate-700">
                Probability Threshold (Decisions API)
              </label>
              <span className="rounded bg-white px-2 py-0.5 font-mono text-xs font-semibold text-slate-900 ring-1 ring-slate-200">
                {Math.round((form.moderation_eval_threshold ?? 0.5) * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0.05}
              max={0.95}
              step={0.05}
              value={form.moderation_eval_threshold ?? 0.5}
              onChange={(e) =>
                onChange({ moderation_eval_threshold: Number.parseFloat(e.target.value) })
              }
              className="w-full accent-sky-600"
            />
            <div className="mt-1 flex justify-between text-[10px] text-slate-400">
              <span>Strict (5%)</span>
              <span>Balanced (50%)</span>
              <span>Conservative (95%)</span>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
