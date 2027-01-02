/**
 * Marking and deleting notes, and the chain shape (depth, height, descendants) a chain card hangs in.
 */
import { writerRefusal, writeStep } from './artifacts.js';
import { noLiveCard } from './missing-card.js';
import { ownCard } from './notes.js';
import { consentStateOf } from '../consent.js';
import { type CommandContext, currentStructure, reject } from './shared.js';
import type {
  Artifact,
  ArtifactPlan,
  Command,
  CommandResult,
  SessionMember,
  SessionState,
  StepPlan,
} from '../model.js';
import { isVisibleTo } from '../privacy.js';
import { groupOf, memberOf } from '../state/index.js';

/**
 * Whether `from` may mark a card owned by `owner` under the step's marker rule: the author
 * (`author`, the default), or a member of the card's group (`group`). Under `all` everyone may.
 */
function mayMark(
  state: SessionState,
  step: StepPlan,
  declared: ArtifactPlan,
  from: string,
  owner: string,
): boolean {
  if (declared.marker !== 'group') return owner === from;
  if (owner === from || step.grouping.kind === 'all') return true;
  return groupOf(state, from)?.members.includes(owner) === true;
}

/**
 * Set or clear one card's status in this step (`notes` with `statuses`). The status is one the
 * step declares; `null` clears it along with its reason. A reason comes only with a status,
 * trimmed, 1 to 140 characters. The event carries the whole card, so every board reads the
 * same status and `statusBy` names the peer who set it.
 */
export function markNote(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'markNote' }>,
  context: CommandContext,
): CommandResult {
  const step = writeStep(state, from, command.artifactId);
  if (!step) return reject('no-session', 'the session has not started');
  const declared = step.artifacts.find((artifact) => artifact.id === command.artifactId);
  if (!declared || declared.kind !== 'notes' || declared.statuses === undefined) {
    return reject('unknown-artifact', `this step marks no statuses on ${command.artifactId}`);
  }
  const sender = memberOf(state, from) as SessionMember;
  // Safety boundary (ADR 0073 §2): `agents-excluded` stays keyed on the agent flag.
  if (sender.agent && step.visibility === 'agents-excluded') {
    return reject('agents-excluded', 'this step keeps its content away from agents');
  }
  const refused = writerRefusal(state, step, declared, sender, from);
  if (refused) return refused;
  if (command.status !== null && !declared.statuses.includes(command.status)) {
    return reject('invalid', `${command.status} is not a status of ${command.artifactId}`);
  }
  if (command.status === null && command.reason !== undefined) {
    return reject('invalid', 'a reason needs a status');
  }
  const reason = command.reason?.trim();
  if (reason !== undefined && (reason.length < 1 || reason.length > 140)) {
    return reject('invalid', 'a reason is 1 to 140 characters');
  }
  let card = state.artifacts.find(
    (value) =>
      value.stepId === step.id &&
      value.artifactId === command.artifactId &&
      value.noteId === command.noteId &&
      value.deleted !== true,
  );
  if (card === undefined && command.status !== null) {
    // A kept card from an earlier step of this structure can be brought into the running
    // step: copy it here with the new status, keeping its noteId so it stays one card.
    const structure = currentStructure(state);
    const order = new Map(structure?.steps.map((candidate, index) => [candidate.id, index]) ?? []);
    let source: Artifact | undefined;
    let sourceAt = -1;
    for (const value of state.outputs) {
      if (
        value.artifactId !== command.artifactId ||
        value.noteId !== command.noteId ||
        value.owner !== from ||
        value.deleted === true ||
        value.held === true ||
        (state.stringIndex !== null &&
          value.entry !== undefined &&
          value.entry !== state.stringIndex)
      ) {
        continue;
      }
      const at = order.get(value.stepId);
      if (at === undefined) continue;
      if (
        source === undefined ||
        at > sourceAt ||
        (at === sourceAt && value.updatedAt >= source.updatedAt)
      ) {
        source = value;
        sourceAt = at;
      }
    }
    if (source !== undefined) card = { ...source, stepId: step.id };
  }
  if (!card) {
    return reject('unknown-note', `${command.noteId} is not a live card on ${command.artifactId}`);
  }
  if (!mayMark(state, step, declared, from, card.owner)) {
    return reject(
      'missing-capability',
      `this step's marker rule does not let you mark ${command.noteId}`,
    );
  }
  const { status: _status, statusBy: _statusBy, reason: _reason, entry: _entry, ...plain } = card;
  const artifact: Artifact =
    command.status === null
      ? { ...plain, updatedAt: context.now }
      : {
          ...plain,
          status: command.status,
          statusBy: from,
          ...(reason !== undefined ? { reason } : {}),
          updatedAt: context.now,
        };
  return { ok: true, events: [{ type: 'noteMarked', artifact }] };
}

/**
 * Tear one of the sender's own cards off the board. The event names the copy that sits in
 * the current step (the board's live copy), so the reducer removes what the person sees;
 * the record marks every copy of the card torn. Undo re-posts the carried card.
 */
export function deleteNote(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'deleteNote' }>,
): CommandResult {
  const found = ownCard(state, from, command.artifactId, command.noteId, ['notes', 'links']);
  if (!found.ok) return found;
  const step = found.step;
  // The deal is fixed for the round: tearing off a dealt card would reshuffle who holds which
  // card while members are already working on theirs (the same rule as a new card, notes.ts).
  if (step.routing !== undefined && command.artifactId === step.routing.of) {
    return reject(
      'invalid',
      `the ${command.artifactId} cards are dealt for this round; set a card aside once the round ends`,
    );
  }
  const live = step
    ? state.artifacts.find(
        (value) =>
          value.stepId === step.id &&
          value.artifactId === command.artifactId &&
          value.noteId === command.noteId,
      )
    : undefined;
  return { ok: true, events: [{ type: 'noteDeleted', artifact: live ?? found.artifact }] };
}

/**
 * Fold one's own card into another card of the same notes artifact (ADR 0080): the card leaves
 * like a torn card and its words ride on the target as a `folded` entry. Only the author (or a
 * relay for them) may, only between cards everyone can already read, and never during a deal.
 */
export function foldNote(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'foldNote' }>,
): CommandResult {
  const found = ownCard(state, from, command.artifactId, command.noteId, ['notes']);
  if (!found.ok) return found;
  const { step, artifact: card } = found;
  if (step.routing !== undefined && command.artifactId === step.routing.of) {
    return reject(
      'invalid',
      `the ${command.artifactId} cards are dealt for this round; fold a card once the round ends`,
    );
  }
  // Folding never reveals a card early: the step shows the board to everyone, and both cards
  // are already readable there.
  if (step.visibility !== 'all') {
    return reject('invalid', 'fold on a step where the whole room sees the board');
  }
  if (command.into === command.noteId) return reject('invalid', 'a card cannot fold into itself');
  const target = state.artifacts.find(
    (value) =>
      value.stepId === step.id &&
      value.artifactId === command.artifactId &&
      value.noteId === command.into,
  );
  if (target === undefined) {
    // Two authors folding into each other at once: the other card is already in this one, which
    // is all the fold asked for.
    if (card.folded?.some((entry) => entry.noteId === command.into) === true) {
      return { ok: true, events: [] };
    }
    // An agreed proposal has left the round: what everyone agreed to takes no more words.
    const structure = currentStructure(state);
    const agreed =
      structure !== undefined &&
      consentStateOf(state, structure, state.stringIndex ?? 0, command.artifactId).cards.some(
        (value) => value.noteId === command.into && value.status === 'agreed',
      );
    return reject(
      'unknown-note',
      agreed
        ? `${command.into} is already agreed, so nothing folds into it: if your card adds nothing to it, take your card off the board (deleteNote)`
        : noLiveCard(state, step.id, command.artifactId, command.into),
    );
  }
  if (!isVisibleTo(state, card, null) || !isVisibleTo(state, target, null)) {
    return reject(
      'invalid',
      'fold only between cards everyone can read; a held, author-only or withheld card stays put',
    );
  }
  const folded = [
    ...(target.folded ?? []),
    ...(card.folded ?? []),
    {
      owner: card.owner,
      noteId: command.noteId,
      text: card.text,
      ...(card.source !== undefined ? { source: { ...card.source } } : {}),
    },
  ];
  const { folded: _folded, ...plain } = card;
  return {
    ok: true,
    events: [{ type: 'noteFolded', artifact: plain, into: { ...target, folded } }],
  };
}

/** The root card a chain grows from (the card itself when it hangs on nothing). */
export function chainRootOf(cards: readonly Artifact[], noteId: string): Artifact | undefined {
  const byId = new Map(cards.flatMap((card) => (card.noteId ? [[card.noteId, card]] : [])));
  const seen = new Set<string>();
  let current = byId.get(noteId);
  while (current !== undefined) {
    const id = current.noteId as string;
    if (seen.has(id)) break;
    seen.add(id);
    const parent = current.attachedTo !== undefined ? byId.get(current.attachedTo) : undefined;
    if (parent === undefined) break;
    current = parent;
  }
  return current;
}

/** The length of the chain from its root to `noteId`, the root counting as 1 (ADR 0035 §4). */
export function chainDepth(cards: readonly Artifact[], noteId: string): number {
  const byId = new Map(cards.flatMap((card) => (card.noteId ? [[card.noteId, card]] : [])));
  const seen = new Set<string>();
  let depth = 1;
  let current = byId.get(noteId);
  while (current !== undefined) {
    seen.add(current.noteId as string);
    const parent = current.attachedTo !== undefined ? byId.get(current.attachedTo) : undefined;
    if (parent === undefined || seen.has(parent.noteId as string)) break;
    depth += 1;
    current = parent;
  }
  return depth;
}

/** How many cards deep the subtree rooted at `noteId` is, counting `noteId` itself as 1. */
export function subtreeHeight(cards: readonly Artifact[], noteId: string): number {
  const children = new Map<string, string[]>();
  for (const card of cards) {
    if (card.noteId === undefined || card.attachedTo === undefined) continue;
    const list = children.get(card.attachedTo) ?? [];
    list.push(card.noteId);
    children.set(card.attachedTo, list);
  }
  const walk = (id: string, seen: Set<string>): number => {
    if (seen.has(id)) return 0;
    seen.add(id);
    let deepest = 0;
    for (const child of children.get(id) ?? []) deepest = Math.max(deepest, walk(child, seen));
    return deepest + 1;
  };
  return walk(noteId, new Set());
}

/** Whether `candidateId` hangs anywhere below `ancestorId` in the same live chain. */
export function isDescendant(
  cards: readonly Artifact[],
  ancestorId: string,
  candidateId: string,
): boolean {
  if (candidateId === ancestorId) return true;
  const byId = new Map(cards.flatMap((card) => (card.noteId ? [[card.noteId, card]] : [])));
  const seen = new Set<string>();
  let current = byId.get(candidateId);
  while (current !== undefined && current.noteId !== undefined) {
    if (seen.has(current.noteId)) break;
    seen.add(current.noteId);
    if (current.attachedTo === ancestorId) return true;
    current = current.attachedTo !== undefined ? byId.get(current.attachedTo) : undefined;
  }
  return false;
}
