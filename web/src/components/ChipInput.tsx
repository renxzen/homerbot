import React, { useState } from 'react';
import { X, Plus } from 'lucide-react';

interface ChipInputProps {
  values: string[];
  onChange: (next: string[]) => void;
  placeholder?: string;
  mono?: boolean;
  normalize?: (raw: string) => string;
  helpText?: string;
}

export function ChipInput({
  values,
  onChange,
  placeholder = 'Type and press Enter or comma...',
  mono = false,
  normalize = (s) => s.trim(),
  helpText,
}: ChipInputProps) {
  const [draft, setDraft] = useState('');

  const addMany = (raw: string) => {
    const parts = raw
      .split(/[,\n]+/)
      .map((s) => normalize(s))
      .filter(Boolean);
    if (parts.length === 0) return;
    const merged = [...values];
    for (const p of parts) {
      if (!merged.includes(p)) merged.push(p);
    }
    onChange(merged);
    setDraft('');
  };

  const remove = (target: string) => {
    onChange(values.filter((v) => v !== target));
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      addMany(draft);
    } else if (e.key === 'Backspace' && draft === '' && values.length > 0) {
      remove(values[values.length - 1]);
    }
  };

  return (
    <div>
      <div className="chip-input-field flex min-h-[42px] flex-wrap items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 transition focus-within:border-emerald-500 focus-within:ring-2 focus-within:ring-emerald-500/20">
        {values.map((val) => (
          <span
            key={val}
            className={`inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-800 ring-1 ring-inset ring-slate-200 ${
              mono ? 'font-mono' : ''
            }`}
          >
            {val}
            <button
              type="button"
              onClick={() => remove(val)}
              className="rounded p-0.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700"
              aria-label={`Remove ${val}`}
            >
              <X className="h-3 w-3" />
            </button>
          </span>
        ))}
        <input
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={handleKeyDown}
          onBlur={() => {
            if (draft.trim()) addMany(draft);
          }}
          placeholder={values.length === 0 ? placeholder : 'Add more...'}
          className={`min-w-[140px] flex-1 bg-transparent py-0.5 text-sm text-slate-900 outline-none placeholder:text-slate-400 ${
            mono ? 'font-mono' : ''
          }`}
        />
        {draft.trim() && (
          <button
            type="button"
            onClick={() => addMany(draft)}
            className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700 hover:bg-emerald-100"
          >
            <Plus className="h-3 w-3" />
            Add
          </button>
        )}
      </div>
      {helpText && <p className="mt-1 text-xs text-slate-500">{helpText}</p>}
    </div>
  );
}
