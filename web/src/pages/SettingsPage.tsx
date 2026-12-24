import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Loader2,
  Lock,
  RotateCcw,
  Save,
  Shield,
  SlidersHorizontal,
  Sparkles,
  Users,
} from 'lucide-react';
import { api, getErrorMessage } from '../lib/api';
import { getTimezoneOptions } from '../lib/format';
import type {
  ModelProfileRecord,
  OpenRouterModelInfo,
  RuntimeSettings,
  SettingsResponse,
} from '../types';
import { ConfirmDialog } from '../components/Modal';
import { useToast } from '../components/Toast';
import { GeneralTab } from './settings/GeneralTab';
import { AccessTab } from './settings/AccessTab';
import { ModerationTab } from './settings/ModerationTab';
import { ModelsTab } from './settings/ModelsTab';
import { SecurityTab } from './settings/SecurityTab';
import { ModelProfileModal } from './settings/ModelProfileModal';

type SettingsTab = 'general' | 'access' | 'moderation' | 'models' | 'security';

const TABS: Array<{
  id: SettingsTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'general', label: 'General', icon: SlidersHorizontal },
  { id: 'access', label: 'Access', icon: Users },
  { id: 'moderation', label: 'Moderation', icon: Shield },
  { id: 'models', label: 'AI Models', icon: Sparkles },
  { id: 'security', label: 'Security', icon: Lock },
];

interface SettingsPageProps {
  onTimezoneChange: (tz: string) => void;
}

export function SettingsPage({ onTimezoneChange }: SettingsPageProps) {
  const toast = useToast();
  const [activeTab, setActiveTab] = useState<SettingsTab>('general');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [envInfo, setEnvInfo] = useState<SettingsResponse['env'] | null>(null);
  const [profiles, setProfiles] = useState<ModelProfileRecord[]>([]);
  const [savedForm, setSavedForm] = useState<RuntimeSettings | null>(null);
  const [form, setForm] = useState<RuntimeSettings | null>(null);

  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [editingProfile, setEditingProfile] = useState<ModelProfileRecord | null>(null);
  const [deleteProfileTarget, setDeleteProfileTarget] = useState<ModelProfileRecord | null>(null);
  const [deletingProfile, setDeletingProfile] = useState(false);

  const [models, setModels] = useState<OpenRouterModelInfo[]>([]);
  const [decisionModels, setDecisionModels] = useState<OpenRouterModelInfo[]>([]);
  const [modelsLoading, setModelsLoading] = useState(false);

  const loadSettings = useCallback(async () => {
    setLoading(true);
    try {
      const [res, profRes] = await Promise.all([api.getSettings(), api.getModelProfiles()]);
      setForm(res.settings);
      setSavedForm(res.settings);
      setEnvInfo(res.env);
      setProfiles(profRes.profiles);
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to load settings'));
    } finally {
      setLoading(false);
    }
  }, [toast]);

  const loadModels = useCallback(
    async (refresh = false) => {
      setModelsLoading(true);
      try {
        const [res, decRes] = await Promise.all([
          api.getModels(refresh),
          api.getDecisionModels(refresh).catch(() => ({ models: [], cached: false })),
        ]);
        setModels(res.models);
        setDecisionModels(decRes.models);
        if (refresh) {
          toast.success(
            `Loaded ${res.models.length} models & ${decRes.models.length} System 1 models.`
          );
        }
      } catch (err) {
        toast.error(getErrorMessage(err, 'Failed to load model list'));
      } finally {
        setModelsLoading(false);
      }
    },
    [toast]
  );

  useEffect(() => {
    void loadSettings();
    void loadModels(false);
  }, [loadSettings, loadModels]);

  const isDirty = useMemo(() => {
    if (!form || !savedForm) return false;
    return JSON.stringify(form) !== JSON.stringify(savedForm);
  }, [form, savedForm]);

  const patchForm = useCallback((patch: Partial<RuntimeSettings>) => {
    setForm((prev) => (prev ? { ...prev, ...patch } : prev));
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form) return;
    setSaving(true);
    try {
      const res = await api.updateSettings({
        ...form,
        openrouter_model: form.openrouter_model.trim(),
        openrouter_vision_model: form.openrouter_vision_model.trim(),
        openrouter_text_effort: form.openrouter_text_effort || null,
        openrouter_vision_effort: form.openrouter_vision_effort || null,
        openrouter_max_tokens: Number(form.openrouter_max_tokens) || 1024,
        openrouter_temperature:
          form.openrouter_temperature === null || Number.isNaN(Number(form.openrouter_temperature))
            ? null
            : Number(form.openrouter_temperature),
        bot_name: form.bot_name.trim(),
        bot_prefix: form.bot_prefix.trim(),
        timezone: form.timezone.trim() || 'America/Lima',
        default_confirm_timeout_minutes: Number(form.default_confirm_timeout_minutes) || 10,
        moderation_context_limit: Math.max(
          0,
          Math.min(50, Number(form.moderation_context_limit ?? 10) || 0)
        ),
        moderation_eval_model: form.moderation_eval_model?.trim() || '~typesafe/jev-latest',
        moderation_eval_effort: form.moderation_eval_effort || null,
        moderation_eval_threshold:
          typeof form.moderation_eval_threshold === 'number' &&
          Number.isFinite(form.moderation_eval_threshold)
            ? form.moderation_eval_threshold
            : 0.5,
        memory_optimize_model: form.memory_optimize_model?.trim() || null,
        memory_optimize_effort: form.memory_optimize_effort || null,
        reply_prefix_text: form.reply_prefix_text.trim() || 'HOMERBOT:',
        web_search_max_results: Number(form.web_search_max_results) || 5,
        location_ttl_days: Math.max(
          0,
          Math.min(365, Number(form.location_ttl_days ?? 5) || 0)
        ),
      });
      setForm(res.settings);
      setSavedForm(res.settings);
      setEnvInfo(res.env);
      onTimezoneChange(res.settings.timezone);
      toast.success('Settings saved and applied live.');
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to save settings'));
    } finally {
      setSaving(false);
    }
  };

  const handleRevert = () => {
    if (!savedForm) return;
    setForm(savedForm);
    toast.info('Reverted unsaved changes.');
  };

  const handleDeleteProfile = async () => {
    if (!deleteProfileTarget) return;
    setDeletingProfile(true);
    try {
      await api.deleteModelProfile(deleteProfileTarget.modelId);
      setProfiles((list) => list.filter((p) => p.modelId !== deleteProfileTarget.modelId));
      setDeleteProfileTarget(null);
      toast.success('Model profile deleted.');
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to delete model profile'));
    } finally {
      setDeletingProfile(false);
    }
  };

  const evalProfile = useMemo(
    () =>
      profiles.find(
        (p) => p.modelId === (form?.moderation_eval_model?.trim() || form?.openrouter_model)
      ),
    [profiles, form?.moderation_eval_model, form?.openrouter_model]
  );

  const tzOptions = useMemo(
    () => getTimezoneOptions(form?.timezone, envInfo?.defaultTimezone),
    [form?.timezone, envInfo?.defaultTimezone]
  );

  if (loading || !form) {
    return (
      <div className="space-y-4">
        <div className="h-14 animate-pulse rounded-2xl border border-slate-200 bg-white" />
        <div className="h-64 animate-pulse rounded-2xl border border-slate-200 bg-white" />
      </div>
    );
  }

  return (
    <div className="space-y-5 pb-10">
      {/* Category Navigation Tabs */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex gap-1.5 overflow-x-auto rounded-2xl border border-slate-200 bg-white p-1.5 shadow-xs">
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex shrink-0 items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-semibold transition ${
                  active
                    ? 'bg-slate-900 text-white shadow-xs'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <Icon className={`h-3.5 w-3.5 ${active ? 'text-emerald-400' : 'text-slate-400'}`} />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* Save Bar (visible on editable tabs) */}
        {activeTab !== 'security' && (
          <div className="flex items-center justify-end gap-2">
            {isDirty && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-800 ring-1 ring-inset ring-amber-200">
                <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                Unsaved changes
              </span>
            )}
            {isDirty && (
              <button
                type="button"
                onClick={handleRevert}
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Revert
              </button>
            )}
            <button
              type="submit"
              form="settings-form"
              disabled={saving || !isDirty}
              className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold shadow-xs transition disabled:opacity-50 ${
                isDirty
                  ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                  : 'bg-slate-200 text-slate-500'
              }`}
            >
              {saving ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Save className="h-3.5 w-3.5" />
              )}
              {saving ? 'Saving...' : 'Save Changes'}
            </button>
          </div>
        )}
      </div>

      {/* Main Editable Form */}
      {activeTab !== 'security' && (
        <form id="settings-form" onSubmit={handleSave} className="space-y-5">
          {activeTab === 'general' && (
            <GeneralTab form={form} tzOptions={tzOptions} onChange={patchForm} />
          )}
          {activeTab === 'access' && <AccessTab form={form} onChange={patchForm} />}
          {activeTab === 'moderation' && (
            <ModerationTab
              form={form}
              profiles={profiles}
              decisionModels={decisionModels}
              evalProfile={evalProfile}
              onChange={patchForm}
            />
          )}
          {activeTab === 'models' && (
            <ModelsTab
              form={form}
              envInfo={envInfo}
              profiles={profiles}
              models={models}
              decisionModelsCount={decisionModels.length}
              modelsLoading={modelsLoading}
              onChange={patchForm}
              onRefreshModels={() => void loadModels(true)}
              onAddProfile={() => {
                setEditingProfile(null);
                setProfileModalOpen(true);
              }}
              onEditProfile={(prof) => {
                setEditingProfile(prof);
                setProfileModalOpen(true);
              }}
            />
          )}
        </form>
      )}

      {activeTab === 'security' && <SecurityTab envInfo={envInfo} />}

      <ModelProfileModal
        open={profileModalOpen}
        editingProfile={editingProfile}
        onClose={() => setProfileModalOpen(false)}
        onSaved={(profile, isEdit) => {
          setProfiles((list) =>
            isEdit
              ? list.map((item) => (item.modelId === profile.modelId ? profile : item))
              : [...list, profile].sort((a, b) => a.name.localeCompare(b.name))
          );
        }}
        onRequestDelete={(prof) => setDeleteProfileTarget(prof)}
      />

      <ConfirmDialog
        open={Boolean(deleteProfileTarget)}
        onClose={() => setDeleteProfileTarget(null)}
        onConfirm={handleDeleteProfile}
        title="Delete Model Profile?"
        description={`Delete saved profile "${deleteProfileTarget?.name}" (${deleteProfileTarget?.modelId})?`}
        confirmLabel="Delete"
        loading={deletingProfile}
      />
    </div>
  );
}
