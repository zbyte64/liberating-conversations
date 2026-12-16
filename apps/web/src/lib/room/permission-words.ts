import type { CapabilityName } from '@libcon/engine';

/** Each permission in plain words, as the room's people would say it. */
export const PERMISSION_WORDS: Readonly<Record<CapabilityName, string>> = {
  observe: 'read',
  contribute: 'write answers',
  organize: 'reshape',
  facilitate: 'run the session',
  design: 'co-design the string',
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
