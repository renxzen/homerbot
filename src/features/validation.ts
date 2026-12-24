import { z } from 'zod';

export const reasoningEffortEnum = z.enum([
  'off',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
]);

export const optionalEffortSchema = reasoningEffortEnum.nullable().optional();

export function normalizePhoneDigits(value: string): string {
  return value.replace(/[^\d]/g, '');
}

export const phoneNumberSchema = z
  .string()
  .transform(normalizePhoneDigits)
  .pipe(z.string().min(5).max(20));

export function isValidTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export const timezoneSchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .refine(isValidTimezone, 'Invalid IANA timezone');
