/**
 * Capabilities and roles (ROADMAP §3 "Roles", Phase 2 "Permission model").
 *
 * - `host:*` capabilities are ordinary capabilities held by the host and delegable to any
 *   admitted peer, agents included.
 * - `facilitate` covers advancing steps, driving the timer and choosing the structure.
 * - A participant holds no capability beyond being in the room.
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
  'host:admit',
  'host:grant',
  'host:kick',
  'host:settings',
  'facilitate',
] as const;

export type CapabilityName = (typeof CAPABILITIES)[number];

/** The capabilities a session's host holds at admission, and may delegate. */
export const HOST_CAPABILITIES: readonly CapabilityName[] = [...CAPABILITIES];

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
): Array<'host' | 'facilitator' | 'agent' | 'participant'> {
  const roles: Array<'host' | 'facilitator' | 'agent' | 'participant'> = [];
  if (holds(member, 'host:settings')) roles.push('host');
  if (holds(member, 'facilitate')) roles.push('facilitator');
  if (member.agent) roles.push('agent');
  if (roles.length === 0) roles.push('participant');
  return roles;
}
