import type { SessionHost } from '@libcon/engine';
import type { FlowSession } from '@libcon/agent-peer';

/**
 * Every eligible human agrees to the open frame, so entry 0 starts. A held state-host
 * FlowSession relays each person's own answer; a SessionHost answers as each person directly.
 */
export function agreeFrame(host: FlowSession | SessionHost): void {
  for (let guard = 0; guard < 200; guard += 1) {
    const state = host.state;
    if (state.frame?.status !== 'open') return;
    const next = state.roster.find(
      (member) =>
        (state.assembly === 'agents' ? member.agent : !member.agent) &&
        !(member.kind === 'guest' && member.guest !== undefined) &&
        !state.banned.includes(member.peer) &&
        member.capabilities.includes('contribute') &&
        state.frame?.answers.find((answer) => answer.peer === member.peer)?.option !== 'agree',
    );
    if (next === undefined) return;
    if ('command' in host) {
      host.command(
        next.peer === host.state.stateHost
          ? { type: 'answerFrame', option: 'agree' }
          : { type: 'answerFrame', option: 'agree', relayFor: next.peer },
      );
    } else {
      host.run(next.peer, { type: 'answerFrame', option: 'agree' });
    }
  }
}
