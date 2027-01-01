/**
 * The pure rules of the statement builder (`StatementBuilder.svelte`, ADR 0035 §8): the
 * slot prefixes a composer shows, the per-slot dot allocation, and the sentence assembled from
 * each slot's most-voted card. A tie for the lead goes to the card written first, so every peer
 * assembles the same sentence; the result names the tie so the room can see it. `statementReading`
 * says all of it in one value for a reader without the surface.
 */

import {
  parseScoreText,
  votesOf,
  type Artifact,
  type SessionState,
  type StepPlan,
} from '@libcon/engine';

/** One column of a slotted notes artifact. */
export interface SlotLike {
  readonly id: string;
  readonly label: string;
  readonly prefix?: string;
}

/** One slotted card as the assembly reads it. */
export interface StatementCardInput {
  readonly artifactId: string;
  readonly noteId: string;
  readonly owner: string;
  readonly ownerName: string;
  readonly text: string;
  readonly slot: string;
  readonly dots: number;
}

/** A card with its write-order position, ranked among its slot's cards. */
export interface RankedStatementCard extends StatementCardInput {
  readonly order: number;
}

/** One slot's cards and its leading card. */
export interface SlotPick {
  readonly slot: string;
  readonly label: string;
  /** The slot's cards, most dots first, then written order. */
  readonly cards: readonly RankedStatementCard[];
  /** The card that represents the slot, or null while the slot is empty. */
  readonly winner: RankedStatementCard | null;
  /** The cards sharing the lead when there is a tie; empty when the lead is clear or empty. */
  readonly tied: readonly RankedStatementCard[];
}

/** One piece of the assembled sentence: fixed template text, or a slot's chosen card. */
export type SentencePart =
  | { readonly kind: 'text'; readonly text: string }
  | {
      readonly kind: 'slot';
      readonly slot: string;
      readonly label: string;
      /** The winner's text, or `[Label]` for an empty slot (never a raw `{id}` token). */
      readonly text: string;
      readonly missing: boolean;
    };

/** The whole assembled sentence and what is still missing from it. */
export interface AssembledStatement {
  readonly slots: readonly SlotPick[];
  /**
   * The template with each slot's winner substituted; an empty slot shows its slot label as a
   * visible gap (`[Label]`), never a raw `{id}` token.
   */
  readonly sentence: string;
  /** The sentence split into template text and slot pieces, so a surface can style a gap. */
  readonly parts: readonly SentencePart[];
  readonly complete: boolean;
  /** Slot ids with no card to fill them. */
  readonly missing: readonly string[];
  /** Slot ids whose lead was tied and settled by write order. */
  readonly tiedSlots: readonly string[];
}

/** The text a composer shows before the cursor and stores at the front of the card. */
export function slotPrefix(
  artifact: { readonly prefix?: string; readonly slots?: readonly SlotLike[] },
  slotId: string,
): string {
  const slot = artifact.slots?.find((candidate) => candidate.id === slotId);
  return `${artifact.prefix ?? ''}${slot?.prefix ?? ''}`;
}

/** What the composer field holds for a stored card that already starts with the prefix. */
export function slotTail(text: string, prefix: string): string {
  return prefix !== '' && text.startsWith(prefix) ? text.slice(prefix.length) : text;
}

/** The full sentence stored for what is typed in a slot, with the prefix included once. */
export function slotFullText(typed: string, prefix: string): string {
  const trimmed = typed.trim();
  if (trimmed === '') return '';
  if (prefix !== '' && !trimmed.startsWith(prefix)) return `${prefix}${trimmed}`;
  return trimmed;
}

/** The dots one card has drawn, from the visible dot counts. */
export interface DotCountLike {
  readonly forOwner: string;
  readonly forId: string;
  readonly forNote?: string;
  readonly dots: number;
  readonly voters: readonly string[];
}

/** One dot this person cast, as `view.myDots` reports it. */
export interface DotLike {
  readonly forOwner: string;
  readonly forId: string;
  readonly forNote?: string;
}

/** The identity a dot targets: one card of a notes artifact. */
export interface CardTarget {
  readonly artifactId: string;
  readonly noteId: string;
  readonly owner: string;
}

function dotMatches(dot: DotLike, card: CardTarget): boolean {
  return (
    dot.forOwner === card.owner && dot.forId === card.artifactId && dot.forNote === card.noteId
  );
}

/** How many visible dots one card has. */
export function cardDotCount(card: CardTarget, dots: readonly DotCountLike[]): number {
  return dots.find((dot) => dotMatches(dot, card))?.dots ?? 0;
}

/** Who cast a card's visible dots. */
export function cardVoters(card: CardTarget, dots: readonly DotCountLike[]): readonly string[] {
  return dots.find((dot) => dotMatches(dot, card))?.voters ?? [];
}

/** How many dots this person has on one card (the only count safe before a held vote opens). */
export function myCardDots(card: CardTarget, myDots: readonly DotLike[]): number {
  return myDots.filter((dot) => dotMatches(dot, card)).length;
}

/** How many dots this person has spent in one slot. */
export function dotsUsedInSlot(
  slotId: string,
  cards: readonly (CardTarget & { readonly slot?: string })[],
  myDots: readonly DotLike[],
): number {
  let used = 0;
  for (const dot of myDots) {
    if (cards.some((card) => card.slot === slotId && dotMatches(dot, card))) used += 1;
  }
  return used;
}

/** A per-slot votes declaration's limits: dots per slot and, when capped, dots per card. */
export interface SlotAllocation {
  readonly dots: number;
  readonly perCard: number | null;
}

/** The dots one slot allows at the votes artifact's step and max-per-entry. */
export function slotAllocation(votes: {
  readonly jar?: number;
  readonly step?: number;
  readonly maxPerEntry?: number;
}): SlotAllocation {
  const step = Math.max(1, votes.step ?? 1);
  const allocation = votes.jar ?? 3;
  const dots = Math.max(0, Math.floor(allocation / step));
  const perCard =
    votes.maxPerEntry === undefined ? null : Math.max(0, Math.floor(votes.maxPerEntry / step));
  return { dots, perCard };
}

/** Whether another dot may be added to a card in its slot. */
export function canAddDot(state: {
  readonly usedInSlot: number;
  readonly allowedInSlot: number;
  readonly myOnCard: number;
  readonly perCard: number | null;
}): boolean {
  if (state.allowedInSlot <= 0) return false;
  if (state.usedInSlot >= state.allowedInSlot) return false;
  if (state.perCard !== null && state.myOnCard >= state.perCard) return false;
  return true;
}

/** One slot's cards, most dots first; a tie keeps the order the cards were written in. */
export function rankSlotCards(cards: readonly StatementCardInput[]): RankedStatementCard[] {
  return cards
    .map((card, order) => ({ ...card, order }))
    .sort((a, b) => b.dots - a.dots || a.order - b.order);
}

/** Each slot's ranked cards and leading card, in the slots' declared order. */
export function slotPicks(
  slots: readonly SlotLike[],
  cards: readonly StatementCardInput[],
): SlotPick[] {
  const ordered = cards.map((card, order) => ({ ...card, order }));
  return slots.map((slot) => {
    const ranked = ordered
      .filter((card) => card.slot === slot.id)
      .sort((a, b) => b.dots - a.dots || a.order - b.order);
    const winner = ranked[0] ?? null;
    const tied = winner === null ? [] : ranked.filter((card) => card.dots === winner.dots);
    return {
      slot: slot.id,
      label: slot.label,
      cards: ranked,
      winner,
      tied: tied.length > 1 ? tied : [],
    };
  });
}

/** The visible label of a slot, falling back to its id only when a plan declares no label. */
function slotLabel(pick: SlotPick): string {
  const label = pick.label.trim();
  return label !== '' ? label : pick.slot;
}

/**
 * A card's text without the words the template has just said: a writer who starts a Why card with
 * "so that" would otherwise read "so that so that". Only whole words right before the slot count.
 */
function withoutRepeat(before: string, text: string): string {
  const said = before.toLowerCase().split(/\s+/).filter(Boolean);
  const words = text.split(/\s+/);
  for (let count = Math.min(said.length, words.length - 1); count > 0; count -= 1) {
    const opening = words.slice(0, count).join(' ').toLowerCase();
    if (said.slice(-count).join(' ') === opening) return words.slice(count).join(' ');
  }
  return text;
}

/**
 * The assembled sentence split into pieces: template text and each slot's winner, or a visible
 * `[Label]` gap for an empty slot. Never emits a raw `{id}` placeholder for people to see.
 */
export function sentenceParts(
  template: string | undefined,
  picks: readonly SlotPick[],
): readonly SentencePart[] {
  if (template === undefined || template.trim() === '') {
    const parts: SentencePart[] = [];
    picks.forEach((pick, index) => {
      if (index > 0) parts.push({ kind: 'text', text: ' ' });
      const label = slotLabel(pick);
      const text = pick.winner?.text.trim();
      parts.push(
        text !== undefined && text !== ''
          ? { kind: 'slot', slot: pick.slot, label, text, missing: false }
          : { kind: 'slot', slot: pick.slot, label, text: `[${label}]`, missing: true },
      );
    });
    return parts;
  }
  const bySlot = new Map(picks.map((pick) => [pick.slot, pick]));
  const parts: SentencePart[] = [];
  let last = 0;
  for (const match of template.matchAll(/\{([^{}]*)\}/g)) {
    const at = match.index ?? 0;
    const before = template.slice(last, at);
    if (before !== '') parts.push({ kind: 'text', text: before });
    const id = match[1] ?? '';
    const pick = bySlot.get(id);
    const label = pick === undefined ? id : slotLabel(pick);
    const text = pick?.winner?.text.trim();
    parts.push(
      text !== undefined && text !== ''
        ? { kind: 'slot', slot: id, label, text: withoutRepeat(before, text), missing: false }
        : { kind: 'slot', slot: id, label, text: `[${label}]`, missing: true },
    );
    last = at + match[0].length;
  }
  if (last < template.length) parts.push({ kind: 'text', text: template.slice(last) });
  return parts;
}

/** Fill a sentence template from the slot winners; an empty slot shows `[Label]`. */
export function assembleSentence(template: string | undefined, picks: readonly SlotPick[]): string {
  return sentenceParts(template, picks)
    .map((part) => part.text)
    .join('')
    .trim();
}

/**
 * The yes-dots each card of a slotted notes artifact drew in the per-slot vote that decides
 * the statement: the newest step's per-slot votes with any dot on those cards, so a rework
 * round's vote replaces the first one rather than adding to it. A rework round nobody voted
 * in leaves the earlier vote standing.
 */
export function slotDotCounts(
  steps: readonly StepPlan[],
  notesId: string,
  values: readonly Artifact[],
): Map<string, number> {
  const counted = (stepId: string, artifactId: string): Map<string, number> => {
    const counts = new Map<string, number>();
    for (const value of values) {
      if (value.stepId !== stepId || value.artifactId !== artifactId || value.deleted === true) {
        continue;
      }
      for (const dot of votesOf(value)) {
        if (dot.side !== 'yes' || dot.note === undefined || dot.entry !== notesId) continue;
        counts.set(dot.note, (counts.get(dot.note) ?? 0) + 1);
      }
    }
    return counts;
  };
  for (const step of [...steps].reverse()) {
    for (const artifact of step.artifacts) {
      if (artifact.kind !== 'votes' || artifact.perSlot !== true) continue;
      const counts = counted(step.id, artifact.id);
      if (counts.size > 0) return counts;
    }
  }
  return new Map();
}

/** Assemble the whole statement from each slot's most-voted card. */
export function assembleStatement(
  template: string | undefined,
  slots: readonly SlotLike[],
  cards: readonly StatementCardInput[],
): AssembledStatement {
  const picks = slotPicks(slots, cards);
  const missing = picks.filter((pick) => pick.winner === null).map((pick) => pick.slot);
  const tiedSlots = picks.filter((pick) => pick.tied.length > 0).map((pick) => pick.slot);
  const parts = sentenceParts(template, picks);
  return {
    slots: picks,
    sentence: parts
      .map((part) => part.text)
      .join('')
      .trim(),
    parts,
    complete: slots.length > 0 && missing.length === 0,
    missing,
    tiedSlots,
  };
}

/** What the room has put together so far, slot by slot, for a reader without the surface. */
export interface StatementReading {
  readonly artifactId: string;
  /** The sentence as it stands, each slot filled by its leading card. */
  readonly sentence: string;
  readonly slots: readonly {
    readonly slot: string;
    readonly label: string;
    readonly noteId?: string;
    readonly text?: string;
    readonly dots: number;
    /** On a second reading, what this slot said on the first one, when it says something else now. */
    readonly was?: string;
    /** The other cards with as many dots, when the lead is tied. */
    readonly tiedWith?: readonly { readonly noteId: string; readonly text: string }[];
    /** How a tie was settled: the card written first stands. */
    readonly tieRule?: string;
  }[];
  /** The latest fit answers by question, once anybody gave one. */
  readonly fit?: readonly {
    readonly question: string;
    readonly label: string;
    readonly green: number;
    readonly amber: number;
    readonly red: number;
  }[];
  /** What members wrote beside the statement: what would make a slot fit. */
  readonly reasons?: readonly { readonly ownerName: string; readonly text: string }[];
}

/** One slot a rework changed: its words on the first reading ('' when it was empty). */
export interface StatementChange {
  readonly slot: string;
  readonly label: string;
  readonly was: string;
}

/**
 * What a rework changed in the statement, for the step that reads it again: every slot whose words
 * differ from the first reading's, whether another card was chosen or the same card was reworded.
 * Undefined on a first reading and in every other step; empty when the rework changed nothing.
 */
export function statementChanges(state: SessionState): readonly StatementChange[] | undefined {
  const entry = state.stringIndex;
  const structure = state.string.structures.find(
    (candidate) => candidate.id === state.current?.structureId,
  );
  const step = structure?.steps[state.current?.stepIndex ?? -1];
  const back = step?.reworkLoop?.back;
  if (structure === undefined || step === undefined || back === undefined) return undefined;
  const returned = (state.stepVisits ?? []).some(
    (visit) =>
      visit.stringIndex === entry &&
      visit.structureId === structure.id &&
      visit.stepId === step.id &&
      visit.count > 1,
  );
  const declared = step.artifacts.find(
    (artifact) => artifact.kind === 'notes' && (artifact.slots?.length ?? 0) > 0,
  );
  if (!returned || declared?.slots === undefined) return undefined;
  const open = state.outputs.filter(
    (value) =>
      value.held !== true &&
      value.withheld === undefined &&
      (value.entry === undefined || value.entry === entry),
  );
  // The cards as they stood when the rework began: each at its newest copy from an earlier step.
  const backAt = structure.steps.findIndex((candidate) => candidate.id === back);
  const earlier = structure.steps.slice(0, Math.max(0, backAt));
  const cards = new Map<string, Artifact>();
  for (const prior of earlier) {
    for (const value of open) {
      if (value.stepId !== prior.id || value.artifactId !== declared.id) continue;
      if (value.noteId !== undefined) cards.set(value.noteId, value);
    }
  }
  const dots = slotDotCounts(earlier, declared.id, open);
  const before = slotPicks(
    declared.slots,
    [...cards.values()].flatMap((value) => statementCard(value, dots, value.owner)),
  );
  const dotsNow = slotDotCounts(structure.steps, declared.id, open);
  const now = slotPicks(
    declared.slots,
    state.artifacts.flatMap((value) =>
      value.stepId !== step.id ||
      value.artifactId !== declared.id ||
      value.held === true ||
      value.withheld !== undefined
        ? []
        : statementCard(value, dotsNow, value.owner),
    ),
  );
  return before.flatMap((pick, index) => {
    const was = pick.winner?.text ?? '';
    return was === (now[index]?.winner?.text ?? '')
      ? []
      : [{ slot: pick.slot, label: pick.label, was }];
  });
}

/** One card of a slot as the statement reads it, or nothing for a card torn off or in no slot. */
function statementCard(
  value: Artifact,
  dots: ReadonlyMap<string, number>,
  ownerName: string,
): StatementCardInput[] {
  if (value.noteId === undefined || value.slot === undefined || value.deleted === true) return [];
  return [
    {
      artifactId: value.artifactId,
      noteId: value.noteId,
      owner: value.owner,
      ownerName,
      text: value.text,
      slot: value.slot,
      dots: dots.get(value.noteId) ?? 0,
    },
  ];
}

/**
 * The assembled statement of the running step: the leading card of each slot by the newest open
 * per-slot vote, every tie and its rule, and the answers of the survey that can send the room to
 * rework. Undefined while no such vote has opened, so a sealed ballot is never read early.
 */
export function statementReading(state: SessionState): StatementReading | undefined {
  const entry = state.stringIndex;
  const structure = state.string.structures.find(
    (candidate) => candidate.id === state.current?.structureId,
  );
  const step = structure?.steps[state.current?.stepIndex ?? -1];
  const declared = step?.artifacts.find(
    (artifact) => artifact.kind === 'notes' && (artifact.slots?.length ?? 0) > 0,
  );
  if (structure === undefined || step === undefined || declared?.slots === undefined) {
    return undefined;
  }
  const open = state.outputs.filter(
    (value) =>
      value.held !== true &&
      value.deleted !== true &&
      (value.entry === undefined || value.entry === entry),
  );
  const dots = slotDotCounts(structure.steps, declared.id, open);
  if (dots.size === 0) return undefined;
  const nameOf = (peer: string): string =>
    state.roster.find((member) => member.peer === peer)?.name ?? peer;
  const cards = state.artifacts.flatMap((value) =>
    value.stepId !== step.id ||
    value.artifactId !== declared.id ||
    value.held === true ||
    value.withheld !== undefined
      ? []
      : statementCard(value, dots, nameOf(value.owner)),
  );
  const changes = new Map(statementChanges(state)?.map((change) => [change.slot, change.was]));
  const assembled = assembleStatement(declared.sentence, declared.slots, cards);
  // While the fit step runs, its answers are sealed, and an earlier reading's were about cards
  // the room has reworked since: count only what this reading has released.
  const fit = fitAnswers(
    structure.steps,
    step.reworkLoop === undefined
      ? open
      : state.artifacts.filter((value) => value.held !== true && value.deleted !== true),
  );
  const beside = new Set(
    step.artifacts.flatMap((artifact) =>
      artifact.kind === 'notes' && artifact.slots === undefined && artifact.writer === undefined
        ? [artifact.id]
        : [],
    ),
  );
  const reasons = state.artifacts.flatMap((value) =>
    value.stepId === step.id &&
    beside.has(value.artifactId) &&
    value.text !== '' &&
    value.deleted !== true &&
    value.held !== true &&
    value.withheld === undefined
      ? [{ ownerName: nameOf(value.owner), text: value.text }]
      : [],
  );
  return {
    artifactId: declared.id,
    sentence: assembled.sentence,
    slots: assembled.slots.map((pick) => ({
      slot: pick.slot,
      label: pick.label,
      ...(pick.winner !== null ? { noteId: pick.winner.noteId, text: pick.winner.text } : {}),
      dots: pick.winner?.dots ?? 0,
      ...(changes.has(pick.slot) ? { was: changes.get(pick.slot) ?? '' } : {}),
      ...(pick.winner !== null && pick.winner.dots === 0
        ? { tieRule: 'no votes in this slot: the card written first stands until the room votes' }
        : {}),
      ...(pick.tied.length > 0 && (pick.winner?.dots ?? 0) > 0
        ? {
            tiedWith: pick.tied
              .filter((card) => card.noteId !== pick.winner?.noteId)
              .map((card) => ({ noteId: card.noteId, text: card.text })),
            tieRule: 'the card written first stands until the room votes again',
          }
        : {}),
    })),
    ...(fit !== undefined ? { fit } : {}),
    ...(reasons.length > 0 ? { reasons } : {}),
  };
}

/** The red / amber / green counts of the survey a `reworkLoop` reads, or undefined before any. */
function fitAnswers(
  steps: readonly StepPlan[],
  values: readonly Artifact[],
): StatementReading['fit'] {
  const asking = steps.find((step) => step.reworkLoop !== undefined);
  const survey = asking?.artifacts.find((artifact) => artifact.id === asking.reworkLoop?.survey);
  if (asking === undefined || survey?.questions === undefined) return undefined;
  const answers = values.flatMap((value) =>
    value.stepId === asking.id && value.artifactId === survey.id
      ? [parseScoreText(value.text)?.answers ?? {}]
      : [],
  );
  if (!answers.some((answer) => Object.keys(answer).length > 0)) return undefined;
  const count = (question: string, colour: string): number =>
    answers.filter((answer) => answer[question] === colour).length;
  return survey.questions.map((question) => ({
    question: question.id,
    label: question.label,
    green: count(question.id, 'green'),
    amber: count(question.id, 'amber'),
    red: count(question.id, 'red'),
  }));
}
