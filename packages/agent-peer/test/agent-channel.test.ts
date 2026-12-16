/**
 * The facilitator ↔ agent channel contract: body validation on the wire, who may instruct,
 * and who an agent replies to. These are the rules the bridge and the room page both trust.
 */
import { describe, expect, it } from 'vitest';

import { applyEvent, createSession, type SessionMember, type SessionState } from '@libcon/engine';

import {
  AGENT_TEXT_LIMIT,
  canInstruct,
  instructorsOf,
  parseAgentBody,
} from '../src/agent-channel.js';

/** A session state whose roster holds `members` in admission order. */
function stateWith(members: readonly SessionMember[]): SessionState {
  let state = createSession({ sessionId: 'agent_channel', stateHost: members[0]?.peer ?? 'host' });
  for (const member of members) {
    state = applyEvent(state, { type: 'memberJoined', member }, 0);
  }
  return state;
}

function member(peer: string, capabilities: readonly string[], agent = false): SessionMember {
  return { peer, name: peer, capabilities, agent, joinedAt: 0 };
}

describe('parseAgentBody', () => {
  it('accepts a valid instruction, with and without a draft', () => {
    const plain = parseAgentBody({
      type: 'agent-instruction',
      id: 'i1',
      text: 'Cluster the notes',
      name: 'Ada',
      at: 1_000,
    });
    expect(plain).toEqual({
      type: 'agent-instruction',
      id: 'i1',
      text: 'Cluster the notes',
      name: 'Ada',
      at: 1_000,
    });

    const withDraft = parseAgentBody({
      type: 'agent-instruction',
      id: 'i2',
      text: 'Improve this string',
      name: 'Ada',
      at: 2_000,
      draft: { id: 'draft', title: 'A draft', steps: [] },
    });
    expect(withDraft).toMatchObject({
      type: 'agent-instruction',
      id: 'i2',
      draft: { id: 'draft', title: 'A draft', steps: [] },
    });
  });

  it('accepts a valid reply and read receipt', () => {
    expect(
      parseAgentBody({
        type: 'agent-reply',
        id: 'r1',
        text: 'Done',
        at: 3_000,
        inReplyTo: 'i1',
      }),
    ).toEqual({
      type: 'agent-reply',
      id: 'r1',
      text: 'Done',
      at: 3_000,
      inReplyTo: 'i1',
    });
    expect(parseAgentBody({ type: 'agent-reply', id: 'r2', text: 'Done', at: 3_000 })).toEqual({
      type: 'agent-reply',
      id: 'r2',
      text: 'Done',
      at: 3_000,
    });
    expect(parseAgentBody({ type: 'agent-read', ids: ['i1', 'i2'] })).toEqual({
      type: 'agent-read',
      ids: ['i1', 'i2'],
    });
  });

  it('rejects malformed bodies rather than trusting them', () => {
    const instruction = {
      type: 'agent-instruction',
      id: 'i1',
      text: 'Do the thing',
      name: 'Ada',
      at: 1_000,
    };
    expect(parseAgentBody({})).toBeNull();
    expect(parseAgentBody({ ...instruction, type: 'unknown' })).toBeNull();
    expect(parseAgentBody({ ...instruction, id: '' })).toBeNull();
    expect(parseAgentBody({ ...instruction, id: 'x'.repeat(65) })).toBeNull();
    expect(parseAgentBody({ ...instruction, text: '   ' })).toBeNull();
    expect(parseAgentBody({ ...instruction, text: 'x'.repeat(AGENT_TEXT_LIMIT + 1) })).toBeNull();
    expect(parseAgentBody({ ...instruction, name: 42 })).toBeNull();
    expect(parseAgentBody({ ...instruction, at: -1 })).toBeNull();
    expect(parseAgentBody({ ...instruction, draft: null })).toBeNull();
    expect(parseAgentBody({ ...instruction, draft: [] })).toBeNull();
    expect(parseAgentBody({ type: 'agent-reply', id: 'r1', text: 'x', at: 1 })).toMatchObject({
      type: 'agent-reply',
    });
    expect(
      parseAgentBody({ type: 'agent-reply', id: 'r1', text: 'x', at: 1, inReplyTo: '' }),
    ).toBeNull();
    expect(parseAgentBody({ type: 'agent-read', ids: [] })).toBeNull();
    expect(
      parseAgentBody({ type: 'agent-read', ids: Array.from({ length: 101 }, (_, i) => `i${i}`) }),
    ).toBeNull();
    expect(parseAgentBody({ type: 'agent-read', ids: ['ok', ''] })).toBeNull();
  });
});

describe('who may instruct and who an agent answers', () => {
  const state = stateWith([
    member('host', ['host:admit', 'facilitate']),
    member('ada', ['observe', 'contribute', 'facilitate']),
    member('bo', ['observe', 'contribute']),
    member('claude', ['observe', 'contribute', 'facilitate'], true),
  ]);

  it('allows a person holding facilitate, not an agent or a plain participant', () => {
    expect(canInstruct(state, 'host')).toBe(true);
    expect(canInstruct(state, 'ada')).toBe(true);
    expect(canInstruct(state, 'bo')).toBe(false);
    expect(canInstruct(state, 'claude')).toBe(false);
    expect(canInstruct(state, 'absent')).toBe(false);
  });

  it('lists every other facilitator, never itself and never an agent', () => {
    expect(instructorsOf(state, 'claude')).toEqual(['host', 'ada']);
    expect(instructorsOf(state, 'ada')).toEqual(['host']);
    expect(instructorsOf(stateWith([member('host', ['facilitate'])]), 'claude')).toEqual(['host']);
  });

  it('returns nobody when only an agent holds facilitate', () => {
    const agentOnly = stateWith([member('claude', ['facilitate'], true)]);
    expect(instructorsOf(agentOnly, 'claude')).toEqual([]);
  });
});
