/**
 * Consent decision-making v2 (ADR 0049): proposal versions, version-stamped verdicts,
 * two-sided resolution and the room's lazy-consent rule. Pure read-side helpers over session
 * state, shared by the command path (loop rule, gate silence, decision recording), the views,
 * the exports and the bridge.
 *
 * The published rule for a proposal card at version `v`:
 * - an eligible person's current verdict is their latest recorded choice for this card at
 *   generation `v`; a choice cast on an earlier version no longer counts, but stays in the
 *   trail (`history`) for the export (D5);
 * - `object` blocks; `not-yet` asks to be heard (back to clarifying questions); `agree` consents;
 * - a proposal is agreed when every eligible person (a human member holding `contribute`)
 *   agrees on `v`, with no objection and no request to be heard. People who have not answered
 *   stay "no answer yet" and never count as consent;
 * - when the room has an agreed lazy-consent rule and the consent gate closed at its deadline,
 *   a person with no answer on that card version counts as consent for that step, recorded as
 *   a lazy consent (never as a personal `agree`, and never as a `not-yet` verdict);
 * - a proposal that met an objection and was amended (version > 1) is resolved only when every
 *   person who ever objected chose `agree` on the current version (cleared their objection)
 *   and the proposer confirmed the current text (`confirmedVersion >= v`) — the two-sided
 *   check. A confirmed `defer` strategy settles an objection by deferring the proposal.
 */
import { isAssemblyMember } from './assembly.js';
import { decisionFieldsOf, type DecisionField } from './card-fields.js';
import { holds } from './capabilities.js';
import type {
  Artifact,
  ArtifactPlan,
  FrameState,
  LazyConsentRecord,
  SessionState,
  StepPlan,
  StructurePlan,
} from './model.js';
import { BOARD_STEP_ID } from './model.js';
import { derivedSelectionFrom, isRoleCandidate, roleHoldersOf } from './roles.js';
import { hashSeed } from './grouping.js';
import { parseScoreText } from './score.js';

/** The options fixed for a consent `choice` artifact. */
export const CONSENT_OPTIONS = ['agree', 'not-yet', 'object'] as const;

/** One recorded choice for one card, at one proposal version. `option: null` records a clear. */
export interface ChoiceRecord {
  readonly noteId: string;
  readonly option: string | null;
  readonly version: number;
  readonly at: number;
  /** Why the member said not yet or objected, when they gave a reason. */
  readonly reason?: string;
  /**
   * Which visit to the step it was cast on; absent on the first. Only a pass's last answer was
   * ever open to the room: one changed before the ballot opened stays private.
   */
  readonly pass?: number;
}

/** A not yet or an objection the room saw on the way to a proposal's current answers. */
export interface RaisedConcern {
  readonly peer: string;
  readonly option: 'not-yet' | 'object';
  readonly version: number;
  readonly at: number;
  readonly reason?: string;
}

/** One owner's current choice entry in a `choice` artifact. */
export interface CurrentChoice {
  readonly option: string;
  readonly version: number;
  readonly at: number;
  readonly reason?: string;
}

/** A parsed `choice` artifact: current choices per card and the full trail of casts. */
export interface ParsedChoice {
  readonly current: Readonly<Record<string, CurrentChoice>>;
  readonly history: readonly ChoiceRecord[];
}

/** The version of a proposal card: `version` when written, 1 otherwise. */
export function proposalVersionOf(card: Pick<Artifact, 'version'>): number {
  return typeof card.version === 'number' && card.version >= 1 ? Math.floor(card.version) : 1;
}

/**
 * Parse a choice value. Accepts the plain legacy map `{ [noteId]: option }` (all records at
 * version 1) and the versioned form `{ choices: { [noteId]: { option, version, at } },
 * history: [{ noteId, option, version, at }] }`.
 */
export function parseChoiceValue(text: string): ParsedChoice {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    return { current: {}, history: [] };
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return { current: {}, history: [] };
  }
  const record = parsed as Record<string, unknown>;
  if ('history' in record || 'choices' in record) {
    const current: Record<string, CurrentChoice> = {};
    const rawChoices = record['choices'];
    if (typeof rawChoices === 'object' && rawChoices !== null && !Array.isArray(rawChoices)) {
      for (const [noteId, raw] of Object.entries(rawChoices as Record<string, unknown>)) {
        if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) continue;
        const entry = raw as Record<string, unknown>;
        if (typeof entry['option'] !== 'string') continue;
        current[noteId] = {
          option: entry['option'],
          version: typeof entry['version'] === 'number' ? entry['version'] : 1,
          at: typeof entry['at'] === 'number' ? entry['at'] : 0,
          ...(typeof entry['reason'] === 'string' ? { reason: entry['reason'] } : {}),
        };
      }
    }
    const history: ChoiceRecord[] = [];
    const rawHistory = record['history'];
    if (Array.isArray(rawHistory)) {
      for (const entry of rawHistory) {
        if (typeof entry !== 'object' || entry === null) continue;
        const row = entry as Record<string, unknown>;
        if (typeof row['noteId'] !== 'string') continue;
        const option = typeof row['option'] === 'string' ? row['option'] : null;
        history.push({
          noteId: row['noteId'],
          option,
          version: typeof row['version'] === 'number' ? row['version'] : 1,
          at: typeof row['at'] === 'number' ? row['at'] : 0,
          ...(typeof row['reason'] === 'string' ? { reason: row['reason'] } : {}),
          ...(typeof row['pass'] === 'number' ? { pass: row['pass'] } : {}),
        });
      }
    }
    return { current, history };
  }
  // Legacy map: `{ [noteId]: option }` at version 1.
  const current: Record<string, CurrentChoice> = {};
  const history: ChoiceRecord[] = [];
  for (const [noteId, value] of Object.entries(record)) {
    if (typeof value !== 'string') continue;
    current[noteId] = { option: value, version: 1, at: 0 };
    history.push({ noteId, option: value, version: 1, at: 0 });
  }
  return { current, history };
}

/** Encode choices and their history back into the artifact text. */
export function encodeChoiceValue(
  current: Readonly<Record<string, CurrentChoice>>,
  history: readonly ChoiceRecord[],
): string {
  return JSON.stringify({ choices: current, history });
}

/** The latest recorded option per card (`choicesOf`), ignoring version (for generic views). */
export function currentOptionMap(parsed: ParsedChoice): Readonly<Record<string, string>> {
  return Object.fromEntries(
    Object.entries(parsed.current).map(([noteId, choice]) => [noteId, choice.option]),
  );
}

/** The full choice trail of one artifact value. */
export function choiceRecordsOf(artifact: Artifact): readonly ChoiceRecord[] {
  return parseChoiceValue(artifact.text).history;
}

/** Record one card's choice on a proposal and keep the trail (append + current map). */
export function recordChoice(
  existing: Artifact | undefined,
  noteId: string,
  option: string | null,
  version: number,
  at: number,
  reason?: string,
  pass = 1,
): ParsedChoice {
  const parsed =
    existing === undefined ? { current: {}, history: [] } : parseChoiceValue(existing.text);
  const current: Record<string, CurrentChoice> = {
    ...Object.fromEntries(
      Object.entries(parsed.current).map(([id, choice]) => [id, { ...choice }]),
    ),
  };
  const why = reason !== undefined ? { reason } : {};
  if (option === null) delete current[noteId];
  else current[noteId] = { option, version, at, ...why };
  const visit = pass > 1 ? { pass } : {};
  const history: ChoiceRecord[] = [
    ...parsed.history,
    { noteId, option, version, at, ...why, ...visit },
  ];
  return { current, history };
}

/**
 * Whether a roster member is an eligible consenting member: a deciding member of this room
 * kind (ADR 0073 §2: agents in an assembly, people otherwise), not a guest or banned, and
 * holding `contribute`. Watchers in an assembly never count, whatever they hold.
 */
export function isConsentEligible(
  state: Pick<SessionState, 'assembly' | 'banned'>,
  member: SessionState['roster'][number],
): boolean {
  // Participation (ADR 0073 §2): follows isAssemblyMember.
  if (!isAssemblyMember(state, member)) return false;
  if (member.kind === 'guest' && member.guest !== undefined) return false;
  if (state.banned.includes(member.peer)) return false;
  return holds(member, 'contribute');
}

/** The eligible consenting members in this room, in roster order. */
export function consentEligiblePeers(state: SessionState): string[] {
  return state.roster
    .filter((member) => isConsentEligible(state, member))
    .map((member) => member.peer);
}

/**
 * The role holders of a consent step whose consent choice is hidden from them
 * (`hiddenFrom: 'role'`, ADR 0050). Derived before the entry's own values so the answer is
 * the same when the consent step is revisited on a loop or read back from a later step.
 */
function hiddenFromRoleHolders(
  state: SessionState,
  structure: StructurePlan,
  entryIndex: number,
  proposalsArtifactId: string,
): Set<string> {
  const hidden = new Set<string>();
  const declarations = consentChoicesFor(structure, proposalsArtifactId);
  for (const declaration of declarations) {
    if (declaration.declared.hiddenFrom !== 'role') continue;
    const step = structure.steps.find((candidate) => candidate.id === declaration.stepId);
    if (step === undefined || step.roles === undefined) continue;
    if (step.roles.pick !== 'derived') {
      for (const peer of roleHoldersOf(state, step)) hidden.add(peer);
      continue;
    }
    const values = entryValues(state, entryIndex);
    const sourceIds = new Set<string>();
    if (step.roles.from !== undefined) {
      sourceIds.add(step.roles.from.artifact);
      if (step.roles.from.fallback !== undefined) sourceIds.add(step.roles.from.fallback.artifact);
    }
    const latest = new Map<string, Artifact>();
    for (const value of values) {
      if (!sourceIds.has(value.artifactId) || value.deleted === true || value.held === true)
        continue;
      const key = `${value.artifactId}\u0000${value.owner}`;
      const previous = latest.get(key);
      if (previous === undefined || value.updatedAt >= previous.updatedAt) latest.set(key, value);
    }
    const selection = derivedSelectionFrom(step, [...latest.values()], {
      sessionId: state.sessionId,
      stringIndex: entryIndex,
      isCandidate: (peer) => isRoleCandidate(state, peer),
    });
    if (selection?.holder != null) hidden.add(selection.holder);
  }
  return hidden;
}

/** The consent choice declaration of a step, if any. */
export function consentChoiceOf(
  step: Pick<StepPlan, 'artifacts'> | undefined,
): ArtifactPlan | undefined {
  return step?.artifacts.find(
    (artifact) =>
      artifact.kind === 'choice' && artifact.consent === true && artifact.of !== undefined,
  );
}

/** True when the step has a consent `choice` artifact. */
export function isConsentStep(step: Pick<StepPlan, 'artifacts'> | undefined): boolean {
  return consentChoiceOf(step) !== undefined;
}

/** The active room lazy-consent rule: an agreed decision note flagged `lazy-consent`. */
export interface LazyConsentRule {
  readonly text: string;
  readonly by?: string;
  readonly at: number;
  readonly review?: string;
  readonly noteId?: string;
  readonly boardId?: string;
  /** Cross-kind ledger provenance (ADR 0073 §6): shown as an offer, never active. */
  readonly provenance?: 'agreed by an agent assembly' | 'agreed by people';
}

function ruleCardIsRule(card: Artifact): boolean {
  if (card.deleted === true) return false;
  if (card.status === 'retired') return false;
  if (card.stepId !== BOARD_STEP_ID) return false;
  if (card.rule !== 'lazy-consent') return false;
  // Only a decision the engine recorded from an agreed proposal, or a carried ledger entry,
  // is a group-consented rule; a bare board note with the flag is never active on its own.
  // The decision lives on the Decisions board; a step copy is a readable record, not the
  // active rule, so retiring the board copy also retires a same-run decision.
  return card.decision !== undefined || card.ledger?.kind === 'board';
}

/**
 * Whether a rule card may be active in this room: a rule card imported across room kinds
 * (ADR 0073 §6) arrives as an offer only and never becomes active; the room may adopt its
 * clause through its own consent.
 */
function ruleCardActive(card: Artifact): boolean {
  if (card.provenance !== undefined) return false;
  return ruleCardIsRule(card);
}

/** The newest active rule card a decision or ledger entry carries, regardless of the frame. */
function ruleCardOf(state: SessionState): Artifact | undefined {
  return [...state.outputs, ...state.artifacts]
    .filter(ruleCardActive)
    .sort((first, second) => second.updatedAt - first.updatedAt)[0];
}

/** The newest rule card of any provenance, for the frame's offer (ADR 0073 §6). */
function ruleCardOfferOf(state: SessionState): Artifact | undefined {
  return [...state.outputs, ...state.artifacts]
    .filter(ruleCardIsRule)
    .sort((first, second) => second.updatedAt - first.updatedAt)[0];
}

function lazyRuleOfCard(state: SessionState, card: Artifact): LazyConsentRule {
  const by =
    card.ledger?.by.name ??
    (card.owner !== undefined
      ? state.roster.find((member) => member.peer === card.owner)?.name
      : undefined);
  return {
    text: card.text,
    ...(by !== undefined ? { by } : {}),
    at: card.updatedAt,
    ...(card.review !== undefined ? { review: card.review } : {}),
    ...(card.noteId !== undefined ? { noteId: card.noteId } : {}),
    ...(card.stepId === BOARD_STEP_ID ? { boardId: card.artifactId } : {}),
    ...(card.provenance !== undefined ? { provenance: card.provenance } : {}),
  };
}

/** Normalise a lazy-consent clause for comparison (case and whitespace only). */
function normalizedClause(text: string): string {
  return text.trim().replace(/\s+/g, ' ').toLowerCase();
}

/** Whether an agreed frame includes this lazy-consent clause (ADR 0058 §3). */
export function frameIncludesClause(frame: FrameState | null, text: string): boolean {
  if (frame === null || frame.status !== 'agreed' || frame.lazyConsent === undefined) return false;
  return normalizedClause(frame.lazyConsent.text) === normalizedClause(text);
}

/**
 * The rule a decision or ledger entry carries, shown on the frame as an offer and not active
 * until the session's agreed frame includes the clause (ADR 0058 §3). Undefined when none.
 */
export function lazyConsentOfferOf(state: SessionState): LazyConsentRule | undefined {
  const card = ruleCardOfferOf(state);
  return card === undefined ? undefined : lazyRuleOfCard(state, card);
}

/**
 * The room's active lazy-consent rule: an agreed decision or ledger entry flagged
 * `rule: 'lazy-consent'` and not retired, **and** an agreed frame of this session that includes
 * that clause. Undefined when the group never consented to one, or when the clause came from an
 * earlier run and this session's frame does not carry it.
 */
export function lazyConsentRuleOf(state: SessionState): LazyConsentRule | undefined {
  const card = ruleCardOf(state);
  if (card === undefined) return undefined;
  if (!frameIncludesClause(state.frame ?? null, card.text)) return undefined;
  return lazyRuleOfCard(state, card);
}

/** The published consent status of one proposal card at its current version. */
export type ProposalConsentStatus =
  'agreed' | 'clarify' | 'objected' | 'awaiting' | 'deferred' | 'waiting' | 'unanswered';

/** One version's visible tally, kept in the trail after a proposal is amended (D5). */
export interface VersionTally {
  readonly version: number;
  readonly agree: readonly string[];
  readonly notYet: readonly string[];
  readonly objects: readonly string[];
  readonly lazyConsent: readonly string[];
  readonly noAnswer: readonly string[];
}

/**
 * One proposal card's consent state. It carries every field the card hands to its recorded
 * decision (`decision: 'copy'` in CARD_FIELDS, ADR 0085): review date, follow-up, rule, room
 * rule and charter field.
 */
export interface ConsentCardState extends Pick<Artifact, DecisionField> {
  readonly noteId: string;
  readonly owner: string;
  readonly text: string;
  readonly version: number;
  readonly status: ProposalConsentStatus;
  readonly agree: readonly string[];
  readonly notYet: readonly string[];
  readonly objects: readonly string[];
  /** Eligible people whose silence counted as consent under the room's lazy-consent rule. */
  readonly lazyConsent: readonly string[];
  /** Eligible people who have not answered this version (never shown as a verdict). */
  readonly noAnswer: readonly string[];
  /** The reasons given with this version's not yet and object answers, by member. */
  readonly reasons: Readonly<Record<string, string>>;
  /** People who objected at some version and must now agree to clear it. */
  readonly priorObjectors: readonly string[];
  /** True when the proposer confirmed this version (`confirmedVersion >= version`). */
  readonly confirmed: boolean;
  /** True when a confirmed `defer` amendment settles the proposal without adoption. */
  readonly deferred: boolean;
  /** Earlier board entries this proposal's agreed decision retires (ADR 0049, ADR 0051). */
  readonly retires?: readonly { readonly boardId?: string; readonly noteId: string }[];
  /** Tallies of earlier versions, newest first, kept in the trail. */
  readonly superseded: readonly VersionTally[];
  /** Every not yet and objection that opened to the room, oldest first. */
  readonly raised: readonly RaisedConcern[];
}

/** The consent state of all proposals of one consent round. */
export interface ConsentState {
  readonly proposalsArtifactId: string;
  readonly eligible: readonly string[];
  readonly cards: readonly ConsentCardState[];
}

interface ConsentArtifactDecl {
  readonly stepId: string;
  readonly declared: ArtifactPlan;
}

function entryValues(state: SessionState, entryIndex: number): Artifact[] {
  const byKey = new Map<string, Artifact>();
  const keep = (value: Artifact): void => {
    const key = `${value.stepId}\u0000${value.artifactId}\u0000${value.owner}\u0000${value.noteId ?? ''}`;
    const previous = byKey.get(key);
    if (previous === undefined || value.updatedAt >= previous.updatedAt) byKey.set(key, value);
  };
  for (const value of state.outputs) {
    if (value.entry !== undefined && value.entry !== entryIndex) continue;
    keep(value);
  }
  for (const value of state.artifacts) {
    if (value.stepId === BOARD_STEP_ID) continue;
    keep(value);
  }
  return [...byKey.values()];
}

/** The consent `choice` declarations of a structure over one proposals artifact. */
function consentChoicesFor(
  structure: StructurePlan,
  proposalsArtifactId: string,
): ConsentArtifactDecl[] {
  const result: ConsentArtifactDecl[] = [];
  for (const step of structure.steps) {
    for (const declared of step.artifacts) {
      if (
        declared.kind === 'choice' &&
        declared.consent === true &&
        declared.of === proposalsArtifactId
      ) {
        result.push({ stepId: step.id, declared });
      }
    }
  }
  return result;
}

/** The amendment notes artifacts and strategy choice artifacts of a structure. */
function amendmentDeclarations(
  structure: StructurePlan,
  proposalsArtifactId: string,
): {
  readonly notes: readonly ConsentArtifactDecl[];
  readonly strategies: readonly string[];
} {
  const notes: ConsentArtifactDecl[] = [];
  const amendmentIds = new Set<string>();
  for (const step of structure.steps) {
    for (const declared of step.artifacts) {
      if (declared.kind === 'notes' && declared.attachTo === proposalsArtifactId) {
        notes.push({ stepId: step.id, declared });
        amendmentIds.add(declared.id);
      }
    }
  }
  const strategies: string[] = [];
  for (const step of structure.steps) {
    for (const declared of step.artifacts) {
      if (
        declared.kind === 'choice' &&
        declared.of !== undefined &&
        amendmentIds.has(declared.of) &&
        (declared.options ?? []).some((option) => option.id === 'defer')
      ) {
        strategies.push(declared.id);
      }
    }
  }
  return { notes, strategies };
}

/**
 * The consent state of every proposal card of a structure instance (ADR 0049): the published
 * rule over the session record. `entryIndex` identifies the string entry; `structure` its plan.
 */
export function consentStateOf(
  state: SessionState,
  structure: StructurePlan,
  entryIndex: number,
  proposalsArtifactId: string,
): ConsentState {
  const eligible = consentEligiblePeers(state);
  const values = entryValues(state, entryIndex);
  const stepIds = new Set(structure.steps.map((step) => step.id));

  // Proposal cards: live notes under the proposals artifact, newest copy per card.
  const cardById = new Map<string, Artifact>();
  for (const value of values) {
    if (!stepIds.has(value.stepId)) continue;
    if (value.artifactId !== proposalsArtifactId || value.noteId === undefined) continue;
    if (value.deleted === true) continue;
    const existing = cardById.get(value.noteId);
    if (existing === undefined || value.updatedAt >= existing.updatedAt) {
      cardById.set(value.noteId, value);
    }
  }
  const order = [...cardById.keys()];

  // Consent verdict records across every consent choice over these proposals.
  const declarations = consentChoicesFor(structure, proposalsArtifactId);
  const declByKey = new Map(
    declarations.map((decl) => [`${decl.stepId}\u0000${decl.declared.id}`, decl]),
  );
  // A consent choice hidden from the step's role holder asks everyone except that holder:
  // the holder steps aside and never counts as an eligible consenter (ADR 0050).
  const hiddenRole = hiddenFromRoleHolders(state, structure, entryIndex, proposalsArtifactId);
  const cardEligible = eligible.filter((peer) => !hiddenRole.has(peer));
  const cardEligibleSet = new Set(cardEligible);
  interface CastRecord extends ChoiceRecord {
    readonly owner: string;
    readonly updatedAt: number;
    readonly order: number;
  }
  const casts: CastRecord[] = [];
  // What each ballot says when it opens: a person's last answer on each pass over a card. Read
  // once the round's ballots are open (decisions are recorded as the last one opens).
  const openedOn = new Map<string, CastRecord>();
  let castOrder = 0;
  for (const value of values) {
    if (!stepIds.has(value.stepId)) continue;
    const decl = declByKey.get(`${value.stepId}\u0000${value.artifactId}`);
    if (decl === undefined) continue;
    const parsed = parseChoiceValue(value.text);
    for (const record of parsed.history) {
      const cast = {
        ...record,
        owner: value.owner,
        updatedAt: value.updatedAt,
        order: castOrder,
      };
      casts.push(cast);
      openedOn.set(
        [value.stepId, value.artifactId, value.owner, record.noteId, record.pass ?? 1].join(
          '\u0000',
        ),
        cast,
      );
      castOrder += 1;
    }
  }
  // Latest cast per (owner, noteId, version): the newest updatedAt wins, then the later entry.
  const latest = new Map<string, CastRecord>();
  const latestKey = (owner: string, noteId: string, version: number): string =>
    `${owner}\u0000${noteId}\u0000${version}`;
  for (const cast of casts) {
    const key = latestKey(cast.owner, cast.noteId, cast.version);
    const previous = latest.get(key);
    if (
      previous === undefined ||
      cast.updatedAt > previous.updatedAt ||
      (cast.updatedAt === previous.updatedAt && cast.order >= previous.order)
    ) {
      latest.set(key, cast);
    }
  }
  // Prior objectors: an owner whose latest cast on any version of this note is `object`.
  // A private change to agree before the reveal is not an objection; a cast made while the
  // person was eligible still stands if they later leave or lose `contribute` (finding 11).
  const objectorWasEligible = (owner: string): boolean => {
    const member = state.roster.find((candidate) => candidate.peer === owner);
    if (member === undefined) return true;
    // Participation (ADR 0073 §2): a deciding member's objection stands in either room kind.
    if (!isAssemblyMember(state, member)) return false;
    if (member.kind === 'guest' && member.guest !== undefined) return false;
    return true;
  };
  const objectorsByNote = new Map<string, Set<string>>();
  for (const cast of latest.values()) {
    if (cast.option !== 'object') continue;
    if (!objectorWasEligible(cast.owner)) continue;
    const set = objectorsByNote.get(cast.noteId) ?? new Set<string>();
    set.add(cast.owner);
    objectorsByNote.set(cast.noteId, set);
  }

  // Lazy consents recorded when a consent gate closed at its deadline (ADR 0049).
  const lazyRecords: LazyConsentRecord[] = (state.lazyConsents ?? []).filter(
    (record) =>
      record.entry === entryIndex && declByKey.has(`${record.stepId}\u0000${record.artifactId}`),
  );

  // Amendments attached to proposals and the author's chosen strategy.
  const { notes: amendmentNotes, strategies } = amendmentDeclarations(
    structure,
    proposalsArtifactId,
  );
  const amendmentDeclKeys = new Set(
    amendmentNotes.map((decl) => `${decl.stepId}\u0000${decl.declared.id}`),
  );
  const strategyDeclKeys = new Set(
    structure.steps.flatMap((step) =>
      step.artifacts
        .filter((declared) => strategies.includes(declared.id))
        .map((declared) => `${step.id}\u0000${declared.id}`),
    ),
  );
  const strategyByAmendment = new Map<string, string>();
  for (const value of values) {
    if (!stepIds.has(value.stepId)) continue;
    if (!strategyDeclKeys.has(`${value.stepId}\u0000${value.artifactId}`)) continue;
    const parsed = parseChoiceValue(value.text);
    for (const [amendmentId, choice] of Object.entries(parsed.current)) {
      if (choice.option !== 'defer') continue;
      strategyByAmendment.set(`${amendmentId}\u0000${value.owner}`, 'defer');
    }
  }
  const deferredProposals = new Set<string>();
  for (const value of values) {
    if (!stepIds.has(value.stepId)) continue;
    if (!amendmentDeclKeys.has(`${value.stepId}\u0000${value.artifactId}`)) continue;
    if (value.noteId === undefined || value.deleted === true || value.attachedTo === undefined)
      continue;
    // An amendment that came along with a folded duplicate amended that card, not this one.
    if (value.attachedFrom !== undefined) continue;
    if (strategyByAmendment.get(`${value.noteId}\u0000${value.owner}`) === 'defer') {
      deferredProposals.add(value.attachedTo);
    }
  }

  const cards: ConsentCardState[] = order.map((noteId) => {
    const card = cardById.get(noteId) as Artifact;
    const version = proposalVersionOf(card);
    const currentOption = (owner: string, atVersion: number): string | null => {
      const cast = latest.get(latestKey(owner, noteId, atVersion));
      return cast === undefined ? null : cast.option;
    };
    const lazyFor = (atVersion: number): Set<string> => {
      const peers = new Set<string>();
      for (const record of lazyRecords) {
        if (record.versions[noteId] !== atVersion) continue;
        for (const peer of record.peers) {
          if (cardEligibleSet.has(peer)) peers.add(peer);
        }
      }
      // Lazy consent covers silence only: someone who has a current choice is not counted twice.
      for (const owner of cardEligible) {
        if (currentOption(owner, atVersion) !== null) peers.delete(owner);
      }
      return peers;
    };
    const tallyAt = (atVersion: number): VersionTally => {
      const agree: string[] = [];
      const notYet: string[] = [];
      const objects: string[] = [];
      const lazyConsent = [...lazyFor(atVersion)];
      const lazySet = new Set(lazyConsent);
      for (const owner of cardEligible) {
        const option = currentOption(owner, atVersion);
        if (option === 'agree') agree.push(owner);
        else if (option === 'not-yet') notYet.push(owner);
        else if (option === 'object') objects.push(owner);
      }
      const noAnswer = cardEligible.filter(
        (owner) =>
          currentOption(owner, atVersion) !== 'agree' &&
          currentOption(owner, atVersion) !== 'not-yet' &&
          currentOption(owner, atVersion) !== 'object' &&
          !lazySet.has(owner),
      );
      return { version: atVersion, agree, notYet, objects, lazyConsent, noAnswer };
    };
    const tally = tallyAt(version);
    const reasons: Record<string, string> = {};
    for (const owner of [...tally.notYet, ...tally.objects]) {
      const reason = latest.get(latestKey(owner, noteId, version))?.reason;
      if (reason !== undefined) reasons[owner] = reason;
    }
    const priorObjectors = [...(objectorsByNote.get(noteId) ?? new Set<string>())];
    const confirmed = typeof card.confirmedVersion === 'number' && card.confirmedVersion >= version;
    const cleared =
      priorObjectors.length === 0 ||
      priorObjectors.every((owner) => currentOption(owner, version) === 'agree');
    const deferred = deferredProposals.has(noteId) && cleared && confirmed;

    let status: ProposalConsentStatus;
    if (tally.objects.length > 0) status = 'objected';
    else if (tally.notYet.length > 0) status = 'clarify';
    else if (deferred) status = 'deferred';
    else if (!cleared) status = 'awaiting';
    else if (priorObjectors.length > 0 && !confirmed) status = 'awaiting';
    else if (
      cardEligible.length > 0 &&
      tally.agree.length + tally.lazyConsent.length === cardEligible.length
    ) {
      status = 'agreed';
    } else if (
      tally.agree.length === 0 &&
      tally.notYet.length === 0 &&
      tally.objects.length === 0 &&
      tally.lazyConsent.length === 0
    ) {
      status = 'unanswered';
    } else {
      status = 'waiting';
    }

    // Earlier versions' tallies, newest first, kept in the trail (D5).
    const versionsSeen = new Set<number>();
    for (const cast of casts) {
      if (cast.noteId === noteId && cast.version < version) versionsSeen.add(cast.version);
    }
    const superseded = [...versionsSeen]
      .sort((first, second) => second - first)
      .map((atVersion) => tallyAt(atVersion));

    const raised = [...openedOn.values()].flatMap((cast): RaisedConcern[] =>
      cast.noteId === noteId && (cast.option === 'not-yet' || cast.option === 'object')
        ? [
            {
              peer: cast.owner,
              option: cast.option,
              version: cast.version,
              at: cast.at,
              ...(cast.reason !== undefined ? { reason: cast.reason } : {}),
            },
          ]
        : [],
    );
    raised.sort((first, second) => first.at - second.at);

    return {
      noteId,
      owner: card.owner,
      text: card.text,
      ...decisionFieldsOf(card),
      version,
      status,
      agree: tally.agree,
      notYet: tally.notYet,
      objects: tally.objects,
      lazyConsent: tally.lazyConsent,
      noAnswer: tally.noAnswer,
      reasons,
      priorObjectors,
      confirmed,
      deferred,
      ...(card.retires !== undefined
        ? { retires: card.retires.map((target) => ({ ...target })) }
        : {}),
      superseded,
      raised,
    };
  });

  return { proposalsArtifactId, eligible: cardEligible, cards };
}

/**
 * Whether a proposal status still needs the re-consent loop: an objection, a request to be
 * heard, or an amendment waiting for the objector to clear or the proposer to confirm.
 */
export function statusNeedsLoop(status: ProposalConsentStatus): boolean {
  return status === 'objected' || status === 'clarify' || status === 'awaiting';
}

/** How many times a step has started in an entry (1 on its first pass; ADR 0049). */
export function loopPassCountOf(
  state: SessionState,
  entryIndex: number,
  structureId: string,
  stepId: string,
  /** The count of a step never entered: 1 for the running step (its first pass), 0 otherwise. */
  unvisited = 1,
): number {
  const visit = (state.stepVisits ?? []).find(
    (candidate) =>
      candidate.stringIndex === entryIndex &&
      candidate.structureId === structureId &&
      candidate.stepId === stepId,
  );
  return visit?.count ?? unvisited;
}

/**
 * Every proposal's version, status and answers, as one comparable hash: two passes with the
 * same hash changed nothing the loop rule reads. Hashed, so the `stepStarted` event that
 * carries it names nobody's answer.
 */
export function consentFingerprintOf(
  state: SessionState,
  structure: StructurePlan,
  entryIndex: number,
  proposalsArtifactId: string,
): string {
  const sorted = (peers: readonly string[]): string[] => [...peers].sort();
  const text = JSON.stringify(
    consentStateOf(state, structure, entryIndex, proposalsArtifactId)
      .cards.map((card) => [
        card.noteId,
        card.version,
        card.status,
        sorted(card.agree),
        sorted(card.notYet),
        sorted(card.objects),
        card.confirmed,
        card.deferred,
      ])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
  );
  return hashSeed(text).toString(16);
}

/** Where a loop returns, and (for a consent loop) the consent state it returns with. */
export interface ConsentLoopReturn {
  readonly index: number;
  readonly seen?: string;
}

/**
 * The rework rule of a step: when leaving a step that declares `reworkLoop` while its red /
 * amber / green survey holds a red or amber answer, return to the earlier `back` step, at most
 * `max` passes of this step (2 by default). Returns the step index, or undefined to go on.
 */
export function reworkLoopTarget(
  state: SessionState,
  structure: StructurePlan,
  step: StepPlan,
  entryIndex: number,
): ConsentLoopReturn | undefined {
  const rework = step.reworkLoop;
  if (rework === undefined) return undefined;
  const max = rework.max !== undefined ? Math.max(2, Math.floor(rework.max)) : 2;
  if (loopPassCountOf(state, entryIndex, structure.id, step.id) >= max) return undefined;
  if (nothingLeftToSettle(state, structure, entryIndex, rework.survey)) return undefined;
  const index = structure.steps.findIndex((candidate) => candidate.id === rework.back);
  return index >= 0 ? { index } : undefined;
}

/**
 * The loop rule of a step (ADR 0049): when leaving a step that declares `loop`, return to the
 * published step while any proposal still needs the loop, up to its `max` passes (3 by
 * default), never on a facilitator's judgement. The bound counts both the looping step and
 * the step it returns to, so two loops sharing a target (a consent step and a re-consent step
 * that both return to the questions step) cannot run it more than `max` times between them.
 * A pass that changed nothing does not loop again: when the proposals' versions, statuses
 * and answers are what they were when a loop last returned to a target, the room goes on
 * rather than repeating the same steps. Returns an earlier step and the state it returns
 * with, or undefined to continue forward (unresolved proposals stay unrecorded).
 */
export function consentLoopTarget(
  state: SessionState,
  structure: StructurePlan,
  step: StepPlan,
  entryIndex: number,
): ConsentLoopReturn | undefined {
  const loop = step.loop;
  if (loop === undefined || loop.while !== 'consent-unresolved') return undefined;
  const max = loop.max !== undefined ? Math.max(1, Math.floor(loop.max)) : 3;
  if (loopPassCountOf(state, entryIndex, structure.id, step.id) >= max) return undefined;
  const summary = consentStateOf(state, structure, entryIndex, loop.proposals);
  const statuses = new Set(summary.cards.map((card) => card.status));
  const seen = consentFingerprintOf(state, structure, entryIndex, loop.proposals);
  /** The index of a loop target with passes left that the room has not stalled on, or -1. */
  const target = (stepId: string): number => {
    const index = structure.steps.findIndex((candidate) => candidate.id === stepId);
    if (index < 0) return -1;
    if (loopPassCountOf(state, entryIndex, structure.id, stepId, 0) >= max) return -1;
    const visit = (state.stepVisits ?? []).find(
      (candidate) =>
        candidate.stringIndex === entryIndex &&
        candidate.structureId === structure.id &&
        candidate.stepId === stepId,
    );
    return visit?.loopSeen === seen ? -1 : index;
  };
  if (statuses.has('clarify') && loop.questions !== undefined) {
    const index = target(loop.questions);
    if (index >= 0) return { index, seen };
  }
  if ((statuses.has('objected') || statuses.has('awaiting')) && loop.resolve !== undefined) {
    const index = target(loop.resolve);
    if (index >= 0) return { index, seen };
  }
  return undefined;
}

/**
 * Whether a step marked `skipWhenSettled` has nothing left to do: for a red / amber / green
 * survey, no member answered red or amber; for consent proposals, no proposal still needs the
 * loop or re-consent. Silence on a survey is no answer, so it leaves nothing to rework.
 */
export function nothingLeftToSettle(
  state: SessionState,
  structure: StructurePlan,
  entryIndex: number,
  artifactId: string,
): boolean {
  const survey = structure.steps
    .flatMap((step) => step.artifacts.map((artifact) => ({ step, artifact })))
    .find(({ artifact }) => artifact.id === artifactId && artifact.kind === 'score');
  if (survey !== undefined) {
    return !entryValues(state, entryIndex).some((value) => {
      if (
        value.stepId !== survey.step.id ||
        value.artifactId !== artifactId ||
        value.deleted === true
      ) {
        return false;
      }
      const answers = Object.values(parseScoreText(value.text)?.answers ?? {});
      return answers.includes('red') || answers.includes('amber');
    });
  }
  return unresolvedProposalIdsOf(state, structure, entryIndex, artifactId).size === 0;
}

/**
 * The proposal card IDs that still need the loop (offered for an `onlyUnresolved` re-consent
 * step): amended or objected proposals only.
 */
export function unresolvedProposalIdsOf(
  state: SessionState,
  structure: StructurePlan,
  entryIndex: number,
  proposalsArtifactId: string,
): ReadonlySet<string> {
  const summary = consentStateOf(state, structure, entryIndex, proposalsArtifactId);
  return new Set(
    summary.cards
      .filter(
        (card) =>
          statusNeedsLoop(card.status) ||
          // An amended or once-objected proposal still needs re-consent when some eligible
          // person has not answered the new version yet.
          (card.status === 'waiting' && (card.version > 1 || card.priorObjectors.length > 0)),
      )
      .map((card) => card.noteId),
  );
}

/** Whether a desk/board card is an agreed decision recorded by the engine. */
export function isRecordedDecision(card: Artifact): boolean {
  return card.decision !== undefined;
}
