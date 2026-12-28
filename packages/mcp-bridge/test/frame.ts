import type { Command } from '@libcon/engine';
import type { FlowSession } from '@libcon/agent-peer';
import type { BridgePeer } from '../src/peer.js';

function isEligible(
  member: {
    readonly agent: boolean;
    readonly kind?: string;
    readonly guest?: unknown;
    readonly peer: string;
    readonly capabilities: readonly string[];
  },
  banned: readonly string[],
): boolean {
  return (
    !member.agent &&
    !(member.kind === 'guest' && member.guest !== undefined) &&
    !banned.includes(member.peer) &&
    member.capabilities.includes('contribute')
  );
}

/**
 * Every eligible human agrees to the open frame through the bridge host. If the room has no
 * human member yet, a human owner named `human` is admitted so the frame can be agreed; tests
 * that care about the roster admit their own humans first.
 */
export function agreeFrame(peer: BridgePeer, human = 'human'): void {
  if (peer.state.frame?.status !== 'open') return;
  if (!peer.state.roster.some((member) => isEligible(member, peer.state.banned))) {
    peer.session.admitPeer(human, 'Human', ['observe', 'contribute']);
  }
  for (let guard = 0; guard < 200; guard += 1) {
    const state = peer.state;
    if (state.frame?.status !== 'open') return;
    const next = state.roster.find(
      (member) =>
        isEligible(member, state.banned) &&
        state.frame?.answers.find((answer) => answer.peer === member.peer)?.option !== 'agree',
    );
    if (next === undefined) return;
    const command: Command =
      next.peer === peer.peerId
        ? { type: 'answerFrame', option: 'agree' }
        : { type: 'answerFrame', option: 'agree', relayFor: next.peer };
    peer.session.command(command);
    if (peer.lastRefusal !== '') throw new Error(`answerFrame: ${peer.lastRefusal}`);
  }
}

/** The same for a human state-host FlowSession (a human-hosted room in the bridge tests). */
export function agreeFlowFrame(host: FlowSession): void {
  for (let guard = 0; guard < 200; guard += 1) {
    const state = host.state;
    if (state.frame?.status !== 'open') return;
    const next = state.roster.find(
      (member) =>
        isEligible(member, state.banned) &&
        state.frame?.answers.find((answer) => answer.peer === member.peer)?.option !== 'agree',
    );
    if (next === undefined) return;
    host.command(
      next.peer === state.stateHost
        ? { type: 'answerFrame', option: 'agree' }
        : { type: 'answerFrame', option: 'agree', relayFor: next.peer },
    );
    if (host.view().refusal !== '') throw new Error(`answerFrame: ${host.view().refusal}`);
  }
}
