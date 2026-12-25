import type { FlowView, OwnerAwayView } from '@libcon/agent-peer';

/**
 * The person's role, said from what they may do and whether they are acting for an away
 * owner — never from which device happens to hold the session state (ADR 0033): a browser
 * that runs the engine is not therefore a host, and a host is still a host while somebody
 * else's device runs it.
 */
export function ownRoleTitle(options: {
  readonly ownPeerId: string;
  readonly view: Pick<FlowView, 'acting' | 'roomHost' | 'roster' | 'canHost'> | null;
}): string {
  const { view, ownPeerId } = options;
  if (view === null) return 'participant';
  if (view.acting !== null && view.acting === ownPeerId) {
    const owner = view.roster.find((member) => member.peer === view.roomHost)?.name;
    return `hosting while ${owner !== undefined && owner !== '' ? owner : 'the host'} is away`;
  }
  return view.canHost || view.roomHost === ownPeerId ? 'host' : 'participant';
}

/**
 * What the owner-away banner says while the room host is away: who left, who takes over and
 * in how long (ADR 0033). Names only; the view never carries a peer id.
 */
export function ownerAwayText(view: OwnerAwayView): string {
  const owner = view.ownerName === '' ? 'The room host' : view.ownerName;
  if (view.successorName === '') return `${owner} left. Waiting for someone to host.`;
  if (view.acting) return `${view.successorName} is hosting while ${owner} is away.`;
  const seconds = Math.ceil(view.graceRemainingMs / 1000);
  if (seconds === 0) return `${owner} left. ${view.successorName} is taking over.`;
  return `${owner} left. ${view.successorName} takes over in ${seconds} s.`;
}
