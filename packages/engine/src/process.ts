/**
 * Process changes by consent (ADR 0054): a pure, shared reading of the room's process-change
 * trail. Any member or agent may propose; only eligible humans answer (agree, not yet, object);
 * every eligible human must agree before a structured change applies, and silence never agrees.
 * The helpers are shared by the command path, the view, the exports and the MCP bridge.
 */
import { consentEligiblePeers } from './consent.js';
import type {
  ProcessChange,
  ProcessChangeOption,
  ProcessChangeRecordStatus,
  SessionState,
} from './model.js';

/** The options fixed for a process change. */
export const PROCESS_CHANGE_OPTIONS: readonly ProcessChangeOption[] = [
  'agree',
  'not-yet',
  'object',
];

/** The answer tally of one process change over the room's current eligible humans. */
export interface ProcessChangeTally {
  readonly eligible: readonly string[];
  readonly status: 'agreed' | 'not-yet' | 'objected' | 'waiting' | 'unanswered';
  readonly agree: readonly string[];
  readonly notYet: readonly string[];
  readonly objects: readonly string[];
  readonly noAnswer: readonly string[];
}

/** Whether a process change belongs to the running step (or the showing summary). */
export function processChangeScopeMatches(state: SessionState, change: ProcessChange): boolean {
  if (change.where === 'summary') {
    const summary = state.summary;
    return (
      summary !== null &&
      state.current === null &&
      summary.stringIndex === change.stringIndex &&
      summary.structureId === change.structureId &&
      !summary.last
    );
  }
  const current = state.current;
  if (current === null || state.summary !== null) return false;
  if ((state.stringIndex ?? 0) !== change.stringIndex) return false;
  if (current.structureId !== change.structureId) return false;
  if (current.stepIndex !== change.stepIndex) return false;
  if (change.stepId !== undefined && change.stepId !== '') {
    const structure = state.string.structures.find((plan) => plan.id === current.structureId);
    if (structure?.steps[current.stepIndex]?.id !== change.stepId) return false;
  }
  if (change.round !== undefined && currentRound(state) !== change.round) return false;
  return true;
}

/** The running round, kept local so this module never imports the command path. */
function currentRound(state: SessionState): number {
  return state.rotation?.round !== undefined ? state.rotation.round + 1 : (state.timer?.round ?? 1);
}

/** The display status of a process change: open changes whose step moved on read expired. */
export function processChangeRecordStatusOf(
  state: SessionState,
  change: ProcessChange,
): ProcessChangeRecordStatus {
  if (change.status === 'open' && !processChangeScopeMatches(state, change)) return 'expired';
  return change.status;
}

/** The answer tally of one process change over the room's current eligible humans. */
export function processChangeTallyOf(
  state: SessionState,
  change: ProcessChange,
): ProcessChangeTally {
  return tallyAnswers(state, change.answers);
}

/**
 * Tally agree / not-yet / object answers over the room's current eligible humans: every
 * eligible human must agree; an eligible-or-removed objector keeps blocking; silence never
 * agrees (ADR 0054, reused by the frame in ADR 0058).
 */
export function tallyAnswers(
  state: SessionState,
  answers: readonly { readonly peer: string; readonly option: ProcessChangeOption }[],
): ProcessChangeTally {
  const eligible = consentEligiblePeers(state);
  const eligibleSet = new Set(eligible);
  const latest = new Map<string, ProcessChangeOption>();
  for (const answer of answers) latest.set(answer.peer, answer.option);
  const agree: string[] = [];
  const notYet: string[] = [];
  const objects: string[] = [];
  const noAnswer: string[] = [];
  for (const peer of eligible) {
    const option = latest.get(peer);
    if (option === 'agree') agree.push(peer);
    else if (option === 'not-yet') notYet.push(peer);
    else if (option === 'object') objects.push(peer);
    else noAnswer.push(peer);
  }
  // An objection cast while its owner was eligible keeps blocking after the objector is
  // removed or loses `contribute` (the same rule as consent's prior objectors, ADR 0049 §11).
  for (const [peer, option] of latest) {
    if (eligibleSet.has(peer) || option !== 'object') continue;
    if (processObjectorKeepsBlocking(state, peer)) objects.push(peer);
  }
  let status: ProcessChangeTally['status'];
  if (objects.length > 0) status = 'objected';
  else if (notYet.length > 0) status = 'not-yet';
  else if (eligible.length > 0 && agree.length === eligible.length) status = 'agreed';
  else if (agree.length + notYet.length + objects.length === 0) status = 'unanswered';
  else status = 'waiting';
  return { eligible, status, agree, notYet, objects, noAnswer };
}

/** A human who could answer when they objected keeps blocking even after removal or revocation. */
function processObjectorKeepsBlocking(state: SessionState, peer: string): boolean {
  const member = state.roster.find((candidate) => candidate.peer === peer);
  if (member === undefined) return true;
  if (member.agent === true) return false;
  return !(member.kind === 'guest' && member.guest !== undefined);
}

/** The display name of a peer for process-change lines. */
export function processChangeNameOf(state: SessionState, peer: string): string {
  return state.roster.find((member) => member.peer === peer)?.name ?? 'Someone (removed)';
}

/** The title of the structure a `next-structure` change names, when known. */
function nextStructureTitle(state: SessionState, change: ProcessChange): string {
  const id = change.entry?.structureId ?? '';
  const plan = change.structure ?? state.string.structures.find((structure) => structure.id === id);
  return plan?.title ?? (id === '' ? 'another structure' : id);
}

/** A one-line statement of what the room is being asked to agree to. */
export function processChangeLabel(state: SessionState, change: ProcessChange): string {
  switch (change.kind) {
    case 'extend': {
      const minutes = change.minutes ?? 0;
      return `Extend this step by ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`;
    }
    case 'skip':
      return 'Skip the current step';
    case 'repeat':
      return 'Repeat the current step';
    case 'next-structure':
      return `Run ${nextStructureTitle(state, change)} next instead`;
    case 'other': {
      const text = change.text?.trim() ?? '';
      return text === '' ? 'Other process change' : text;
    }
    case 'frame-rule': {
      const text = change.text?.trim() ?? '';
      if (change.rule === null || text === '') return 'Drop the lazy-consent clause';
      const scope = change.scope?.trim() ?? '';
      return `Add a lazy-consent clause: “${text}”${scope === '' ? '' : ` (${scope})`}`;
    }
  }
}

/** What the proposed change costs or affects, in one plain sentence. */
export function processChangeCost(change: ProcessChange): string {
  switch (change.kind) {
    case 'extend': {
      const minutes = change.minutes ?? 0;
      return `Adds ${minutes} ${minutes === 1 ? 'minute' : 'minutes'} to the current step's timer; the plan is otherwise unchanged.`;
    }
    case 'skip':
      return 'Leaves the rest of this step now; the step is not completed and the next step starts.';
    case 'repeat':
      return 'Runs this step again from its start with a fresh timer; work already collected stays.';
    case 'next-structure':
      return 'Replaces only the structure after this summary; the entries already run stay as they were.';
    case 'other':
      return 'Applies no automatic change: the agreement is recorded in the trail for the room to act on.';
    case 'frame-rule':
      if (change.rule === null || (change.text?.trim() ?? '') === '') {
        return 'Removing a silence-counts rule protects people and applies at once, without consent.';
      }
      return 'Silence at a deadline will count as consent for anyone who has not answered; every eligible person must agree.';
  }
}

/** The open process changes belonging to the running step or summary, newest first. */
export function activeProcessChangesOf(state: SessionState): readonly ProcessChange[] {
  return [...(state.processChanges ?? [])]
    .reverse()
    .filter((change) => change.status === 'open' && processChangeScopeMatches(state, change));
}

/** All process changes for the trail, newest first. */
export function processChangesOf(state: SessionState): readonly ProcessChange[] {
  return [...(state.processChanges ?? [])].reverse();
}

/** One change's answers by option, as names for the panel and MCP status. */
export interface ProcessChangeAnswerNames {
  readonly agree: readonly string[];
  readonly notYet: readonly string[];
  readonly objects: readonly string[];
  readonly noAnswer: readonly string[];
}

/** Resolve the tally's peers to display names. */
export function processChangeAnswerNames(
  state: SessionState,
  change: ProcessChange,
): ProcessChangeAnswerNames {
  const tally = processChangeTallyOf(state, change);
  const names = (peers: readonly string[]): string[] =>
    peers.map((peer) => processChangeNameOf(state, peer));
  return {
    agree: names(tally.agree),
    notYet: names(tally.notYet),
    objects: names(tally.objects),
    noAnswer: names(tally.noAnswer),
  };
}

/** The Markdown trail of process changes: proposed, answered, applied / withdrawn / expired. */
export function processChangeLines(state: SessionState): string[] {
  const changes = state.processChanges ?? [];
  if (changes.length === 0) return [];
  return changes.map((change) => {
    const proposer = processChangeNameOf(state, change.by);
    const status = processChangeRecordStatusOf(state, change);
    const label = processChangeLabel(state, change);
    const tally = processChangeTallyOf(state, change);
    const relayers = new Map(
      change.answers.flatMap((answer) =>
        answer.relayedBy !== undefined ? [[answer.peer, answer.relayedBy] as const] : [],
      ),
    );
    const names = (peers: readonly string[]): string =>
      peers.map((peer) => processChangeNameOf(state, peer)).join(', ');
    const answered = (peers: readonly string[]): string =>
      peers
        .map((peer) => {
          const relayer = relayers.get(peer);
          const name = processChangeNameOf(state, peer);
          return relayer === undefined
            ? name
            : `${name} (relayed by ${processChangeNameOf(state, relayer)})`;
        })
        .join(', ');
    const parts: string[] = [`Proposed by ${proposer}: ${label}`];
    if (tally.agree.length > 0) parts.push(`Agree: ${answered(tally.agree)}`);
    if (tally.notYet.length > 0) parts.push(`Not yet: ${answered(tally.notYet)}`);
    if (tally.objects.length > 0) parts.push(`Object: ${answered(tally.objects)}`);
    if (status === 'open' && tally.noAnswer.length > 0) {
      parts.push(`No answer yet: ${names(tally.noAnswer)}`);
    }
    if (status === 'open' && change.blocked !== undefined) {
      parts.push(`Blocked: ${change.blocked.detail}`);
    }
    if (status === 'applied' && change.appliedBy === 'protects-members') {
      parts.push('Applied at once (narrowing protects members)');
    } else if (status === 'applied') {
      parts.push(
        `Applied by the room's agreement${change.agreedBy !== undefined ? ` (${names(change.agreedBy)})` : ''}`,
      );
    } else if (status === 'withdrawn') {
      parts.push('Withdrawn by the proposer');
    } else if (status === 'expired') {
      parts.push('Expired when the step changed');
    } else {
      parts.push('Open');
    }
    return `- ${parts.join('; ')}.`;
  });
}
