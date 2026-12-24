interface ToggleProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: string;
  description?: string;
  disabled?: boolean;
  size?: 'sm' | 'md';
}

export function Toggle({
  checked,
  onChange,
  label,
  description,
  disabled = false,
  size = 'md',
}: ToggleProps) {
  const track = size === 'sm' ? 'h-5 w-9' : 'h-6 w-11';
  const thumb = size === 'sm' ? 'h-3.5 w-3.5' : 'h-4.5 w-4.5';
  const shift = size === 'sm' ? 'translate-x-4.5' : 'translate-x-5.5';

  const btn = (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex shrink-0 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-emerald-500/30 disabled:cursor-not-allowed disabled:opacity-50 ${track} ${
        checked ? 'bg-emerald-600' : 'bg-slate-200'
      }`}
    >
      <span
        className={`keep-light inline-block transform rounded-full bg-white shadow-xs transition-transform ${thumb} ${
          checked ? shift : 'translate-x-0.5'
        }`}
      />
    </button>
  );

  if (!label && !description) return btn;

  return (
    <label className="flex cursor-pointer items-start justify-between gap-4">
      <div className="min-w-0">
        {label && <div className="text-sm font-medium text-slate-900">{label}</div>}
        {description && <div className="mt-0.5 text-xs text-slate-500">{description}</div>}
      </div>
      <div className="pt-0.5">{btn}</div>
    </label>
  );
}
