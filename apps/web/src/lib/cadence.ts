import type { Cadence } from '@libcon/structures';

type CadenceEvery = Cadence['every'];

/** The builder's repeat choices, in plain words (ADR 0048). */
export const CADENCE_EVERY_OPTIONS: readonly {
  readonly value: CadenceEvery;
  readonly label: string;
  readonly phrase: string;
}[] = [
  { value: 'day', label: 'Every day', phrase: 'every day' },
  { value: 'week', label: 'Every week', phrase: 'every week' },
  { value: 'fortnight', label: 'Every two weeks', phrase: 'every two weeks' },
  { value: 'month', label: 'Every month', phrase: 'every month' },
];

/** "every week", "every two weeks", … */
export function cadenceEveryPhrase(every: CadenceEvery): string {
  return CADENCE_EVERY_OPTIONS.find((option) => option.value === every)?.phrase ?? every;
}

/** A due instant as a plain local date, e.g. "22 Dec 2026". */
export function cadenceDueDate(at: number, locale?: string): string {
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString(locale, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}
