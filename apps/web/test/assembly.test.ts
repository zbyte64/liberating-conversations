/**
 * An agent assembly in the browser's URL, exports and labels (ADR 0073 §1, §6): invite links
 * carry `a=agents`, the Markdown export opens with the label, and the session JSON and ledger
 * carry the room kind.
 */
import { describe, expect, it } from 'vitest';

import {
  DEFAULT_MEMBER_CAPABILITIES,
  fixedClock,
  HOST_CAPABILITIES,
  ledgerOf,
  SessionHost,
  type Command,
  type LsStringPlan,
} from '@libcon/engine';
import { structureDefinitionSchema, summarizeStructure } from '@libcon/structures';

import { exportSessionJson, exportSessionMarkdown, importSessionJson } from '#lib/session-export';
import { buildInviteUrl, readAssemblyFromHash, stripInviteSecretsFromHash } from '#lib/urls';

const HOST_SCOPES = [...HOST_CAPABILITIES, ...DEFAULT_MEMBER_CAPABILITIES];

function plan(): ReturnType<typeof summarizeStructure> {
  return summarizeStructure(
    structureDefinitionSchema.parse({
      id: 'assembly-web-fixture',
      title: 'Assembly fixture',
      summary: 'A structure an assembly can run.',
      invitation: 'What should the assembly decide?',
      attribution: { authors: 'Tests', url: 'https://example.test/assembly' },
      steps: [
        {
          id: 'notes',
          title: 'Notes',
          prompt: 'Say what matters.',
          grouping: { kind: 'all' },
          durationMs: 60_000,
          rounds: 1,
          artifacts: [
            {
              id: 'notes',
              kind: { kind: 'notes' },
              label: 'Notes',
              scope: 'participant',
              carry: 'none',
            },
          ],
          visibility: 'all',
        },
      ],
    }),
  );
}

function must(host: SessionHost, from: string, command: Command) {
  const result = host.run(from, command);
  if (!result.accepted) throw new Error(`${command.type}: ${result.reason} — ${result.detail}`);
  return result;
}

function assemblyHost(): SessionHost {
  const clock = fixedClock(10_000);
  const host = new SessionHost({
    sessionId: 'assembly-web',
    stateHost: 'host',
    clock,
    assembly: 'agents',
    rateLimit: { burst: 5000, perSecond: 5000 },
  });
  host.addMember({
    peer: 'host',
    name: 'Host',
    capabilities: [...HOST_SCOPES],
    agent: false,
    joinedAt: 0,
  });
  for (const [peer, model] of [
    ['a1', 'opus'],
    ['a2', 'sonnet'],
  ] as const) {
    host.knock({ peer, name: peer, agent: true, model });
    must(host, 'host', { type: 'admit', peer });
  }
  const structure = plan();
  const string: LsStringPlan = {
    id: 'assembly-web-string',
    title: 'Assembly fixture',
    summary: structure.summary,
    invitation: structure.invitation,
    steps: [{ structureId: structure.id, run: 'full', carryOver: [] }],
    structures: [structure],
  };
  must(host, 'host', { type: 'start', string });
  for (const peer of ['a1', 'a2']) must(host, peer, { type: 'answerFrame', option: 'agree' });
  return host;
}

describe('assembly invite links (ADR 0073 §1)', () => {
  it('carries a=agents in the fragment and keeps it when the secrets are stripped', () => {
    const key = 'k'.repeat(43);
    const link = buildInviteUrl('https://example.test', 'r1', key, 'agents');
    expect(link).toBe(`https://example.test/r/r1#k=${key}&a=agents`);
    expect(readAssemblyFromHash(new URL(link).hash)).toBe('agents');
    expect(stripInviteSecretsFromHash(new URL(link).hash)).toBe('#a=agents');
    expect(readAssemblyFromHash(buildInviteUrl('https://example.test', 'r1', key))).toBeNull();
  });
});

describe('assembly exports (ADR 0073 §6)', () => {
  it('opens the Markdown with the label and carries the kind in the JSON and ledger', () => {
    const host = assemblyHost();
    const markdown = exportSessionMarkdown({
      roomId: 'assembly-web',
      state: host.state,
      exportedAt: 10_000,
      viewer: 'host',
    });
    expect(markdown.startsWith('This is an agent assembly. Agents decide. People watch.')).toBe(
      true,
    );
    expect(markdown).toContain('- Kind: agent assembly');
    expect(markdown).toContain('Agreed by 2 agents');

    const json = exportSessionJson({
      roomId: 'assembly-web',
      state: host.state,
      events: [],
      exportedAt: 10_000,
      viewer: 'host',
    });
    const parsed = JSON.parse(json) as {
      assembly?: string;
      snapshot: { state: { assembly?: string } };
    };
    expect(parsed.assembly).toBe('agents');
    expect(parsed.snapshot.state.assembly).toBe('agents');
    const imported = importSessionJson(json);
    expect(imported.ok && imported.state.assembly).toBe('agents');
    expect(ledgerOf(host.state).assembly).toBe('agents');
  });
});
