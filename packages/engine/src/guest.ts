/**
 * The guest respondent projection (ADR 0047): what a person outside the room sees of the one
 * artifact they were invited to answer, their own values, their consent status and — only
 * when the invitation names a readback artifact — that artifact's public values, text only
 * and with no author names.
 *
 * The room never sends a guest the room state or its event stream. This projection is the
 * whole of what leaves the engine for a guest socket.
 */
import type {
  Artifact,
  ArtifactPlan,
  CardSource,
  GuestInvite,
  SessionMember,
  SessionState,
  StepPlan,
} from './model.js';
import { listOf, votesOf } from './commands/index.js';
import { parseChoiceValue, proposalVersionOf } from './consent.js';
import { isVisibleTo } from './privacy.js';
import { isGuestMember, releasedAt } from './state/index.js';
import {
  ANONYMOUS_SURVEY_MIN_RESPONSES,
  anonymousSurveyHiddenLine,
  formatSpread,
  questionLine,
  summarizeScores,
  type ScoreCriterion,
  type ScoreQuestion,
  type ScoreScale,
} from './score.js';

/** One public card a choice or card-scoring guest answers about, without its author. */
export interface GuestAskCard {
  readonly noteId: string;
  readonly text: string;
  /** Where the card's claim comes from (ADR 0074 §1), when it names one. */
  readonly source?: CardSource;
}

/** The ask a guest sees: what, where and on what scale, never the room around it. */
export interface GuestAsk {
  readonly structureName: string;
  readonly stepTitle: string;
  readonly prompt: string;
  readonly artifactId: string;
  readonly label: string;
  readonly kind: 'score' | 'choice' | 'notes';
  readonly scale?: ScoreScale;
  readonly criteria?: readonly ScoreCriterion[];
  readonly questions?: readonly ScoreQuestion[];
  readonly options?: readonly { readonly id: string; readonly label: string }[];
  readonly anonymous?: true;
  readonly multiple?: boolean;
  readonly prefix?: string;
  readonly slots?: readonly {
    readonly id: string;
    readonly label: string;
    readonly prefix?: string;
  }[];
  /** For a zoned notes artifact: the column a guest card may take (ADR 0040 §6, ADR 0055). */
  readonly zones?: readonly {
    readonly id: string;
    readonly label: string;
    readonly prompt?: string;
  }[];
  readonly cards?: readonly GuestAskCard[];
  /** For a notes artifact that takes sources (ADR 0074 §1): whether a guest card may or must name one. */
  readonly sources?: 'optional' | 'required';
  /**
   * For a notes artifact the step deals round by round (`routing.of`): its cards are fixed for
   * the round, so no new card is written and none is torn off; edits are still allowed.
   */
  readonly dealt?: true;
}

/** The public readback lines a guest may see when the invitation names an artifact. */
export interface GuestReadBack {
  readonly stepId: string;
  readonly artifactId: string;
  readonly label: string;
  readonly lines: readonly string[];
}

/** What a guest socket is sent: the ask, own answers, consent and optional readback. */
export interface GuestView {
  readonly peer: string;
  readonly name: string;
  readonly roomTitle: string;
  readonly ask: GuestAsk;
  readonly consented: boolean;
  readonly open: boolean;
  readonly values: readonly Artifact[];
  readonly readBack?: GuestReadBack;
}

interface Declaration {
  readonly structureName: string;
  readonly structureId: string;
  /** The string entry that holds this structure run (the one whose outputs match). */
  readonly entry: number;
  readonly stepIndex: number;
  readonly step: StepPlan;
  readonly artifact: ArtifactPlan;
}

/** The string entry holding a structure id: current when it runs now, else the latest prior. */
function entryOf(state: SessionState, structureId: string): number {
  const entries = state.string.steps.flatMap((entry, index) =>
    entry.structureId === structureId ? [index] : [],
  );
  if (entries.length === 0) return -1;
  const current = state.stringIndex;
  if (current !== null && entries.includes(current)) return current;
  if (current !== null) {
    const prior = entries.filter((index) => index <= current);
    if (prior.length > 0) return prior[prior.length - 1] as number;
  }
  return entries[0] as number;
}

/** Find a step/artifact in the carried string, with the entry its values belong to. */
function declarationIn(
  state: SessionState,
  stepId: string,
  artifactId: string,
): Declaration | undefined {
  for (const structure of state.string.structures) {
    const stepIndex = structure.steps.findIndex((step) => step.id === stepId);
    if (stepIndex < 0) continue;
    const step = structure.steps[stepIndex] as StepPlan;
    const artifact = step.artifacts.find((candidate) => candidate.id === artifactId);
    if (artifact !== undefined) {
      return {
        structureName: structure.title,
        structureId: structure.id,
        entry: entryOf(state, structure.id),
        stepIndex,
        step,
        artifact,
      };
    }
  }
  return undefined;
}

/** Whether the guest's step/artifact is open for answers right now. */
function isOpen(state: SessionState, declared: Declaration, guest: GuestInvite): boolean {
  if (!state.current || state.summary !== null) return false;
  if (state.stringIndex !== null && declared.entry >= 0 && state.stringIndex !== declared.entry) {
    return false;
  }
  if (state.current.structureId !== declared.structureId) return false;
  if (state.current.stepIndex !== declared.stepIndex) return false;
  if (state.cohorts !== null) return false;
  if (state.gate !== null && state.gate.stepId === guest.stepId && state.gate.closed !== null) {
    return false;
  }
  if (
    declared.artifact.kind === 'score' &&
    declared.artifact.anonymous === true &&
    (declared.artifact.held !== true || releasedAt(state, guest.stepId, guest.artifactId))
  ) {
    return false;
  }
  return true;
}

/** Latest live value per (owner, noteId or artifact) from both the step and the record. */
function latestValues(
  state: SessionState,
  stepId: string,
  artifactId: string,
  entry: number | null,
): Artifact[] {
  const latest = new Map<string, Artifact>();
  for (const value of [...state.outputs, ...state.artifacts]) {
    if (value.stepId !== stepId || value.artifactId !== artifactId) continue;
    if (entry !== null && value.entry !== undefined && value.entry !== entry) continue;
    const key = `${value.owner}\u0000${value.noteId ?? ''}`;
    const seen = latest.get(key);
    if (seen === undefined || value.updatedAt >= seen.updatedAt) latest.set(key, value);
  }
  return [...latest.values()].filter((value) => value.deleted !== true);
}

/** Public card texts of a step's notes artifact (visible to everyone, no authors). */
function publicCards(
  state: SessionState,
  stepId: string,
  artifactId: string | undefined,
  entry: number,
): GuestAskCard[] {
  if (artifactId === undefined) return [];
  const cards: GuestAskCard[] = [];
  const seen = new Set<string>();
  for (const value of latestValues(state, stepId, artifactId, entry >= 0 ? entry : null)) {
    if (value.noteId === undefined) continue;
    if (seen.has(value.noteId)) continue;
    if (!isVisibleTo(state, value, null)) continue;
    seen.add(value.noteId);
    cards.push({
      noteId: value.noteId,
      text: value.text,
      ...(value.source !== undefined ? { source: value.source } : {}),
    });
  }
  return cards;
}

/** Plain public lines of a readback artifact: text only, no owner names. */
function readBackLines(
  state: SessionState,
  stepId: string,
  artifactId: string,
  declared: Declaration,
): string[] {
  const values = latestValues(
    state,
    stepId,
    artifactId,
    declared.entry >= 0 ? declared.entry : null,
  ).filter((value) => isVisibleTo(state, value, null));
  const artifact = declared.artifact;
  switch (artifact.kind) {
    case 'notes':
      return values.map((value) => value.text);
    case 'list':
      return values.flatMap((value) => listOf(value));
    case 'commitment':
      return values.map((value) =>
        value.due === undefined || value.due === ''
          ? value.text
          : `${value.text} — by ${value.due}`,
      );
    case 'choice': {
      const cards = new Map(
        publicCards(state, stepId, artifact.of, declared.entry).map((card) => [
          card.noteId,
          card.text,
        ]),
      );
      const cardVersions = new Map(
        latestValues(state, stepId, artifact.of ?? '', declared.entry >= 0 ? declared.entry : null)
          .filter((value) => value.noteId !== undefined && isVisibleTo(state, value, null))
          .map((value) => [value.noteId as string, proposalVersionOf(value)] as const),
      );
      return values.flatMap((value) =>
        Object.entries(parseChoiceValue(value.text).current).flatMap(([noteId, choice]) => {
          if (choice.version !== (cardVersions.get(noteId) ?? 1)) return [];
          const label =
            (artifact.options ?? []).find((candidate) => candidate.id === choice.option)?.label ??
            choice.option;
          return [`“${cards.get(noteId) ?? 'a card'}”: ${label}`];
        }),
      );
    }
    case 'score': {
      if (artifact.scale === undefined) return [];
      const summary = summarizeScores({ ...artifact, scale: artifact.scale }, values);
      if (!summary.released) return [];
      const lines: string[] = [];
      if (artifact.questions !== undefined) {
        for (const question of artifact.questions) {
          const spread = summary.answers[question.id];
          if (spread === undefined) continue;
          if (artifact.anonymous === true && spread.count < ANONYMOUS_SURVEY_MIN_RESPONSES) {
            lines.push(questionLine(question.label, anonymousSurveyHiddenLine()));
            continue;
          }
          if (spread.count === 0) continue;
          lines.push(questionLine(question.label, formatSpread(artifact.scale, spread)));
        }
        return lines;
      }
      const cards = new Map(
        publicCards(state, stepId, artifact.of, declared.entry).map((card) => [
          card.noteId,
          card.text,
        ]),
      );
      for (const [noteId, spreads] of Object.entries(summary.cards)) {
        const text = cards.get(noteId) ?? 'a card';
        for (const criterion of artifact.criteria ?? []) {
          const spread = spreads[criterion.id];
          if (spread === undefined || spread.count === 0) continue;
          lines.push(`“${text}” — ${criterion.label}: ${formatSpread(artifact.scale, spread)}`);
        }
      }
      return lines;
    }
    case 'position':
      return values.flatMap((value) => {
        let parsed: Record<string, unknown>;
        try {
          parsed = JSON.parse(value.text) as Record<string, unknown>;
        } catch {
          return [];
        }
        if (typeof parsed !== 'object' || parsed === null) return [];
        return Object.entries(parsed).flatMap(([axis, raw]) =>
          typeof raw === 'number' ? [`${axis}: ${Math.round(raw * 100)}%`] : [],
        );
      });
    case 'votes': {
      const cards = new Map(
        publicCards(state, stepId, artifact.of, declared.entry).map((card) => [
          card.noteId,
          card.text,
        ]),
      );
      const totals = new Map<string, number>();
      for (const value of values) {
        for (const dot of votesOf(value)) {
          if (dot.side !== 'yes') continue;
          const label =
            dot.note === undefined
              ? (artifact.label ?? artifact.id)
              : `“${cards.get(dot.note) ?? 'a card'}”`;
          totals.set(label, (totals.get(label) ?? 0) + (artifact.step ?? 1));
        }
      }
      return [...totals].map(
        ([label, count]) => `${label}: ${count} ${count === 1 ? 'dot' : 'dots'}`,
      );
    }
    default:
      return [];
  }
}

/** The guest's own live answers on their invited artifact. */
function ownValues(
  state: SessionState,
  peer: string,
  guest: GuestInvite,
  entry: number,
): Artifact[] {
  return latestValues(state, guest.stepId, guest.artifactId, entry >= 0 ? entry : null).filter(
    (value) => value.owner === peer,
  );
}

/**
 * The projection a guest socket may see: their ask, own values, consent and optional
 * readback. Null for a peer who is not a guest or whose artifact is not in the string.
 */
export function guestViewOf(state: SessionState, peer: string): GuestView | null {
  const member: SessionMember | undefined = state.roster.find(
    (candidate) => candidate.peer === peer,
  );
  if (member === undefined || !isGuestMember(member) || member.guest === undefined) return null;
  const guest = member.guest;
  const declared = declarationIn(state, guest.stepId, guest.artifactId);
  if (declared === undefined) return null;
  const kind = declared.artifact.kind;
  if (kind !== 'score' && kind !== 'choice' && kind !== 'notes') return null;
  const cards =
    kind === 'choice' || (kind === 'score' && declared.artifact.questions === undefined)
      ? publicCards(state, guest.stepId, declared.artifact.of, declared.entry)
      : undefined;
  const ask: GuestAsk = {
    structureName: declared.structureName,
    stepTitle: declared.step.title,
    prompt: declared.step.prompt,
    artifactId: declared.artifact.id,
    label: declared.artifact.label ?? declared.artifact.id,
    kind,
    ...(declared.artifact.scale !== undefined ? { scale: declared.artifact.scale } : {}),
    ...(declared.artifact.criteria !== undefined ? { criteria: declared.artifact.criteria } : {}),
    ...(declared.artifact.questions !== undefined
      ? { questions: declared.artifact.questions }
      : {}),
    ...(declared.artifact.options !== undefined ? { options: declared.artifact.options } : {}),
    ...(declared.artifact.anonymous === true ? { anonymous: true } : {}),
    ...(declared.artifact.multiple === true ? { multiple: true } : {}),
    ...(declared.artifact.prefix !== undefined ? { prefix: declared.artifact.prefix } : {}),
    ...(declared.artifact.slots !== undefined ? { slots: declared.artifact.slots } : {}),
    ...(declared.artifact.zones !== undefined
      ? {
          zones: declared.artifact.zones.map((zone) => ({
            id: zone.id,
            label: zone.label ?? zone.id,
            ...(zone.prompt !== undefined ? { prompt: zone.prompt } : {}),
          })),
        }
      : {}),
    ...(cards !== undefined ? { cards } : {}),
    ...(kind === 'notes' && declared.artifact.sources !== undefined
      ? { sources: declared.artifact.sources }
      : {}),
    ...(kind === 'notes' && declared.step.routing?.of === declared.artifact.id
      ? { dealt: true as const }
      : {}),
  };
  let readBack: GuestReadBack | undefined;
  if (guest.readBack !== undefined) {
    const back = declarationIn(state, guest.readBack.stepId, guest.readBack.artifactId);
    if (back !== undefined) {
      readBack = {
        stepId: guest.readBack.stepId,
        artifactId: guest.readBack.artifactId,
        label: back.artifact.label ?? back.artifact.id,
        lines: readBackLines(state, guest.readBack.stepId, guest.readBack.artifactId, back),
      };
    }
  }
  return {
    peer: member.peer,
    name: member.name,
    roomTitle: state.string.title,
    ask,
    consented: guest.consentedAt !== undefined,
    open: isOpen(state, declared, guest),
    values: ownValues(state, member.peer, guest, declared.entry),
    ...(readBack !== undefined ? { readBack } : {}),
  };
}
