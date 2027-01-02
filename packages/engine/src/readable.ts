/**
 * What a recorded value says, in plain words: the readable lines a summary screen and an
 * export both show. The engine keeps values as ids and JSON; nothing here shows those.
 *
 * A value belongs to one structure instance of the string: step and artifact ids repeat
 * across structures, so a value is matched to its instance by the string entry it was written
 * in (`Artifact.entry`). A value without an entry (written before entries were recorded) is
 * matched by its step id alone.
 */
import type { ReadableTagField } from './card-fields.js';
import { sourceLabel } from './card-source.js';
import { followUpText } from './follow-up.js';
import { presenceLine } from './presence.js';
import { raisedLine } from './raised.js';
import { cellsOf, listOf, placementsOf, votesOf } from './commands/index.js';
import { consentStateOf, lazyConsentRuleOf, parseChoiceValue } from './consent.js';
import type { Artifact, ArtifactPlan, SessionState, StructurePlan } from './model.js';
import { ratingOf } from './routing.js';
import {
  ANONYMOUS_SURVEY_MIN_RESPONSES,
  anonymousSurveyHiddenLine,
  formatSpread,
  questionLine,
  parseScoreText,
  scoreValueLabel,
  summarizeScores,
  type ScoreValue,
} from './score.js';
import { recordedHelpersOf } from './state/index.js';

/** The structure a recorded value was written in, or undefined when the string has none. */
export function structureOf(state: SessionState, artifact: Artifact): StructurePlan | undefined {
  if (artifact.entry !== undefined) {
    const entry = state.string.steps[artifact.entry];
    return state.string.structures.find((plan) => plan.id === entry?.structureId);
  }
  return state.string.structures.find((plan) =>
    plan.steps.some((step) => step.id === artifact.stepId),
  );
}

/** The artifacts a structure declares in one step; none when the step is not in it. */
export function stepArtifacts(
  structure: StructurePlan | undefined,
  stepId: string,
): readonly ArtifactPlan[] {
  return structure?.steps.find((step) => step.id === stepId)?.artifacts ?? [];
}

/** The values of one declared artifact in one structure instance (`entry`, or unstamped). */
export function valuesAt(
  outputs: readonly Artifact[],
  entry: number | null,
  stepId: string,
  artifactId: string,
): Artifact[] {
  return outputs.filter(
    (artifact) =>
      artifact.stepId === stepId &&
      artifact.artifactId === artifactId &&
      (artifact.entry === undefined || artifact.entry === entry),
  );
}

/**
 * The name a reader sees for an owner: a member's name, a group's members, or `Group N` for
 * a group from an earlier step. A removed or unknown peer is never turned into a group number:
 * it reads "Someone (removed)".
 */
export function ownerLabel(state: SessionState, owner: string): string {
  const member = state.roster.find((candidate) => candidate.peer === owner);
  if (member) {
    if (member.kind === 'guest' && member.guest !== undefined) return `${member.name} (guest)`;
    // Watchers in an assembly are marked wherever their notes appear (ADR 0073 §3).
    if (state.assembly === 'agents' && member.agent !== true) return `${member.name} (watcher)`;
    return member.name;
  }
  const node = state.cohorts?.nodes.find((candidate) => candidate.id === owner);
  if (node) return joinNames(node.members.map((peer) => nameOf(state, peer)));
  const group = state.groups.find((candidate) => candidate.id === owner);
  if (group) {
    return joinNames(group.members.map((peer) => nameOf(state, peer)));
  }
  // Group ids are `g<step>-<n>`, `n<step>-<n>` (a cohort node) or `station-<n>`.
  if (/^(?:g\d+-|n\d+-|station-)\d+$/.test(owner)) {
    const number = /(\d+)$/.exec(owner)?.[1];
    return number === undefined ? 'A group' : `Group ${number}`;
  }
  return 'Someone (removed)';
}

/** The name of the group everybody in the room is in. */
export const WHOLE_ROOM_LABEL = 'Everyone';

/**
 * The name a reader sees for one value's owner. A group-owned value of a whole-room step is
 * everyone's: a list of the whole roster says less than the word, and once the step is over its
 * group would read "Group 1" although there was never a second. Every other owner is
 * {@link ownerLabel}.
 */
export function valueOwnerLabel(
  state: SessionState,
  value: Pick<Artifact, 'owner' | 'scope' | 'stepId' | 'entry'>,
): string {
  if (value.scope === 'group') {
    const entry = state.string.steps[value.entry ?? state.stringIndex ?? -1];
    const step = state.string.structures
      .find((structure) => structure.id === entry?.structureId)
      ?.steps.find((candidate) => candidate.id === value.stepId);
    if (step?.grouping.kind === 'all') return WHOLE_ROOM_LABEL;
  }
  return ownerLabel(state, value.owner);
}

function nameOf(state: SessionState, peer: string): string {
  const name = state.roster.find((member) => member.peer === peer)?.name;
  if (name !== undefined) return name;
  return state.banned.includes(peer) || /^p\d+$/.test(peer) ? 'Someone (removed)' : 'Someone';
}

function joinNames(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? 'A group';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/**
 * The text of a live card: `noteId` alone, because a card keeps one id across every step and
 * structure it is carried into (a carried copy may sit under another artifact id). The newest
 * copy wins, so an edit made after the carry reads by its new words; held and torn-off cards
 * stay unreadable.
 */
function cardText(
  instance: readonly Artifact[],
  outputs: readonly Artifact[],
  noteId: string,
): string {
  let best: Artifact | undefined;
  for (const artifact of [...instance, ...outputs]) {
    if (artifact.deleted === true || artifact.held === true || artifact.noteId !== noteId) continue;
    if (best === undefined || artifact.updatedAt >= best.updatedAt) best = artifact;
  }
  return best?.text ?? 'a card';
}

/**
 * Whether the newest copy of a card (by `updatedAt`, across the instance and the outputs) is
 * still on the board: a link whose end was torn off is left out of every reading (ADR 0074 §2).
 */
function linkEndLive(
  instance: readonly Artifact[],
  outputs: readonly Artifact[],
  noteId: string,
): boolean {
  let newest: Artifact | undefined;
  for (const artifact of [...instance, ...outputs]) {
    if (artifact.noteId !== noteId) continue;
    if (newest === undefined || artifact.updatedAt >= newest.updatedAt) newest = artifact;
  }
  return newest !== undefined && newest.deleted !== true;
}

/** One whole and the parts `part-of` links give it (ADR 0074 §2). */
export interface Bundle<T extends Pick<Artifact, 'noteId'>> {
  readonly whole: T;
  readonly parts: readonly T[];
}

/**
 * The bundles of a `part-of` links artifact, in link order: each whole with its parts. `links`
 * are the artifact's link cards; `cards` are the live cards of its `between` artifact a reader
 * may see. A link with an end missing from `cards` (torn off, or hidden from this reader) is
 * skipped, so a bundle never lists a fragment the room deleted. Only wholes with at least one
 * visible part are returned.
 */
export function bundlesOf<T extends Pick<Artifact, 'noteId'>>(
  links: readonly Pick<Artifact, 'text' | 'deleted'>[],
  cards: readonly T[],
): Bundle<T>[] {
  const byId = new Map(cards.flatMap((card) => (card.noteId ? [[card.noteId, card]] : [])));
  const bundles = new Map<string, { whole: T; parts: T[] }>();
  for (const value of links) {
    if (value.deleted === true) continue;
    const link = JSON.parse(value.text) as LinkValue;
    if (link.relation !== 'part-of') continue;
    const part = byId.get(link.from);
    const whole = byId.get(link.to);
    if (part === undefined || whole === undefined) continue;
    const bundle = bundles.get(link.to) ?? { whole, parts: [] };
    if (!bundle.parts.includes(part)) bundle.parts.push(part);
    bundles.set(link.to, bundle);
  }
  return [...bundles.values()];
}

function labelOf(artifacts: readonly ArtifactPlan[], id: string): string {
  return artifacts.find((artifact) => artifact.id === id)?.label ?? id;
}

interface LinkValue {
  readonly from: string;
  readonly to: string;
  readonly relation: string;
}

/**
 * The readable lines for the values of one declared artifact in one step.
 *
 * `values` are the records to read (one per person, or one per card); `instance` holds all of
 * the structure instance's values, so a card can be found by its id; `artifacts` are the
 * step's own declarations (an axis, a dot target's artifact).
 */
export function linesOf(
  state: SessionState,
  declared: ArtifactPlan,
  values: readonly Artifact[],
  instance: readonly Artifact[],
  artifacts: readonly ArtifactPlan[],
  outputs: readonly Artifact[] = state.outputs,
): string[] {
  const live = values.filter((artifact) => artifact.deleted !== true);
  switch (declared.kind) {
    case 'notes':
      return noteLines(live, (owner) => ownerLabel(state, owner));
    case 'commitment':
      return live.map((artifact) => commitmentLine(state, artifact));
    case 'list':
      return live.flatMap((artifact) => listOf(artifact));
    case 'votes':
      return voteLines(state, live, instance, artifacts, declared.step ?? 1, outputs);
    case 'choice': {
      if (declared.consent === true && declared.of !== undefined) {
        return consentLines(state, declared, live, instance, outputs);
      }
      return live.flatMap((artifact) =>
        Object.entries(parseChoiceValue(artifact.text).current).map(([noteId, choice]) => {
          const label =
            (declared.options ?? []).find((candidate) => candidate.id === choice.option)?.label ??
            choice.option;
          return `“${cardText(instance, outputs, noteId)}”: ${label}`;
        }),
      );
    }
    case 'placement':
      return live.flatMap((artifact) =>
        // One line to a card, both axes on it: its words are said once.
        Object.entries(placementsOf(artifact)).flatMap(([noteId, values]) => {
          const places = Object.entries(values).map(
            ([axis, value]) => `${labelOf(artifacts, axis)}: ${Math.round(value * 100)}%`,
          );
          return places.length === 0
            ? []
            : [`“${cardText(instance, outputs, noteId)}” — ${places.join(', ')}`];
        }),
      );
    case 'links':
      return live.flatMap((artifact) => {
        const link = JSON.parse(artifact.text) as LinkValue;
        if (
          !linkEndLive(instance, outputs, link.from) ||
          !linkEndLive(instance, outputs, link.to)
        ) {
          return [];
        }
        const from = cardText(instance, outputs, link.from);
        const to = cardText(instance, outputs, link.to);
        return [`“${from}” ${link.relation} “${to}”`];
      });
    case 'rating':
      return live.map((artifact) => {
        const rating = ratingOf(artifact);
        return `“${cardText(instance, outputs, rating.noteId)}”: score ${rating.score}`;
      });
    case 'score':
      return scoreLines(state, declared, live, instance, outputs);
    case 'position':
      return live.flatMap((artifact) => {
        const placed = JSON.parse(artifact.text) as Record<string, number>;
        return Object.entries(placed).map(
          ([axis, value]) => `${labelOf(artifacts, axis)}: ${Math.round(value * 100)}%`,
        );
      });
    case 'drawing':
      return live.map(() => 'A drawing');
    case 'grid':
      return gridLines(state, declared, live, instance, outputs);
    default:
      return [];
  }
}

/**
 * Readable lines for a consent choice (ADR 0049): current verdicts by version, any superseded
 * version's tally kept in the trail (D5), and who was counted by the room's lazy-consent rule.
 */
function consentLines(
  state: SessionState,
  declared: ArtifactPlan,
  liveValues: readonly Artifact[],
  instance: readonly Artifact[],
  outputs: readonly Artifact[],
): string[] {
  const of = declared.of as string;
  // Held values are not public yet; a proposal edited during a held ballot must not leak
  // the sealed votes as a superseded tally in a readable export.
  const live = liveValues.filter((value) => value.held !== true);
  const state2: SessionState = {
    ...state,
    artifacts: state.artifacts.filter((value) => value.held !== true),
    outputs: state.outputs.filter((value) => value.held !== true),
  };
  const structure = state.string.structures.find((candidate) =>
    candidate.steps.some((step) =>
      step.artifacts.some((artifact) => artifact.id === declared.id && artifact.of === of),
    ),
  );
  const entry = live.find((value) => value.entry !== undefined)?.entry ?? state.stringIndex ?? 0;
  if (structure === undefined) {
    return live.flatMap((artifact) =>
      Object.entries(parseChoiceValue(artifact.text).current).map(([noteId, choice]) => {
        const label =
          (declared.options ?? []).find((candidate) => candidate.id === choice.option)?.label ??
          choice.option;
        return `“${cardText(instance, outputs, noteId)}”: ${label}`;
      }),
    );
  }
  const summary = consentStateOf(state2, structure, entry, of);
  const optionLabel = (id: string): string =>
    (declared.options ?? []).find((candidate) => candidate.id === id)?.label ?? id;
  const lines: string[] = [];
  for (const card of summary.cards) {
    const text = cardText(instance, outputs, card.noteId);
    const currentByVersion = new Map<string, readonly string[]>();
    for (const value of live) {
      const parsed = parseChoiceValue(value.text);
      const record = [...parsed.history]
        .reverse()
        .find(
          (candidate) => candidate.noteId === card.noteId && candidate.version === card.version,
        );
      if (record === undefined || record.option === null) continue;
      const voters = currentByVersion.get(record.option) ?? [];
      currentByVersion.set(record.option, [...voters, ownerLabel(state, value.owner)]);
    }
    for (const option of declared.options ?? []) {
      const voters = currentByVersion.get(option.id);
      if (voters === undefined || voters.length === 0) continue;
      lines.push(`“${text}” (v${card.version}): ${optionLabel(option.id)} — ${voters.join(', ')}`);
    }
    if (card.lazyConsent.length > 0) {
      const rule = lazyConsentRuleOf(state2);
      const names = card.lazyConsent.map((peer) => ownerLabel(state, peer)).join(', ');
      lines.push(
        `Lazy consent${rule === undefined ? '' : ` (room rule: “${rule.text}”)`}: ${names} gave no answer before the deadline and were counted as consent for “${text}” (v${card.version}).`,
      );
    }
    for (const old of card.superseded) {
      const parts: string[] = [];
      for (const option of declared.options ?? []) {
        const count =
          option.id === 'agree'
            ? old.agree.length
            : option.id === 'not-yet'
              ? old.notYet.length
              : option.id === 'object'
                ? old.objects.length
                : 0;
        if (count > 0) parts.push(`${optionLabel(option.id)}: ${count}`);
      }
      if (parts.length > 0) {
        lines.push(
          `“${text}” — version ${old.version} (superseded; old tally kept in the trail): ${parts.join(', ')}`,
        );
      }
    }
  }
  return lines;
}

/**
 * Readable lines for a score artifact (ADR 0042): the spread per criterion or question first,
 * the derived total only as a sort key afterwards. Per-person lines are eligible only when the
 * artifact is not anonymous and its values are open; an anonymous survey reads as totals only,
 * never with names.
 */
function scoreLines(
  state: SessionState,
  declared: ArtifactPlan,
  live: readonly Artifact[],
  instance: readonly Artifact[],
  outputs: readonly Artifact[],
): string[] {
  const scale = declared.scale;
  if (scale === undefined) return [];
  const summary = summarizeScores({ ...declared, scale }, live);
  if (!summary.released) return [];
  const lines: string[] = [];
  if (declared.questions !== undefined) {
    const anonymousSurvey = declared.anonymous === true;
    for (const question of declared.questions) {
      const spread = summary.answers[question.id];
      if (spread === undefined) continue;
      if (anonymousSurvey && spread.count < ANONYMOUS_SURVEY_MIN_RESPONSES) {
        lines.push(questionLine(question.label, anonymousSurveyHiddenLine()));
        continue;
      }
      if (spread.count === 0) continue;
      lines.push(questionLine(question.label, formatSpread(scale, spread)));
    }
    return lines;
  }
  const criteria = declared.criteria ?? [];
  const noteIds = new Set<string>();
  for (const card of instance) {
    if (
      card.artifactId === declared.of &&
      card.noteId !== undefined &&
      card.deleted !== true &&
      card.held !== true
    ) {
      noteIds.add(card.noteId);
    }
  }
  for (const noteId of Object.keys(summary.cards)) noteIds.add(noteId);
  let ordered = [...noteIds];
  if (declared.total !== undefined && summary.released) {
    ordered = [...ordered].sort(
      (first, second) => (summary.totals[second] ?? 0) - (summary.totals[first] ?? 0),
    );
  }
  for (const noteId of ordered) {
    const spreads = summary.cards[noteId];
    if (spreads === undefined) continue;
    const text = cardText(instance, outputs, noteId);
    for (const criterion of criteria) {
      const spread = spreads[criterion.id];
      if (spread === undefined || spread.count === 0) continue;
      lines.push(`“${text}” — ${criterion.label}: ${formatSpread(scale, spread)}`);
    }
    if (declared.total !== undefined && summary.released) {
      const total = summary.totals[noteId];
      if (total !== undefined) lines.push(`“${text}” — total (sort key): ${total}`);
    }
  }
  if (summary.released && declared.anonymous !== true) {
    for (const value of live) {
      const parsed = parseScoreText(value.text);
      if (parsed === null || parsed.aggregate !== null) continue;
      const who = ownerLabel(state, value.owner);
      for (const [noteId, byCriterion] of Object.entries(parsed.scores)) {
        const pairs = criteria
          .filter((criterion) => byCriterion[criterion.id] !== undefined)
          .map(
            (criterion) =>
              `${criterion.label} ${scoreValueLabel(byCriterion[criterion.id] as ScoreValue)}`,
          );
        if (pairs.length === 0) continue;
        lines.push(`${who} — “${cardText(instance, outputs, noteId)}”: ${pairs.join(', ')}`);
      }
    }
  }
  return lines;
}

/** Readable lines for a grid: one line per written cell, naming the row, column and author. */
function gridLines(
  state: SessionState,
  declared: ArtifactPlan,
  values: readonly Artifact[],
  instance: readonly Artifact[],
  outputs: readonly Artifact[],
): string[] {
  const grid = declared.grid;
  if (grid === undefined) return [];
  const rowLabel = (row: string): string => {
    if (grid.rows.kind === 'people') return ownerLabel(state, row);
    if (grid.rows.kind === 'labels') {
      return grid.rows.labels.find((label) => label.id === row)?.label ?? row;
    }
    return `“${cardText(instance, outputs, row)}”`;
  };
  const columnOf = (columnId: string) =>
    grid.columns.find((candidate) => candidate.id === columnId);
  const cellText = (columnId: string, value: boolean | number | string): string => {
    const column = columnOf(columnId);
    if (column?.cell === 'tick') return value === true ? 'ticked' : 'not ticked';
    if (column?.cell === 'score') {
      return grid.scale !== undefined ? `${String(value)}/${grid.scale.max}` : String(value);
    }
    if (column?.cell === 'person') return ownerLabel(state, String(value));
    return `“${String(value)}”`;
  };
  return values.flatMap((artifact) => {
    const who = ownerLabel(state, artifact.owner);
    return Object.entries(cellsOf(artifact)).flatMap(([row, columns]) =>
      Object.entries(columns).map(
        ([column, value]) =>
          `${rowLabel(row)} — ${columnOf(column)?.label ?? column}: ${cellText(column, value)} (${who})`,
      ),
    );
  });
}

/**
 * Note texts in card order: a reply is indented under its parent when both are listed (ADR
 * 0041). A reply whose parent is absent (deleted or not carried) is a root. One level deep.
 */
function noteLines(cards: readonly Artifact[], nameOf: (owner: string) => string): string[] {
  const ids = new Set(cards.flatMap((card) => (card.noteId !== undefined ? [card.noteId] : [])));
  const children = new Map<string, Artifact[]>();
  const roots: Artifact[] = [];
  for (const card of cards) {
    if (card.replyTo !== undefined && card.replyTo !== card.noteId && ids.has(card.replyTo)) {
      const list = children.get(card.replyTo) ?? [];
      list.push(card);
      children.set(card.replyTo, list);
    } else {
      roots.push(card);
    }
  }
  const lines: string[] = [];
  const seen = new Set<Artifact>();
  const emit = (card: Artifact, depth: number): void => {
    if (seen.has(card)) return;
    seen.add(card);
    const meta: string[] = [];
    if (card.outcome !== undefined) {
      meta.push(card.outcome.charAt(0).toUpperCase() + card.outcome.slice(1));
    }
    if (card.timeBoxMinutes !== undefined) meta.push(`${card.timeBoxMinutes} min`);
    const source = card.source !== undefined ? ` (source: ${sourceLabel(card.source)})` : '';
    lines.push(
      `${'  '.repeat(depth)}${card.text}${meta.length > 0 ? ` (${meta.join(', ')})` : ''}${source}`,
    );
    // Folded-in cards keep their authors' words under the card they joined (ADR 0080).
    for (const folded of card.folded ?? []) {
      lines.push(
        `${'  '.repeat(depth + 1)}also written by ${nameOf(folded.owner)}: ${folded.text}`,
      );
    }
    if (card.noteId === undefined) return;
    for (const child of children.get(card.noteId) ?? []) emit(child, depth + 1);
  };
  for (const card of roots) emit(card, 0);
  return lines;
}

/** One board-line tag for a card, or undefined when the card has nothing to say there. */
type BoardNoteTag = (
  note: Artifact,
  state: SessionState,
  attribution: (peer: string) => string,
) => string | undefined;

/**
 * The tags a readable board line shows, in the order it shows them: one for every field
 * CARD_FIELDS marks `readable: 'tag'` (ADR 0085), so a new tagged field can't go unshown.
 */
const BOARD_NOTE_TAGS = {
  ledger: (note) => (note.ledger !== undefined ? 'earlier' : undefined),
  kept: (note) => (note.kept === true ? 'kept' : undefined),
  status: (note, _state, attribution) => {
    if (note.status === 'addressed') return 'addressed';
    if (note.status !== 'retired') return undefined;
    return note.statusBy !== undefined ? `retired by ${attribution(note.statusBy)}` : 'retired';
  },
  review: (note) => (note.review !== undefined ? `review ${note.review}` : undefined),
  reviewBy: (note, _state, attribution) =>
    note.reviewBy !== undefined ? `review set by ${attribution(note.reviewBy)}` : undefined,
  zone: (note) => (note.zone !== undefined ? `zone ${note.zone}` : undefined),
  provenance: (note) => note.provenance,
  agreedBy: (note, state) =>
    note.agreedBy !== undefined && state.assembly === 'agents'
      ? `agreed by ${note.agreedBy.length} agents`
      : undefined,
  // Set on the board after the decision: nobody agreed to this name as part of the proposal.
  followUp: (note, _state, attribution) =>
    note.followUp === undefined
      ? undefined
      : `follow-up: ${followUpText(note.followUp, note.followUpBy === undefined ? undefined : attribution(note.followUpBy))}`,
} satisfies { readonly [K in ReadableTagField]: BoardNoteTag };

const BOARD_NOTE_TAG_LIST: readonly BoardNoteTag[] = Object.values(BOARD_NOTE_TAGS);

/**
 * One side-board entry as a reader sees it (ADR 0051): credit, provenance/status tags
 * (`earlier`, `kept`, `addressed`, `retired`, `review YYYY-MM-DD`, `zone …`), then its words.
 */
export function boardNoteLine(state: SessionState, note: Artifact): string {
  const attribution = (value: string): string =>
    state.roster.find((member) => member.peer === value)?.name ?? value;
  const tags: string[] = [];
  for (const tagOf of BOARD_NOTE_TAG_LIST) {
    const tag = tagOf(note, state, attribution);
    if (tag !== undefined) tags.push(tag);
  }
  const who =
    note.ledger !== undefined
      ? `${note.ledger.by.name}${note.provenance !== undefined ? ` (${note.provenance})` : ''}`
      : ownerLabel(state, note.owner);
  const mark = tags.length > 0 ? ` (${tags.join(', ')})` : '';
  // Who was there when it was decided travels with the record (ADR 0081).
  const presence = note.presence !== undefined ? ` [${presenceLine(note.presence)}]` : '';
  const driver = note.driver !== undefined ? ` [Why: ${note.driver}]` : '';
  const raised = note.raised !== undefined ? ` [${raisedLine(note.raised)}]` : '';
  return `${who}${mark}: ${note.text}${driver}${presence}${raised}`;
}

/** What a commitment says: its text, then its by-when date when it has one. */
export function commitmentText(artifact: Pick<Artifact, 'text' | 'due'>): string {
  return artifact.due !== undefined && artifact.due !== ''
    ? `${artifact.text} — by ${artifact.due}`
    : artifact.text;
}

/**
 * One commitment as a line: its text, then its by-when date when it has one, then the
 * helpers who joined it, named.
 */
export function commitmentLine(
  state: SessionState,
  artifact: Pick<Artifact, 'text' | 'due' | 'stepId' | 'artifactId' | 'owner' | 'entry'>,
): string {
  let line = commitmentText(artifact);
  const helpers = recordedHelpersOf(state, artifact);
  if (helpers.length > 0) {
    line += ` · helpers: ${helpers.map((helper) => ownerLabel(state, helper)).join(', ')}`;
  }
  return line;
}

/** A card that can belong to a self-attaching chain: its stable id and the card it hangs on. */
export interface ChainCard {
  readonly noteId?: string;
  readonly attachedTo?: string;
}

/** One card in a chain, with its distance from the chain's root (0 for the root). */
export interface ChainNode<T extends ChainCard = ChainCard> {
  readonly value: T;
  readonly depth: number;
}

/** One chain: its root and every card in it, ordered by depth from the root. */
export interface ChainGroup<T extends ChainCard = ChainCard> {
  readonly root: T;
  readonly nodes: readonly ChainNode<T>[];
}

/**
 * Group self-attaching cards by chain root: walk `attachedTo` within `values` until a card
 * that hangs on nothing (or cyclically, the card where the walk repeats), then order each
 * chain by depth and preserve write order on ties. Roots keep the order first seen.
 */
export function chainGroups<T extends ChainCard>(values: readonly T[]): ChainGroup<T>[] {
  const byId = new Map<string, T>();
  const order: string[] = [];
  for (const value of values) {
    if (value.noteId === undefined) continue;
    if (!byId.has(value.noteId)) order.push(value.noteId);
    byId.set(value.noteId, value);
  }
  const parentOf = (value: T): string | undefined =>
    value.attachedTo !== undefined && byId.has(value.attachedTo) ? value.attachedTo : undefined;
  const rootAndDepth = (id: string): { readonly root: string; readonly depth: number } => {
    let current = id;
    let depth = 0;
    const seen = new Set<string>([current]);
    for (;;) {
      const value = byId.get(current);
      const parent = value === undefined ? undefined : parentOf(value);
      if (parent === undefined) return { root: current, depth };
      if (seen.has(parent)) return { root: current, depth };
      seen.add(parent);
      current = parent;
      depth += 1;
    }
  };
  const groups = new Map<
    string,
    { readonly root: T; readonly entries: Array<{ value: T; depth: number; index: number }> }
  >();
  const rootOrder: string[] = [];
  order.forEach((id, index) => {
    const { root, depth } = rootAndDepth(id);
    const rootValue = byId.get(root);
    if (rootValue === undefined) return;
    let group = groups.get(root);
    if (group === undefined) {
      group = { root: rootValue, entries: [] };
      groups.set(root, group);
      rootOrder.push(root);
    }
    const value = byId.get(id);
    if (value !== undefined) group.entries.push({ value, depth, index });
  });
  return rootOrder.flatMap((rootId) => {
    const group = groups.get(rootId);
    if (group === undefined) return [];
    const entries = [...group.entries].sort(
      (first, second) => first.depth - second.depth || first.index - second.index,
    );
    return [
      {
        root: group.root,
        nodes: entries.map((entry) => ({ value: entry.value, depth: entry.depth })),
      },
    ];
  });
}

/** Dot totals per target, most-voted first. A card target names the card; a whole artifact
 * names the artifact and whose it is. */
function voteLines(
  state: SessionState,
  records: readonly Artifact[],
  instance: readonly Artifact[],
  artifacts: readonly ArtifactPlan[],
  step: number,
  outputs: readonly Artifact[],
): string[] {
  const totals = new Map<string, number>();
  for (const record of records) {
    for (const dot of votesOf(record)) {
      if (dot.side !== 'yes') continue;
      const who = ownerLabel(state, dot.for);
      const target =
        dot.note === undefined
          ? `${who}’s ${labelOf(artifacts, dot.entry)}`
          : `“${cardText(instance, outputs, dot.note)}” (${who})`;
      totals.set(target, (totals.get(target) ?? 0) + step);
    }
  }
  return [...totals]
    .sort((first, second) => second[1] - first[1])
    .map(([target, count]) =>
      step === 1
        ? `${target}: ${count} ${count === 1 ? 'dot' : 'dots'}`
        : `${target}: ${count} ${count === 1 ? 'point' : 'points'}`,
    );
}

/**
 * Readable lines for the run's spoken rounds (ADR 0052): the order of names and passes only,
 * never what anyone said. Completed rounds first, then the round running now (if any).
 */
export function turnRoundLines(state: SessionState): string[] {
  const lines: string[] = [];
  const stepLabel = (structureId: string, stepId: string): string => {
    const structure = state.string.structures.find((plan) => plan.id === structureId);
    const step = structure?.steps.find((candidate) => candidate.id === stepId);
    return step?.title ?? stepId;
  };
  const names = (order: readonly string[]): string =>
    order.map((peer) => ownerLabel(state, peer)).join(' → ');
  for (const record of state.turnRounds ?? []) {
    const parts = [names(record.order)];
    if (record.starter !== undefined && record.order[0] !== record.starter) {
      parts.push(`started by ${ownerLabel(state, record.starter)}`);
    }
    if (record.passes.length > 0) {
      parts.push(`passed: ${record.passes.map((peer) => ownerLabel(state, peer)).join(', ')}`);
    }
    if (record.seconds !== undefined) parts.push(`${record.seconds} s each`);
    if (record.noPass) parts.push('no passing');
    parts.push(record.ended === 'finished' ? 'completed' : 'stopped');
    lines.push(
      `- Round ${record.id} (${stepLabel(record.structureId, record.stepId)}): ${parts.join('; ')}`,
    );
  }
  const active = state.turn ?? null;
  if (active) {
    const parts = [names(active.order)];
    const current = active.order[active.index];
    if (current !== undefined) parts.push(`now: ${ownerLabel(state, current)}`);
    if (active.passes.length > 0) {
      parts.push(`passed: ${active.passes.map((peer) => ownerLabel(state, peer)).join(', ')}`);
    }
    if (active.seconds !== undefined) parts.push(`${active.seconds} s each`);
    if (active.noPass) parts.push('no passing');
    lines.push(
      `- Round ${active.id} (${stepLabel(active.structureId, active.stepId)}, in progress): ${parts.join('; ')}`,
    );
  }
  return lines;
}
