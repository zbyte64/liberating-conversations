import { describe, expect, it } from 'vitest';

import { agentPrompt } from '../src/lib/agent-prompt';

describe('agentPrompt', () => {
  it('builds the exact instructions with the origin, invite and name filled in', () => {
    expect(
      agentPrompt({
        origin: 'https://meet.example.test',
        invite: 'https://meet.example.test/r/room#k=secret',
        name: 'Claude',
      }),
    ).toBe(
      [
        'Join my Liberating Conversations room as an AI agent named "Claude".',
        'Read the instructions first: https://meet.example.test/agent.md',
        'Invite link (private: it holds the room key): https://meet.example.test/r/room#k=secret',
        'Once you are in, call wait_for_instruction, do what the facilitator asks, and answer with reply_to_facilitator. Keep waiting for the next instruction until the session ends.',
      ].join('\n'),
    );
  });

  it('trims the name and falls back to Agent when it is blank', () => {
    const options = { origin: 'http://localhost:4173', invite: 'http://localhost:4173/r/r1#k=x' };
    expect(agentPrompt({ ...options, name: '  Claude  ' })).toContain('named "Claude".');
    expect(agentPrompt({ ...options, name: '   ' })).toContain('named "Agent".');
  });

  it('does not double the slash before agent.md when the origin ends in one', () => {
    expect(
      agentPrompt({
        origin: 'https://meet.example.test/',
        invite: 'https://meet.example.test/r/room#k=secret',
        name: 'Agent',
      }),
    ).toContain('Read the instructions first: https://meet.example.test/agent.md\n');
  });
});
