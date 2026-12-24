import type { ModelProfileRecord, ReasoningEffort } from '../../types';

export const SYSTEM1_PRESETS = [
  '~typesafe/jev-latest',
  'google/gemini-decision-2',
  '~google/gemini-decision-latest',
  '~perplexity/guardian-decider-latest',
  'liquid/d1.3',
  'nvidia/nemotron-3.5-decision-8b:free',
] as const;

export const ALL_EFFORTS: Array<Exclude<ReasoningEffort, 'off'>> = [
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
];

export function getEffortOptions(
  profile: ModelProfileRecord | undefined
): Array<{ value: string; label: string }> {
  const opts: Array<{ value: string; label: string }> = [
    { value: '', label: 'Profile / Provider default' },
  ];
  if (!profile) {
    opts.push({ value: 'off', label: 'Off (disable reasoning)' });
    for (const e of ALL_EFFORTS) opts.push({ value: e, label: e });
    return opts;
  }
  if (profile.reasoningToggle) {
    opts.push({ value: 'off', label: 'Off (disable reasoning)' });
  }
  for (const e of profile.allowedEfforts) {
    opts.push({ value: e, label: e });
  }
  return opts;
}
