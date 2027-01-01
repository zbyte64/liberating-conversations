import { stepPlaceText, type FlowView } from '@libcon/agent-peer';
import { build as buildCommand } from '@libcon/engine';

import type { AgentPeer, AgentThreadEntry } from '#lib/room/AgentDesk.svelte';
import type { RoomActions } from '#lib/room-actions';
import type { TimerActions } from '#lib/room/timer-control';
import type { KnockEntry } from '#lib/room-session';
import type { RestoredSession } from '#lib/rejoin.js';
import type { RailItem } from '#lib/ui/Rail.svelte';

import type { StageRailItemData, StageSheet } from './stage-model.js';
import type { RoomRoles } from './types.js';

/**
 * Whether the room offers "Copy knock-only link" (ADR 0070 §5): it needs `host:admit`, the
 * same capability that admits somebody at the door.
 */
export function canCopyKnockLink(view: Pick<FlowView, 'capabilities'> | null): boolean {
  return view?.capabilities.includes('host:admit') === true;
}

/** True when this person's role is acting as session host (ADR 0033). */
export function hostIsAgentOf(roles: RoomRoles | null): boolean {
  return roles?.entries.find((entry) => entry.peer === roles?.hostPeer)?.agent ?? false;
}

/** Every agent reply in the open threads, as the rail's amber count's total. */
export function agentReplyTotal(
  agentThreads: Readonly<Record<string, readonly Pick<AgentThreadEntry, 'from'>[]>>,
): number {
  return Object.values(agentThreads).reduce(
    (total, entries) => total + entries.filter((entry) => entry.from === 'agent').length,
    0,
  );
}

export interface KnownAgentsUpdate {
  readonly next: Record<string, AgentPeer>;
  readonly changed: boolean;
}

/**
 * The admitted agents this browser has seen, kept after the room removes one so its thread
 * stays readable. One member per display name before comparing: a bridge that dropped stays
 * in the roster (nothing removes a departed member), so a new bridge under the same name is
 * a second member with that name. The later one is the newer socket, and it wins.
 */
export function nextKnownAgents(
  knownAgents: Readonly<Record<string, AgentPeer>>,
  roster: FlowView['roster'],
  ownPeerId: string,
): KnownAgentsUpdate {
  const agents = roster.filter((member) => member.agent && member.peer !== ownPeerId);
  const latest = agents.filter(
    (member, index) => !agents.slice(index + 1).some((later) => later.name === member.name),
  );
  let changed = false;
  const next = { ...knownAgents };
  const present = latest.map((member) => member.name);
  for (const member of latest) {
    const known = knownAgents[member.name];
    const unchanged =
      known !== undefined &&
      known.peer === member.peer &&
      known.removed !== true &&
      known.capabilities !== undefined &&
      known.capabilities.length === member.capabilities.length &&
      known.capabilities.every((scope, index) => scope === member.capabilities[index]);
    if (unchanged) continue;
    next[member.name] = {
      peer: member.peer,
      name: member.name,
      capabilities: [...member.capabilities],
    };
    changed = true;
  }
  for (const [agentName, known] of Object.entries(knownAgents)) {
    if (known.removed === true || present.includes(agentName)) continue;
    next[agentName] = { ...known, removed: true };
    changed = true;
  }
  return { next, changed };
}

/** Admitted agents other than this peer, one entry per display name (the latest socket wins). */
export function agentPeersOf(knownAgents: Readonly<Record<string, AgentPeer>>): AgentPeer[] {
  const list = Object.values(knownAgents);
  return [
    ...list.filter((agent) => agent.removed !== true),
    ...list.filter((agent) => agent.removed === true),
  ];
}

/** True while at least one admitted agent is still in the room. */
export function hasActiveAgent(knownAgents: Readonly<Record<string, AgentPeer>>): boolean {
  return Object.values(knownAgents).some((agent) => agent.removed !== true);
}

/** The engine lobby's mirrored knocks while this browser does not run the door. */
export function mirroredKnocksOf(
  sessionState:
    | {
        readonly lobby: readonly {
          readonly kind?: string;
          readonly peer: string;
          readonly name: string;
          readonly seat?: string;
        }[];
      }
    | null
    | undefined,
): KnockEntry[] {
  return (
    sessionState?.lobby
      .filter((knock) => knock.kind === 'mirror')
      .map((knock) => ({
        peerId: knock.peer,
        name: knock.name,
        kind: 'mirror',
        ...(knock.seat !== undefined ? { resume: knock.seat } : {}),
      })) ?? []
  );
}

/**
 * What the admitter sees beside a knock from a seat whose removal has ended (ADR 0065 §4):
 * the person knocks like anyone else, with the group's last review date beside them.
 */
export function knockRemovalNoteOf(
  removals:
    | readonly { readonly seat?: string; readonly name: string; readonly review: string }[]
    | undefined,
  knock: Pick<KnockEntry, 'resume'>,
  now: number,
): string | null {
  if (knock.resume === undefined) return null;
  const record = [...(removals ?? [])].reverse().find((entry) => entry.seat === knock.resume);
  if (record === undefined) return null;
  const today = new Date(Math.max(0, now)).toISOString().slice(0, 10);
  if (record.review > today) return null;
  return `Removed by the group until ${record.review}`;
}

/** Agent knocks at the door: a bridge knock, or a door knock the engine marks as an agent. */
export function agentKnocksOf(
  doorKnocks: readonly KnockEntry[],
  isAgent: (peerId: string) => boolean,
): KnockEntry[] {
  return doorKnocks.filter((knock) => knock.kind === 'bridge' || isAgent(knock.peerId));
}

/** What the room says about people at the door, or null when nobody waits. */
export function knockNoteFor(knocks: readonly KnockEntry[]): string | null {
  if (knocks.length === 0) return null;
  if (knocks.length === 1) return `${knocks[0]?.name ?? 'Someone'} is at the door`;
  return `${knocks.length} people are at the door`;
}

/** The knocks this browser has not heard yet. */
export function freshKnockEntries(
  heard: ReadonlySet<string> | undefined,
  current: readonly KnockEntry[],
): KnockEntry[] {
  return current.filter((knock) => !heard?.has(knock.peerId));
}

/** The peer ids of the knocks the host has now heard. */
export function heardKnocks(current: readonly KnockEntry[]): Set<string> {
  return new Set(current.map((knock) => knock.peerId));
}

/** The polite status line for the step on screen. */
export function stepStatusNote(
  view: Parameters<typeof stepPlaceText>[0] & Pick<FlowView, 'round' | 'rounds' | 'stepTitle'>,
): string {
  const round = view.rounds > 1 ? `, round ${view.round} of ${view.rounds}` : '';
  const place = stepPlaceText(view);
  return `${place[0]?.toUpperCase()}${place.slice(1)}: ${view.stepTitle}${round}`;
}

/** The step title a restored session offers back, when its saved state names one. */
export function restoredStepTitle(restored: RestoredSession | null): string {
  if (restored === null) return '';
  const state = restored.state;
  if (typeof state !== 'object' || state === null || !('stepTitle' in state)) return '';
  const title = state.stepTitle;
  return title === undefined || title === null ? '' : String(title);
}

export interface RailHandlers {
  readonly undo: () => void;
  readonly show: (sheet: StageSheet) => void;
  readonly toggle: (sheet: StageSheet) => void;
}

/** The rail items the stage model derived, with their glyphs and click handlers. */
export function railItemsFor(
  items: readonly StageRailItemData[],
  handlers: RailHandlers,
  iconFor: (id: string) => RailItem['icon'],
): RailItem[] {
  return items.map((item) => ({
    id: item.id,
    label: item.label,
    ...(item.compactLabel !== undefined ? { compactLabel: item.compactLabel } : {}),
    role: item.role,
    icon: iconFor(item.id),
    onclick: () => {
      if (item.action.kind === 'undo') {
        handlers.undo();
        return;
      }
      if (item.action.toggle) handlers.toggle(item.action.sheet);
      else handlers.show(item.action.sheet);
    },
    ...(item.active !== undefined ? { active: item.active } : {}),
    ...(item.disabled !== undefined ? { disabled: item.disabled } : {}),
    ...(item.hint !== undefined ? { hint: item.hint } : {}),
    ...(item.badge !== undefined ? { badge: item.badge } : {}),
    ...(item.controls !== undefined ? { controls: item.controls } : {}),
    ...(item.narrowHidden !== undefined ? { narrowHidden: item.narrowHidden } : {}),
    testid: item.testid,
  }));
}

/** The facilitator's timer controls, built from the room's actions. */
export function timerActionsOf(actions: Pick<RoomActions, 'dispatch'>): TimerActions {
  return {
    pause: () => actions.dispatch(buildCommand.pauseTimer()),
    resume: () => actions.dispatch(buildCommand.resumeTimer()),
    extend: (byMs) => actions.dispatch(buildCommand.extendTimer(byMs)),
    end: () => actions.dispatch(buildCommand.skipTimer()),
    start: () => actions.dispatch(buildCommand.startTimer()),
  };
}
