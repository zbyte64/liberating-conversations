import { AGENT_CAPABILITIES, type CapabilityName } from '@libcon/engine';

/** Each permission in plain words, as the room's people would say it. */
export const PERMISSION_WORDS: Readonly<Record<CapabilityName, string>> = {
  observe: 'read',
  contribute: 'write answers',
  organize: 'reshape',
  facilitate: 'run the session',
  design: 'co-design the string',
  relay: 'write for others (verbatim)',
  'host:admit': 'let people in',
  'host:grant': 'give permissions',
  'host:kick': 'remove people',
  'host:settings': 'change room settings',
};

/** A list of permissions in plain words, joined for a sentence. */
export function permissionWords(capabilities: readonly string[]): string {
  return capabilities
    .map((capability) => PERMISSION_WORDS[capability as CapabilityName])
    .join(', ');
}

/**
 * The scopes offered on an agent's knock: the scopes it asked for, when it asked for any,
 * else the scopes an agent can hold. Canonical order, so the checkboxes never jump.
 */
export function agentKnockScopes(requested: readonly string[]): readonly CapabilityName[] {
  const asked = AGENT_CAPABILITIES.filter((capability) => requested.includes(capability));
  return asked.length > 0 ? asked : AGENT_CAPABILITIES;
}

/**
 * What an agent knock is granted when the host only clicks Admit: read and write answers,
 * plus co-designing the string only while the session has not started. Never reshape or run
 * the session — those are always a deliberate check.
 */
export function defaultAgentScopes(
  offered: readonly string[],
  started: boolean,
): readonly CapabilityName[] {
  const defaults: readonly string[] = started
    ? ['observe', 'contribute']
    : ['observe', 'contribute', 'design'];
  return offered.filter((capability): capability is CapabilityName =>
    defaults.includes(capability),
  );
}
