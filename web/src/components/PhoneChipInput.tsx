import { ChipInput } from './ChipInput';

interface PhoneChipInputProps {
  values: string[];
  onChange: (next: string[]) => void;
  placeholder?: string;
  helpText?: string;
}

const stripNonDigits = (v: string) => v.replace(/[^\d]/g, '');

export function PhoneChipInput(props: PhoneChipInputProps) {
  return <ChipInput {...props} mono normalize={stripNonDigits} />;
}
