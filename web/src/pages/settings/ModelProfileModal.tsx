import React, { useEffect, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { api, getErrorMessage } from '../../lib/api';
import type { ModelProfileRecord, ReasoningEffort } from '../../types';
import { Modal } from '../../components/Modal';
import { Toggle } from '../../components/Toggle';
import { useToast } from '../../components/Toast';
import { ALL_EFFORTS } from './shared';

interface ProfileDraft {
  modelId: string;
  name: string;
  supportsVision: boolean;
  supportsTools: boolean;
  reasoningSupported: boolean;
  reasoningToggle: boolean;
  allowedEfforts: Array<Exclude<ReasoningEffort, 'off'>>;
  defaultEffort: string;
  providerSort: string;
  serviceTier: string;
}

function createInitialDraft(profile: ModelProfileRecord | null): ProfileDraft {
  if (!profile) {
    return {
      modelId: '',
      name: '',
      supportsVision: false,
      supportsTools: true,
      reasoningSupported: true,
      reasoningToggle: false,
      allowedEfforts: ['low', 'high'],
      defaultEffort: 'low',
      providerSort: 'price',
      serviceTier: '',
    };
  }
  const providerObj = profile.bodyOverrides?.provider as { sort?: string } | undefined;
  return {
    modelId: profile.modelId,
    name: profile.name,
    supportsVision: profile.supportsVision,
    supportsTools: profile.supportsTools,
    reasoningSupported: profile.reasoningSupported,
    reasoningToggle: profile.reasoningToggle,
    allowedEfforts: profile.allowedEfforts,
    defaultEffort: profile.defaultEffort ?? '',
    providerSort: typeof providerObj?.sort === 'string' ? providerObj.sort : '',
    serviceTier:
      typeof profile.bodyOverrides?.service_tier === 'string'
        ? profile.bodyOverrides.service_tier
        : '',
  };
}

interface ModelProfileModalProps {
  open: boolean;
  editingProfile: ModelProfileRecord | null;
  onClose: () => void;
  onSaved: (profile: ModelProfileRecord, isEdit: boolean) => void;
  onRequestDelete: (profile: ModelProfileRecord) => void;
}

export function ModelProfileModal({
  open,
  editingProfile,
  onClose,
  onSaved,
  onRequestDelete,
}: ModelProfileModalProps) {
  const toast = useToast();
  const [draft, setDraft] = useState<ProfileDraft>(() => createInitialDraft(null));
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) setDraft(createInitialDraft(editingProfile));
  }, [open, editingProfile]);

  const setField = <K extends keyof ProfileDraft>(key: K, value: ProfileDraft[K]) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
  };

  const toggleEffort = (effort: Exclude<ReasoningEffort, 'off'>) => {
    setDraft((prev) => ({
      ...prev,
      allowedEfforts: prev.allowedEfforts.includes(effort)
        ? prev.allowedEfforts.filter((e) => e !== effort)
        : [...prev.allowedEfforts, effort],
    }));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.modelId.trim() || !draft.name.trim()) {
      toast.error('Model ID and display name are required.');
      return;
    }
    const bodyOverrides: Record<string, unknown> = {};
    if (draft.providerSort.trim()) {
      bodyOverrides.provider = { sort: draft.providerSort.trim(), allow_fallbacks: true };
    }
    if (draft.serviceTier.trim()) {
      bodyOverrides.service_tier = draft.serviceTier.trim();
    }
    const fields = {
      name: draft.name.trim(),
      supportsVision: draft.supportsVision,
      supportsTools: draft.supportsTools,
      reasoningSupported: draft.reasoningSupported,
      reasoningToggle: draft.reasoningToggle,
      allowedEfforts: draft.allowedEfforts,
      defaultEffort: (draft.defaultEffort || null) as ReasoningEffort | null,
      bodyOverrides,
    };

    setSaving(true);
    try {
      if (editingProfile) {
        const res = await api.updateModelProfile(editingProfile.modelId, fields);
        onSaved(res.profile, true);
        toast.success('Model profile updated.');
      } else {
        const res = await api.createModelProfile({ modelId: draft.modelId.trim(), ...fields });
        onSaved(res.profile, false);
        toast.success('Model profile created.');
      }
      onClose();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to save model profile'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editingProfile ? 'Edit Model Profile' : 'Add Model Profile'}
      subtitle={
        editingProfile?.modelId ??
        'Configure capabilities, allowed reasoning efforts, and routing hints'
      }
      size="md"
      footer={
        <div className="flex w-full items-center justify-between gap-2">
          <div>
            {editingProfile && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onRequestDelete(editingProfile);
                }}
                className="inline-flex items-center gap-1 rounded-lg px-2.5 py-2 text-xs font-medium text-rose-600 hover:bg-rose-50"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Delete
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="model-profile-form"
              disabled={saving}
              className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              {saving ? 'Saving...' : 'Save Profile'}
            </button>
          </div>
        </div>
      }
    >
      <form id="model-profile-form" onSubmit={handleSave} className="space-y-4">
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-700">Model ID</label>
          <input
            type="text"
            required
            disabled={Boolean(editingProfile)}
            value={draft.modelId}
            onChange={(e) => setField('modelId', e.target.value)}
            placeholder="deepseek/deepseek-v4.1-flash-1214"
            className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 disabled:bg-slate-50 disabled:text-slate-500"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-700">Display Name</label>
          <input
            type="text"
            required
            value={draft.name}
            onChange={(e) => setField('name', e.target.value)}
            placeholder="DeepSeek: DeepSeek V4.1 Flash 1214"
            className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
          />
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Toggle
            checked={draft.supportsVision}
            onChange={(v) => setField('supportsVision', v)}
            label="Vision (image input)"
          />
          <Toggle
            checked={draft.supportsTools}
            onChange={(v) => setField('supportsTools', v)}
            label="Tool calling"
          />
          <Toggle
            checked={draft.reasoningSupported}
            onChange={(v) => setField('reasoningSupported', v)}
            label="Reasoning supported"
          />
          <Toggle
            checked={draft.reasoningToggle}
            onChange={(v) => setField('reasoningToggle', v)}
            label="Allow turning reasoning off"
          />
        </div>

        {draft.reasoningSupported && (
          <>
            <div>
              <div className="mb-1.5 text-xs font-medium text-slate-700">Allowed Effort Levels</div>
              <div className="flex flex-wrap gap-1.5">
                {ALL_EFFORTS.map((e) => {
                  const checked = draft.allowedEfforts.includes(e);
                  return (
                    <button
                      key={e}
                      type="button"
                      onClick={() => toggleEffort(e)}
                      className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                        checked
                          ? 'border-emerald-500 bg-emerald-50 text-emerald-800'
                          : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {e}
                    </button>
                  );
                })}
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Default Effort
              </label>
              <select
                value={draft.defaultEffort}
                onChange={(e) => setField('defaultEffort', e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
              >
                <option value="">Provider default</option>
                {draft.reasoningToggle && <option value="off">Off (disable reasoning)</option>}
                {draft.allowedEfforts.map((e) => (
                  <option key={e} value={e}>
                    {e}
                  </option>
                ))}
              </select>
            </div>
          </>
        )}

        <div className="grid grid-cols-1 gap-4 border-t border-slate-100 pt-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Provider Sort <span className="font-normal text-slate-400">(optional)</span>
            </label>
            <select
              value={draft.providerSort}
              onChange={(e) => setField('providerSort', e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
            >
              <option value="">Default</option>
              <option value="price">price (cheapest)</option>
              <option value="throughput">throughput (fastest)</option>
              <option value="latency">latency (lowest)</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Service Tier <span className="font-normal text-slate-400">(optional)</span>
            </label>
            <input
              type="text"
              value={draft.serviceTier}
              onChange={(e) => setField('serviceTier', e.target.value)}
              placeholder="e.g. flex"
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
            />
          </div>
        </div>
      </form>
    </Modal>
  );
}
