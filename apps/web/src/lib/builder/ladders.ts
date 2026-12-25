/**
 * The builder's two question ladders: "Where is the group stuck?" (the nine work rungs) and
 * "How is the team doing?" (the seven team conditions, ADR 0045), with the short labels a
 * structure's glyph line shows.
 */
import type { TeamCondition } from '@libcon/protocol';
import type { StuckRung } from '@libcon/structures';

/** One rung of the builder's question ladder: the rung id and the plain question asked. */
export interface StuckQuestion {
  readonly rung: StuckRung;
  readonly question: string;
}

/** The short name of each rung, for the line beside a structure's glyph ("Understand · Choose"). */
export const STUCK_RUNG_LABELS: Readonly<Record<StuckRung, string>> = Object.freeze({
  connect: 'Connect',
  purpose: 'Purpose',
  understand: 'Understand',
  problem: 'Problem',
  ideas: 'Ideas',
  test: 'Test',
  choose: 'Choose',
  commit: 'Commit',
  divided: 'Divided',
});

/** The rung names of a structure, joined with a dot: "Understand · Choose". */
export function rungLabels(serves: readonly StuckRung[] | undefined): string {
  return (serves ?? []).map((rung) => STUCK_RUNG_LABELS[rung]).join(' · ');
}

/** One condition of the builder's team-conditions ladder: its id and the plain question asked. */
export interface TeamQuestion {
  readonly condition: TeamCondition;
  readonly question: string;
}

/** The short name of each team condition, for the line beside a structure's glyph. */
export const TEAM_CONDITION_LABELS: Readonly<Record<TeamCondition, string>> = Object.freeze({
  roles: 'Roles',
  direction: 'Direction',
  support: 'Support',
  health: 'Health',
  collaborate: 'Collaborate',
  communicate: 'Communicate',
  recognition: 'Recognition',
});

/** The team-condition names of a structure, joined with a dot: "Support · Health". */
export function conditionLabels(tends: readonly TeamCondition[] | undefined): string {
  return (tends ?? []).map((condition) => TEAM_CONDITION_LABELS[condition]).join(' · ');
}

/**
 * "Where is the group stuck?" as the builder asks it: the nine rungs in ladder order, each as
 * one plain question. The first question the group cannot answer "yes" to is where to start;
 * `divided` can be asked at any point.
 */
export const STUCK_LADDER: readonly StuckQuestion[] = Object.freeze([
  { rung: 'connect', question: "Do people know each other and why they're here?" },
  { rung: 'purpose', question: 'Do we share a purpose or goal?' },
  { rung: 'understand', question: 'Do we understand the situation?' },
  { rung: 'problem', question: 'Do we know the real problem?' },
  { rung: 'ideas', question: 'Do we have enough ideas?' },
  { rung: 'test', question: 'Have we tested the ideas?' },
  { rung: 'choose', question: 'Have we chosen?' },
  { rung: 'commit', question: "Does everyone know what they'll do?" },
  { rung: 'divided', question: 'Are we divided?' },
] as const);

/**
 * "How is the team doing?" as the builder asks it (ADR 0045): the seven operating conditions
 * in ladder order, each as one plain question. The first question the team cannot answer
 * "yes" to is where the work starts.
 */
export const TEAM_LADDER: readonly TeamQuestion[] = Object.freeze([
  { condition: 'roles', question: 'Do we know who does what and who decides?' },
  { condition: 'direction', question: 'Do we share a direction and know what matters most?' },
  { condition: 'support', question: 'Can we ask for help and get it?' },
  { condition: 'health', question: 'Can we be honest, disagree and recover without blame?' },
  { condition: 'collaborate', question: 'Does our work fit together across people and teams?' },
  { condition: 'communicate', question: 'Do we share what each other needs in time to act?' },
  { condition: 'recognition', question: 'Is good work seen and appreciated?' },
] as const);
