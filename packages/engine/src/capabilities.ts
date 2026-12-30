/**
 * Capabilities and roles (ROADMAP §3 "Roles", Phase 2 "Permission model", Phase 6 "agents").
 *
 * - `host:*` capabilities are ordinary capabilities held by the host and delegable to any
 *   admitted peer, agents included.
 * - `facilitate` covers advancing steps, driving the timer and choosing the structure.
 * - `observe`, `contribute`, `organize` and `design` are the everyday scopes: reading the
 *   room, writing into its artifacts, reshaping what was written, and co-designing the string.
 *   A human holds all of them at admission; an agent is granted what its knock requests.
 *   `facilitate` is not one of them: running the session is a delegation the host makes, so
 *   a newly admitted participant cannot advance a step or move the timer by default.
 *
 * Roles are *derived* from capabilities, never stored separately, so a grant or a revoke
 * changes a role with no extra event to keep in sync:
 *
 * | role        | derived from                                            |
 * | ----------- | ------------------------------------------------------- |
 * | host        | holds `host:settings` (the session owner)               |
 * | facilitator | holds `facilitate`                                      |
 * | agent       | the `agent` flag on the member                          |
 * | participant | everybody else admitted                                 |
 *
 * `state-host` is not a capability: it is a runtime role (whoever runs the engine) and is
 * recorded in the state's `stateHost` field by the session host.
 */
import type { SessionMember } from './model.js';

/** Every capability a command can require. */
export const CAPABILITIES = [
  'observe',
  'contribute',
  'organize',
  'facilitate',
  'design',
  'relay',
  'host:admit',
  'host:grant',
  'host:kick',
  'host:settings',
] as const;

export type CapabilityName = (typeof CAPABILITIES)[number];

/**
 * The capabilities a session's host holds at admission, and may delegate from: the `host:*`
 * duties plus `facilitate` (running the session is the host's job when nobody else takes it).
 * The everyday scopes are not here — the host is admitted with this list *and* the member
 * defaults, so it can still write and propose like anybody else.
 */
export const HOST_CAPABILITIES: readonly CapabilityName[] = [
  'host:admit',
  'host:grant',
  'host:kick',
  'host:settings',
  'facilitate',
  'relay',
];

/** The scopes a human holds on admission — what the host hands somebody who asks for nothing. */
export const DEFAULT_MEMBER_CAPABILITIES: readonly CapabilityName[] = [
  'observe',
  'contribute',
  'organize',
  'design',
];

/**
 * A facilitator-only state host (ADR 0073 §3): the host duties plus `observe` and `design`,
 * never `contribute` or `organize`. It runs the process and never counts in a tally, a gate or
 * a group's harvest, because every participation rule requires `contribute`.
 */
export const FACILITATOR_HOST_CAPABILITIES: readonly CapabilityName[] = [
  ...HOST_CAPABILITIES,
  'observe',
  'design',
];

/** Every scope an agent may hold — the everyday set plus `facilitate`, when the host grants it. */
export const AGENT_CAPABILITIES: readonly CapabilityName[] = [
  'observe',
  'contribute',
  'organize',
  'facilitate',
  'design',
  'relay',
];

/** What a host grants an agent knock that requests no scope: read, and contribute. */
export const DEFAULT_AGENT_CAPABILITIES: readonly CapabilityName[] = ['observe', 'contribute'];

/**
 * What a person admitted to an agent assembly holds at admission (ADR 0073 §3): a watcher
 * sees the room and nothing else until the host grants more (`contribute` marks their notes
 * "watcher"; `facilitate` lets them run the process).
 */
export const WATCHER_CAPABILITIES: readonly CapabilityName[] = ['observe'];

/**
 * The capabilities a knock that requests none gets (ADR 0073 §2): in an assembly an agent is
 * a deciding member and gets the member defaults, while a person is a watcher; in a people
 * room an agent gets the agent defaults and a person the member defaults.
 */
export function defaultCapabilitiesFor(
  assembly: 'agents' | undefined,
  agent: boolean,
): readonly CapabilityName[] {
  if (assembly === 'agents') return agent ? DEFAULT_MEMBER_CAPABILITIES : WATCHER_CAPABILITIES;
  return agent ? DEFAULT_AGENT_CAPABILITIES : DEFAULT_MEMBER_CAPABILITIES;
}

/** True when `value` is one of {@link CAPABILITIES}. */
export function isCapability(value: string): value is CapabilityName {
  return (CAPABILITIES as readonly string[]).includes(value);
}

/** Case-insensitive membership test. */
export function holds(member: SessionMember, capability: CapabilityName): boolean {
  return member.capabilities.includes(capability);
}

/** The roles a member has, in the order the UI lists them. */
export function rolesOf(
  member: SessionMember,
): Array<'host' | 'facilitator' | 'agent' | 'participant' | 'guest'> {
  if (member.kind === 'guest' && member.guest !== undefined) return ['guest'];
  const roles: Array<'host' | 'facilitator' | 'agent' | 'participant' | 'guest'> = [];
  if (holds(member, 'host:settings')) roles.push('host');
  if (holds(member, 'facilitate')) roles.push('facilitator');
  // Label (ADR 0073 §2): the derived role keeps the agent flag; no participation rule follows it.
  if (member.agent) roles.push('agent');
  if (roles.length === 0) roles.push('participant');
  return roles;
}
