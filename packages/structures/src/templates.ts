/**
 * Starter templates (ROADMAP Phase 3): ready-made LS strings a planner can open in the
 * builder and adapt.
 *
 * A template is a recipe, not a file: it names structures and a few prompt hints, and
 * `buildTemplate` produces a complete `LsString` — ids, carry-overs and durations included —
 * from the shipped definitions. Two rules keep them honest:
 *
 * - the session invitation is the *first* structure's question, unless the template says
 *   otherwise, because that is the question the room actually hears first;
 * - a carry-over is only created when the artifact id it moves exists in the earlier
 *   structure, so a template can never reference an artifact nobody collects.
 */
import { FIFTEEN_PERCENT_SOLUTIONS_ID } from './fifteen-percent-solutions.js';
import { findStructure } from './library.js';
import { IMPROMPTU_NETWORKING_ID } from './impromptu-networking.js';
import { ONE_TWO_FOUR_ALL_ID } from './one-two-four-all.js';
import { WHAT_SO_WHAT_NOW_WHAT_ID } from './what-so-what-now-what.js';
import { parseLsString, type CarryOver, type LsString, type StringStep } from './string.js';

/** One artifact a template moves from the previous structure into this one. */
export interface TemplateCarry {
  readonly from: string;
  readonly to: string;
  readonly scope?: 'own' | 'group';
}

/** One entry of a template, before it becomes a string entry. */
export interface TemplateEntry {
  readonly structureId: string;
  /** Override the structure's own invitation for this use (kept in the result's steps). */
  readonly invitation?: string;
  /** Carry these artifacts from the previous structure into this one. */
  readonly carries?: readonly TemplateCarry[];
}

/** A starter template: a name, a summary, and the structures it strings together. */
export interface TemplateSpec {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  /** The session-wide question; defaults to the first structure's own invitation. */
  readonly invitation?: string;
  readonly entries: readonly TemplateEntry[];
}

/** The ids of the two starter templates the roadmap names. */
export const KICKOFF_TEMPLATE_ID = 'kickoff';
export const RETROSPECTIVE_TEMPLATE_ID = 'retrospective';

/**
 * "Kickoff: Impromptu Networking → 1-2-4-All → 15% Solutions": meet everybody first, then choose
 * together, then commit to a first move.
 */
const kickoff: TemplateSpec = {
  id: KICKOFF_TEMPLATE_ID,
  title: 'Kickoff: Impromptu Networking → 1-2-4-All → 15% Solutions',
  summary:
    'Open a new piece of work: the room meets each other in rotating pairs, works one question out together, and leaves with one personal first move each.',
  invitation: 'What do we want to get out of this work, and what am I willing to start?',
  entries: [
    { structureId: IMPROMPTU_NETWORKING_ID, invitation: 'What do you want from this work?' },
    {
      structureId: ONE_TWO_FOUR_ALL_ID,
      invitation:
        'Given what we heard, what would make this work worth doing — for the group and for each of us?',
      // Impromptu Networking's harvest is spoken ("What the room said"); its raw notes are not
      // carried into 1-2-4-All's solo writing.
    },
    {
      structureId: FIFTEEN_PERCENT_SOLUTIONS_ID,
      invitation:
        'What is the smallest first move you can make towards this work on your own, and what would help?',
      // Start from the released wall (the ideas), not every raw note from 1-2-4-All's steps.
      carries: [{ from: 'ideas', to: 'solo-notes', scope: 'own' }],
    },
  ],
};

/**
 * "Retrospective: What So What Now What → 15% Solutions": establish the facts and their meaning
 * together, then turn the meaning into personal next steps.
 */
const retrospective: TemplateSpec = {
  id: RETROSPECTIVE_TEMPLATE_ID,
  title: 'Retrospective: What So What Now What → 15% Solutions',
  summary:
    'Close a stretch of work: collect the facts, agree what they mean, then decide what each person can do about it without waiting for permission.',
  invitation: 'How did the last stretch of work actually go, and what do we do about it?',
  entries: [
    { structureId: WHAT_SO_WHAT_NOW_WHAT_ID },
    {
      structureId: FIFTEEN_PERCENT_SOLUTIONS_ID,
      invitation:
        'Given what we just worked out, what is one thing you could change yourself, starting next week?',
      carries: [{ from: 'next-step', to: 'solo-notes', scope: 'own' }],
    },
  ],
};

/** The starter templates a new string can begin from. */
export const TEMPLATES: readonly TemplateSpec[] = Object.freeze([kickoff, retrospective]);

/** Look a template up by id. */
export function findTemplate(id: string): TemplateSpec | undefined {
  return TEMPLATES.find((template) => template.id === id);
}

/** Does `structureId` collect an artifact with this id anywhere? */
function collectsArtifact(structureId: string, artifactId: string): boolean {
  const structure = findStructure(structureId);
  return (
    structure?.steps.some((step) =>
      step.artifacts.some((artifact) => artifact.id === artifactId),
    ) ?? false
  );
}

/** Turn a template into a complete, schema-valid string. Throws on a template that misfits. */
export function buildTemplate(template: TemplateSpec): LsString {
  const first = template.entries[0];
  if (!first) throw new Error(`template ${template.id} has no structures`);
  const steps: StringStep[] = template.entries.map((entry, index) => {
    const structure = findStructure(entry.structureId);
    if (!structure) throw new Error(`template ${template.id}: no structure ${entry.structureId}`);
    const carryOver: CarryOver[] = [];
    if (index > 0) {
      const previous = template.entries[index - 1];
      if (!previous) throw new Error(`template ${template.id}: missing ${index - 1}`);
      for (const carry of entry.carries ?? []) {
        if (!collectsArtifact(previous.structureId, carry.from)) {
          throw new Error(
            `template ${template.id}: ${previous.structureId} collects no ${carry.from}`,
          );
        }
        if (!collectsArtifact(entry.structureId, carry.to)) {
          throw new Error(`template ${template.id}: ${entry.structureId} collects no ${carry.to}`);
        }
        carryOver.push({
          fromArtifact: carry.from,
          toArtifact: carry.to,
          scope: carry.scope ?? 'own',
        });
      }
    }
    return {
      structureId: entry.structureId,
      run: 'full' as const,
      carryOver,
      ...(entry.invitation !== undefined ? { invitation: entry.invitation } : {}),
    };
  });
  const string: LsString = {
    id: template.id,
    title: template.title,
    summary: template.summary,
    invitation:
      template.invitation ??
      findStructure(first.structureId)?.invitation ??
      'What shall we work on?',
    steps,
  };
  return parseLsString(string);
}

/** The kickoff template as a string (what the builder's "Start from a template" offers). */
export function kickoffString(): LsString {
  return buildTemplate(kickoff);
}

/** The retrospective template as a string. */
export function retrospectiveString(): LsString {
  return buildTemplate(retrospective);
}
