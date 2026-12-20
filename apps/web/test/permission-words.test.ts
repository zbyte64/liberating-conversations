import { describe, expect, it } from 'vitest';

import { AGENT_CAPABILITIES } from '@libcon/engine';

import { agentKnockScopes, defaultAgentScopes, permissionWords } from '#lib/room/permission-words';

describe('permission words', () => {
  it('names scopes in plain words, joined for a sentence', () => {
    expect(permissionWords(['observe', 'contribute', 'design'])).toBe(
      'read, write answers, co-design the string',
    );
  });

  it('names relay in plain words, saying the writing is verbatim', () => {
    expect(permissionWords(['relay'])).toBe('write for others (verbatim)');
  });

  it('offers only the scopes an agent asked for, in canonical order', () => {
    expect(agentKnockScopes(['design', 'observe'])).toEqual(['observe', 'design']);
  });

  it('offers every agent scope when the knock asks for none (or an unknown one)', () => {
    expect(agentKnockScopes([])).toEqual(AGENT_CAPABILITIES);
    expect(agentKnockScopes(['host:kick'])).toEqual(AGENT_CAPABILITIES);
  });

  it('defaults an agent knock to read, write answers and pre-start design only', () => {
    expect(defaultAgentScopes(AGENT_CAPABILITIES, false)).toEqual([
      'observe',
      'contribute',
      'design',
    ]);
    expect(defaultAgentScopes(AGENT_CAPABILITIES, true)).toEqual(['observe', 'contribute']);
  });

  it('never defaults to reshape or run the session, even when offered', () => {
    for (const started of [false, true]) {
      const defaults = defaultAgentScopes(AGENT_CAPABILITIES, started);
      expect(defaults).not.toContain('organize');
      expect(defaults).not.toContain('facilitate');
    }
  });

  it('keeps the default inside the offered scopes', () => {
    expect(defaultAgentScopes(['design', 'facilitate'], false)).toEqual(['design']);
    expect(defaultAgentScopes(['design', 'facilitate'], true)).toEqual([]);
  });
});
