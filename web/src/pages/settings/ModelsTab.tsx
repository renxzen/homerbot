import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Eye,
  Globe,
  KeyRound,
  Loader2,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Wrench,
  XCircle,
} from 'lucide-react';
import { api, getErrorMessage } from '../../lib/api';
import { formatContextLength, formatPricePerMillion } from '../../lib/format';
import {
  MODEL_PRESETS,
  type ModelProfileRecord,
  type ModelTestResponse,
  type OpenRouterModelInfo,
  type ReasoningEffort,
  type RuntimeSettings,
  type SettingsResponse,
  type WebSearchEngine,
  type WebSearchProvider,
} from '../../types';
import { Toggle } from '../../components/Toggle';
import { useToast } from '../../components/Toast';
import { getEffortOptions } from './shared';

interface ModelEffortFieldProps {
  title: string;
  description?: string;
  modelValue: string;
  onModelChange: (val: string) => void;
  onModelFocus: () => void;
  placeholder: string;
  effortValue: ReasoningEffort | null;
  onEffortChange: (val: ReasoningEffort | null) => void;
  profile: ModelProfileRecord | undefined;
  testTargetModel: string;
  testingModel: string | null;
  onTest: (modelId: string, effort: ReasoningEffort | null) => void;
  testIcon: React.ComponentType<{ className?: string }>;
  primaryTestButton?: boolean;
  inlineLayout?: boolean;
}

function ModelEffortField({
  title,
  description,
  modelValue,
  onModelChange,
  onModelFocus,
  placeholder,
  effortValue,
  onEffortChange,
  profile,
  testTargetModel,
  testingModel,
  onTest,
  testIcon: TestIcon,
  primaryTestButton = false,
  inlineLayout = false,
}: ModelEffortFieldProps) {
  const isTesting = testingModel === testTargetModel;

  const modelInputRow = (
    <div className={`flex gap-2 ${inlineLayout ? 'sm:col-span-2' : ''}`}>
      <input
        type="text"
        value={modelValue}
        onChange={(e) => onModelChange(e.target.value)}
        onFocus={onModelFocus}
        placeholder={placeholder}
        className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
      />
      <button
        type="button"
        disabled={testingModel !== null}
        onClick={() => onTest(testTargetModel, effortValue)}
        className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium transition disabled:opacity-50 ${
          primaryTestButton
            ? 'bg-slate-900 text-white hover:bg-slate-800'
            : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
        }`}
      >
        {isTesting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <TestIcon className="h-3.5 w-3.5" />}
        Test
      </button>
    </div>
  );

  const effortSelect = (
    <select
      value={effortValue ?? ''}
      onChange={(e) => onEffortChange((e.target.value || null) as ReasoningEffort | null)}
      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
    >
      {getEffortOptions(profile).map((opt) => (
        <option key={opt.value || 'default'} value={opt.value}>
          {opt.label}
        </option>
      ))}
    </select>
  );

  return (
    <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/40 p-4">
      <div>
        <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">{title}</div>
        {description && <p className="mt-0.5 text-[11px] text-slate-500">{description}</p>}
      </div>
      {inlineLayout ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {modelInputRow}
          {effortSelect}
        </div>
      ) : (
        <>
          {modelInputRow}
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Reasoning Effort
            </label>
            {effortSelect}
          </div>
        </>
      )}
    </div>
  );
}

interface ModelsTabProps {
  form: RuntimeSettings;
  envInfo: SettingsResponse['env'] | null;
  profiles: ModelProfileRecord[];
  models: OpenRouterModelInfo[];
  decisionModelsCount: number;
  modelsLoading: boolean;
  onChange: (patch: Partial<RuntimeSettings>) => void;
  onRefreshModels: () => void;
  onAddProfile: () => void;
  onEditProfile: (profile: ModelProfileRecord) => void;
}

export function ModelsTab({
  form,
  envInfo,
  profiles,
  models,
  decisionModelsCount,
  modelsLoading,
  onChange,
  onRefreshModels,
  onAddProfile,
  onEditProfile,
}: ModelsTabProps) {
  const toast = useToast();
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [modelSearch, setModelSearch] = useState('');
  const [pickerTarget, setPickerTarget] = useState<'text' | 'vision' | 'optimize'>('text');
  const [testingModel, setTestingModel] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<ModelTestResponse | null>(null);

  const textProfile = useMemo(
    () => profiles.find((p) => p.modelId === form.openrouter_model),
    [profiles, form.openrouter_model]
  );
  const visionProfile = useMemo(
    () => profiles.find((p) => p.modelId === form.openrouter_vision_model),
    [profiles, form.openrouter_vision_model]
  );
  const optimizeProfile = useMemo(
    () =>
      profiles.find(
        (p) => p.modelId === (form.memory_optimize_model?.trim() || form.openrouter_model)
      ),
    [profiles, form.memory_optimize_model, form.openrouter_model]
  );

  const filteredModels = useMemo(() => {
    const q = modelSearch.trim().toLowerCase();
    return models
      .filter((m) => {
        if (pickerTarget === 'vision' && !m.supportsVision) return false;
        if (!q) return true;
        return m.id.toLowerCase().includes(q) || m.name.toLowerCase().includes(q);
      })
      .slice(0, 60);
  }, [models, modelSearch, pickerTarget]);

  const handleTestModel = async (modelId: string, effort: ReasoningEffort | null) => {
    const target = modelId.trim();
    if (!target) {
      toast.error('Enter a model ID to test.');
      return;
    }
    setTestingModel(target);
    setTestResult(null);
    try {
      const res = await api.testModel(target, effort);
      setTestResult(res);
      if (res.ok) {
        toast.success(`Model responded in ${res.latencyMs}ms`);
      } else {
        toast.error(res.error || 'Model test failed');
      }
    } catch (err) {
      const msg = getErrorMessage(err, 'Model test request failed');
      setTestResult({ ok: false, model: target, latencyMs: 0, error: msg });
      toast.error(msg);
    } finally {
      setTestingModel(null);
    }
  };

  const displayProfiles =
    profiles.length > 0
      ? profiles
      : MODEL_PRESETS.map((id) => ({ modelId: id, name: id }) as ModelProfileRecord);

  return (
    <div className="space-y-5">
      {/* Active Models Card */}
      <section className="rounded-2xl border border-slate-200 bg-white shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-purple-50 text-purple-600">
              <Sparkles className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Active OpenRouter Models</h2>
              <p className="text-xs text-slate-500">
                Text &amp; vision models, reasoning efforts, and generation limits
              </p>
            </div>
          </div>

          {envInfo && (
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium ring-1 ring-inset ${
                envInfo.openrouterApiKeyConfigured
                  ? 'bg-emerald-50 text-emerald-700 ring-emerald-200'
                  : 'bg-rose-50 text-rose-700 ring-rose-200'
              }`}
            >
              <KeyRound className="h-3.5 w-3.5" />
              {envInfo.openrouterApiKeyConfigured ? 'API Key via .env' : 'API Key missing'}
            </span>
          )}
        </div>

        <div className="space-y-5 p-5">
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <ModelEffortField
              title="Text & Tool Calling"
              modelValue={form.openrouter_model}
              onModelChange={(v) => onChange({ openrouter_model: v })}
              onModelFocus={() => setPickerTarget('text')}
              placeholder="deepseek/deepseek-v4.1-flash-1214"
              effortValue={form.openrouter_text_effort}
              onEffortChange={(v) => onChange({ openrouter_text_effort: v })}
              profile={textProfile}
              testTargetModel={form.openrouter_model}
              testingModel={testingModel}
              onTest={(m, e) => void handleTestModel(m, e)}
              testIcon={Play}
              primaryTestButton
            />

            <ModelEffortField
              title="Vision (Image Input)"
              modelValue={form.openrouter_vision_model}
              onModelChange={(v) => onChange({ openrouter_vision_model: v })}
              onModelFocus={() => setPickerTarget('vision')}
              placeholder="deepseek/deepseek-v4.1-flash-1214"
              effortValue={form.openrouter_vision_effort}
              onEffortChange={(v) => onChange({ openrouter_vision_effort: v })}
              profile={visionProfile}
              testTargetModel={form.openrouter_vision_model}
              testingModel={testingModel}
              onTest={(m, e) => void handleTestModel(m, e)}
              testIcon={Eye}
            />
          </div>

          <ModelEffortField
            title="Memory Optimization"
            description="Used only when you click Optimize on the Memories page. Leave model blank to inherit your Text Model."
            modelValue={form.memory_optimize_model ?? ''}
            onModelChange={(v) => onChange({ memory_optimize_model: v ? v : null })}
            onModelFocus={() => setPickerTarget('optimize')}
            placeholder={`Inherit text model (${form.openrouter_model})`}
            effortValue={form.memory_optimize_effort}
            onEffortChange={(v) => onChange({ memory_optimize_effort: v })}
            profile={optimizeProfile}
            testTargetModel={form.memory_optimize_model?.trim() || form.openrouter_model}
            testingModel={testingModel}
            onTest={(m, e) => void handleTestModel(m, e)}
            testIcon={Sparkles}
            inlineLayout
          />

          {/* Test Result Banner */}
          {testResult && (
            <div
              className={`rounded-xl border px-4 py-3 text-xs ${
                testResult.ok
                  ? 'border-emerald-200 bg-emerald-50/70 text-emerald-950'
                  : 'border-rose-200 bg-rose-50/70 text-rose-950'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 font-semibold">
                  {testResult.ok ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                  ) : (
                    <XCircle className="h-4 w-4 text-rose-600" />
                  )}
                  <span>{testResult.model}</span>
                </div>
                {testResult.latencyMs > 0 && (
                  <span className="rounded bg-white/80 px-2 py-0.5 font-mono text-[11px] font-medium">
                    {testResult.latencyMs}ms
                  </span>
                )}
              </div>
              {testResult.reply && <p className="mt-1.5 text-slate-700">{testResult.reply}</p>}
              {testResult.error && <p className="mt-1.5 text-rose-700">{testResult.error}</p>}
            </div>
          )}

          {/* Generation limits */}
          <div className="grid grid-cols-1 gap-4 border-t border-slate-100 pt-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Max Output Tokens
              </label>
              <input
                type="number"
                min={64}
                max={16384}
                value={form.openrouter_max_tokens}
                onChange={(e) =>
                  onChange({
                    openrouter_max_tokens: Number.parseInt(e.target.value, 10) || 0,
                  })
                }
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
              />
            </div>
            <div>
              <div className="mb-1 flex items-center justify-between">
                <label className="text-xs font-medium text-slate-700">
                  Temperature <span className="font-normal text-slate-400">(optional)</span>
                </label>
                {form.openrouter_temperature !== null && (
                  <button
                    type="button"
                    onClick={() => onChange({ openrouter_temperature: null })}
                    className="text-[11px] font-medium text-emerald-700 hover:underline"
                  >
                    Use provider default
                  </button>
                )}
              </div>
              <input
                type="number"
                min={0}
                max={2}
                step={0.05}
                value={form.openrouter_temperature ?? ''}
                onChange={(e) => {
                  const val = e.target.value.trim();
                  onChange({
                    openrouter_temperature: val === '' ? null : Number.parseFloat(val),
                  });
                }}
                placeholder="Provider default (recommended)"
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
              />
            </div>
          </div>
        </div>
      </section>

      {/* Web Search Card */}
      <section className="rounded-2xl border border-slate-200 bg-white shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-50 text-sky-600">
              <Globe className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Web Search</h2>
              <p className="text-xs text-slate-500">
                Model-triggered live web search (OpenRouter now, SearXNG-ready)
              </p>
            </div>
          </div>
          <Toggle
            size="sm"
            checked={form.web_search_enabled}
            onChange={(val) => onChange({ web_search_enabled: val })}
          />
        </div>

        {form.web_search_enabled && (
          <div className="space-y-4 p-5">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  Search Provider
                </label>
                <select
                  value={form.web_search_provider}
                  onChange={(e) =>
                    onChange({ web_search_provider: e.target.value as WebSearchProvider })
                  }
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                >
                  <option value="openrouter">OpenRouter (openrouter:web_search)</option>
                  <option value="searxng">Self-hosted SearXNG (.env)</option>
                </select>
              </div>

              {form.web_search_provider === 'openrouter' && (
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Search Engine
                  </label>
                  <select
                    value={form.web_search_engine}
                    onChange={(e) =>
                      onChange({ web_search_engine: e.target.value as WebSearchEngine })
                    }
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                  >
                    <option value="parallel">parallel (~$0.001 / search)</option>
                    <option value="auto">auto (native / Exa fallback)</option>
                    <option value="exa">exa (~$0.007 / search)</option>
                    <option value="perplexity">perplexity (~$0.005 / search)</option>
                  </select>
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Max Results</label>
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={form.web_search_max_results}
                  onChange={(e) =>
                    onChange({
                      web_search_max_results: Math.max(
                        1,
                        Math.min(10, Number.parseInt(e.target.value, 10) || 5)
                      ),
                    })
                  }
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                />
              </div>
            </div>

            {form.web_search_provider === 'searxng' && (
              <div
                className={`rounded-xl border px-3.5 py-2.5 text-xs ${
                  envInfo?.searxngConfigured
                    ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900'
                    : 'border-amber-200 bg-amber-50/70 text-amber-900'
                }`}
              >
                {envInfo?.searxngConfigured ? (
                  <span>
                    SearXNG configured via <code className="font-mono">SEARXNG_BASE_URL</code>:{' '}
                    <code className="font-mono font-semibold">{envInfo.searxngBaseUrl}</code>
                  </span>
                ) : (
                  <span>
                    Set <code className="font-mono font-semibold">SEARXNG_BASE_URL</code> (and
                    optional <code className="font-mono font-semibold">SEARXNG_API_KEY</code>) in{' '}
                    <code className="font-mono">.env</code> / Dokploy and restart to enable
                    SearXNG. Ensure JSON output (<code className="font-mono">format=json</code>) is
                    enabled in your SearXNG settings.
                  </span>
                )}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Saved Model Profiles Card */}
      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-5 py-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Saved Model Profiles</h2>
            <p className="text-xs text-slate-500">
              Capabilities, allowed reasoning efforts &amp; provider routing overrides
            </p>
          </div>
          <button
            type="button"
            onClick={onAddProfile}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Profile
          </button>
        </div>
        <div className="divide-y divide-slate-100">
          {displayProfiles.map((prof) => {
            const isReal = 'createdAtMs' in prof;
            const activeText = form.openrouter_model === prof.modelId;
            const activeVision = form.openrouter_vision_model === prof.modelId;
            const providerSort = isReal
              ? (prof.bodyOverrides?.provider as { sort?: string } | undefined)?.sort
              : undefined;
            return (
              <div
                key={prof.modelId}
                className="flex flex-col gap-3 px-5 py-3.5 transition hover:bg-slate-50/70 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-mono text-xs font-semibold text-slate-900">
                      {prof.modelId}
                    </span>
                    {isReal && prof.supportsVision && (
                      <span className="inline-flex items-center gap-0.5 rounded bg-sky-50 px-1.5 py-0.5 text-[10px] font-medium text-sky-700 ring-1 ring-inset ring-sky-200">
                        <Eye className="h-2.5 w-2.5" /> Vision
                      </span>
                    )}
                    {isReal && prof.defaultEffort && (
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-700">
                        default: {prof.defaultEffort}
                      </span>
                    )}
                    {providerSort && (
                      <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 ring-1 ring-inset ring-emerald-200">
                        sort: {providerSort}
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 text-xs text-slate-500">{prof.name}</div>
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      onChange({
                        openrouter_model: prof.modelId,
                        openrouter_text_effort: isReal
                          ? (prof.defaultEffort ?? null)
                          : form.openrouter_text_effort,
                      })
                    }
                    className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                      activeText
                        ? 'border-emerald-500 bg-emerald-50 text-emerald-800'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {activeText ? 'Text Active' : 'Use Text'}
                  </button>
                  {(!isReal || prof.supportsVision) && (
                    <button
                      type="button"
                      onClick={() =>
                        onChange({
                          openrouter_vision_model: prof.modelId,
                          openrouter_vision_effort: isReal
                            ? (prof.defaultEffort ?? null)
                            : form.openrouter_vision_effort,
                        })
                      }
                      className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                        activeVision
                          ? 'border-sky-500 bg-sky-50 text-sky-800'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {activeVision ? 'Vision Active' : 'Use Vision'}
                    </button>
                  )}
                  {isReal && (
                    <button
                      type="button"
                      onClick={() => onEditProfile(prof)}
                      title="Edit profile"
                      className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Collapsible OpenRouter Catalog */}
      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs">
        <button
          type="button"
          onClick={() => setCatalogOpen((v) => !v)}
          className="flex w-full items-center justify-between px-5 py-4 text-left transition hover:bg-slate-50/70"
        >
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Browse Full OpenRouter Catalog
            </h2>
            <p className="text-xs text-slate-500">
              {models.length > 0
                ? `${models.length} chat models & ${decisionModelsCount} System 1 models loaded`
                : 'Search OpenRouter models by name, capability & pricing'}
            </p>
          </div>
          {catalogOpen ? (
            <ChevronUp className="h-4 w-4 text-slate-400" />
          ) : (
            <ChevronDown className="h-4 w-4 text-slate-400" />
          )}
        </button>

        {catalogOpen && (
          <div className="space-y-3 border-t border-slate-100 p-5">
            <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
              <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-[11px] font-medium">
                {(
                  [
                    { id: 'text', label: 'Set Text Model' },
                    { id: 'vision', label: 'Set Vision Model' },
                    { id: 'optimize', label: 'Set Optimize Model' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setPickerTarget(opt.id)}
                    className={`rounded-md px-2.5 py-1 ${
                      pickerTarget === opt.id
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={onRefreshModels}
                disabled={modelsLoading}
                className="inline-flex items-center gap-1.5 self-start rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${modelsLoading ? 'animate-spin' : ''}`} />
                Refresh Catalog
              </button>
            </div>

            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={modelSearch}
                onChange={(e) => setModelSearch(e.target.value)}
                placeholder="Search models by name or ID..."
                className="w-full rounded-lg border border-slate-200 bg-slate-50 py-2 pl-9 pr-3 text-xs focus:border-emerald-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
              />
            </div>

            <div className="max-h-72 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200 bg-white">
              {modelsLoading && models.length === 0 ? (
                <div className="p-4 text-center text-xs text-slate-500">Loading models...</div>
              ) : filteredModels.length === 0 ? (
                <div className="p-4 text-center text-xs text-slate-500">
                  No matching models found.
                </div>
              ) : (
                filteredModels.map((m) => {
                  const selected =
                    pickerTarget === 'text'
                      ? form.openrouter_model === m.id
                      : pickerTarget === 'vision'
                        ? form.openrouter_vision_model === m.id
                        : form.memory_optimize_model === m.id;
                  const priceIn = formatPricePerMillion(m.pricingPrompt);
                  const priceOut = formatPricePerMillion(m.pricingCompletion);
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() =>
                        onChange(
                          pickerTarget === 'text'
                            ? { openrouter_model: m.id }
                            : pickerTarget === 'vision'
                              ? { openrouter_vision_model: m.id }
                              : { memory_optimize_model: m.id }
                        )
                      }
                      className={`flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left transition hover:bg-slate-50 ${
                        selected ? 'bg-emerald-50/70' : ''
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="truncate font-mono text-xs font-medium text-slate-900">
                            {m.id}
                          </span>
                          {m.supportsVision && (
                            <span className="inline-flex items-center gap-0.5 rounded bg-sky-50 px-1.5 py-0.5 text-[10px] font-medium text-sky-700 ring-1 ring-inset ring-sky-200">
                              <Eye className="h-2.5 w-2.5" /> Vision
                            </span>
                          )}
                          {m.supportsTools && (
                            <span className="inline-flex items-center gap-0.5 rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-800 ring-1 ring-inset ring-amber-200">
                              <Wrench className="h-2.5 w-2.5" /> Tools
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 truncate text-[11px] text-slate-500">{m.name}</div>
                      </div>
                      <div className="shrink-0 text-right text-[10px] text-slate-500">
                        <div className="font-mono font-medium text-slate-700">
                          {formatContextLength(m.contextLength)} ctx
                        </div>
                        {(priceIn || priceOut) && (
                          <div>
                            {priceIn || '?'} / {priceOut || '?'}
                          </div>
                        )}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
