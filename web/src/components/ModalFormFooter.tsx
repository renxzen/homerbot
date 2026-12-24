interface ModalFormFooterProps {
  formId: string;
  onCancel: () => void;
  saving: boolean;
  submitLabel: string;
  savingLabel?: string;
  disabled?: boolean;
}

export function ModalFormFooter({
  formId,
  onCancel,
  saving,
  submitLabel,
  savingLabel = 'Saving...',
  disabled = false,
}: ModalFormFooterProps) {
  return (
    <>
      <button
        type="button"
        onClick={onCancel}
        className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
      >
        Cancel
      </button>
      <button
        type="submit"
        form={formId}
        disabled={saving || disabled}
        className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-60"
      >
        {saving ? savingLabel : submitLabel}
      </button>
    </>
  );
}
