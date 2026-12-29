import {
  charterValueText,
  type ActiveCharterField,
  type CharterFieldName,
  type CharterValues,
} from '@libcon/engine';

/** Human labels for the charter fields in the frame and console (ADR 0071). */
export const CHARTER_FIELD_LABELS: Readonly<Record<CharterFieldName, string>> = {
  name: 'Name',
  aim: 'Aim',
  visibility: 'Visibility',
  joinRule: 'Who may join',
  size: 'Group size',
  identity: 'Identity',
  agents: 'Agents’ ceiling',
  languages: 'Languages',
  nudges: 'Private nudge',
  oneSeatPerModel: 'One seat per model',
};

/** One row of the frame's "Who we are" section (ADR 0071 §2). */
export interface FrameCharterRow {
  readonly field: CharterFieldName;
  readonly label: string;
  readonly value: string;
  readonly meta: string;
}

/** The charter fields in force as the frame's "Who we are" rows. */
export function frameCharterRows(fields: readonly ActiveCharterField[]): FrameCharterRow[] {
  return fields.map((entry) => {
    const parts: string[] = [];
    if (entry.by !== undefined) parts.push(`agreed by ${entry.by}`);
    if (entry.review !== undefined) parts.push(`review ${entry.review}`);
    return {
      field: entry.field,
      label: CHARTER_FIELD_LABELS[entry.field],
      value: charterValueText(entry.field, entry.value),
      meta: parts.join('; '),
    };
  });
}

/** How many human members the roster holds over the charter's agreed size (0 when within). */
export function overAgreedSize(view: {
  readonly charter: CharterValues | null;
  readonly roster: readonly { readonly agent: boolean; readonly guest?: true }[];
}): number {
  const size = view.charter?.size;
  if (size === undefined) return 0;
  const humans = view.roster.filter(
    (member) => member.agent !== true && member.guest !== true,
  ).length;
  return Math.max(0, humans - size);
}
