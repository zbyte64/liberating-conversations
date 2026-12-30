import type { RejectionReason } from '@libcon/engine';

/**
 * What a refused command says on screen, one sentence per engine rejection code: the problem,
 * then what to do about it. A code the engine adds later falls back to a generic sentence
 * rather than showing the raw code.
 */
const SENTENCES: Record<RejectionReason, string> = {
  'not-member': 'You are not part of this session, so this cannot be done from here.',
  'missing-capability': 'Your role in this room does not allow that.',
  'unknown-structure': 'That structure is not in this string.',
  'no-session': 'The session has not started yet.',
  invalid: 'That does not fit the current step. Check the step and try again.',
  'no-timer': 'There is no timer running to change.',
  'not-last-step': 'This is the last step of the structure. Finish the structure to move on.',
  'stale-step': 'The room has already moved on from that step. Check where it is now.',
  'unknown-peer': 'That person has already left the room.',
  'cannot-target-host': 'The host cannot be changed this way.',
  'cannot-grant-unheld': 'You can only give on what you hold yourself.',
  'cannot-change-own-scope': 'You cannot change your own permissions.',
  'unknown-artifact': 'That card is no longer in the room.',
  'unknown-note': 'That note is no longer in the room.',
  'empty-note': 'A note needs some text before it can be added.',
  'no-core-group': 'This step needs a group to hold it, and none is formed yet.',
  'agents-excluded': 'Agents do not take part in this step.',
  'rate-limited': 'Too many changes at once. Wait a moment and try again.',
  'unknown-proposal': 'That proposal is no longer open.',
  'stations-unseated': 'The stations cannot be seated yet. Check the station cards and try again.',
  'gate-closed': 'The gate for this step has closed, so it no longer takes changes.',
  'own-card': 'Spend your dots on other people’s cards.',
  'zone-full': 'That zone is full. Move a card out before adding another.',
  'not-yet-open':
    'The next step has not opened for you yet. Wait for the group before it to finish.',
  'already-nudged': 'A reminder has already gone out for this step.',
  'digest-too-soon': 'That person already received a digest in the last 24 hours.',
  'anonymous-closed': 'This anonymous survey is closed, so answers can no longer change.',
  'guest-scope': 'A guest can only answer the one artifact they were invited to.',
  'guest-consent': 'Agree to the consent sentence before answering.',
  'ledger-full':
    'This ledger is full: a string holds at most three boards, 200 entries per board and 200 commitments.',
  'ledger-board-full': 'This board already holds 200 kept entries for the ledger.',
  'not-owner': 'Only its author can do that (or a facilitator, for a carried entry).',
  'no-cadence': 'This string does not repeat, so there is no next run to start.',
  'run-not-finished': 'Finish this run before starting the next one.',
  'no-speakers': 'No people are present yet, so there is nobody to speak in a round.',
  'turn-active': 'A spoken round is already running. Finish or stop it first.',
  'no-turn': 'No spoken round is running.',
  'not-your-turn': 'Only the current speaker can do that.',
  'turn-untimed': 'This round has no per-speaker timer, so only the speaker can finish their turn.',
  'turn-not-silent': 'The current speaker still has time on their turn.',
  'turn-no-pass': 'This round does not allow passing.',
  removed: 'That seat was removed from the room until its review date.',
  'assembly-excluded-step':
    'An agent assembly cannot run an agents-excluded step. Use a group-visible assembly variant.',
  'seat-taken': 'Someone with that model already has a seat in this assembly.',
  'room-rule': 'That breaks a rule the room agreed to. Revise it to fit the rule above.',
  'invite-only': 'This group admits members by invitation only.',
  'group-full': 'The group has reached the size its charter agreed to.',
  'agents-not-allowed': 'The group’s charter does not allow agents in this room.',
  'over-charter': 'The group’s charter does not allow that capability for an agent.',
  'key-required':
    'This group asks each member to prove their per-group key. Use a passkey or your device key and try again.',
};

const GENERIC = 'That did not go through. Try again, or ask the facilitator if it keeps happening.';

/** What a knock-key refusal says on the door's page (ADR 0070 §3). */
const KNOCK_REFUSALS: Record<string, string> = {
  'lobby-full': "This group's door is busy. Try again later.",
  'invite-only': 'This group admits members by invitation only.',
  'key-required':
    'This group asks each member to prove their per-group key. Use a passkey or your device key and try again.',
};

/** The sentence for a knock refusal from the state host, or the generic one. */
export function knockRefusalSentence(reason: string): string {
  return KNOCK_REFUSALS[reason] ?? GENERIC;
}

/** The sentence for a refusal code; an unknown code gets the generic sentence. */
export function refusalSentence(
  reason: string,
  context: { readonly seatWriter?: boolean } = {},
): string {
  if (reason === 'missing-capability' && context.seatWriter === true) {
    return 'Only the person in the seat writes here — take the seat to write';
  }
  return Object.hasOwn(SENTENCES, reason) ? SENTENCES[reason as RejectionReason] : GENERIC;
}
