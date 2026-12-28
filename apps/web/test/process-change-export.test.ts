import { describe, expect, it } from 'vitest';

import { planForStructure } from '@libcon/agent-peer';
import {
  DEFAULT_MEMBER_CAPABILITIES,
  HOST_CAPABILITIES,
  SessionHost,
  fixedClock,
  type Command,
  type SequencedEvent,
} from '@libcon/engine';

import { exportSessionJson, exportSessionMarkdown } from '../src/lib/session-export/index.js';
import { agreeFrame } from './frame.js';

function must(host: SessionHost, from: string, command: Command): void {
  const result = host.run(from, command);
  if (!result.accepted) throw new Error(`${command.type}: ${result.reason} ${result.detail}`);
}

describe('process changes in session exports (ADR 0054)', () => {
  it('records proposed, answered, applied and withdrawn in the log and Markdown trail', () => {
    const events: SequencedEvent[] = [];
    const host = new SessionHost({
      sessionId: 'process-export',
      stateHost: 'host',
      clock: fixedClock(1_700_000_000_000),
      rateLimit: { burst: 1000, perSecond: 1000 },
      onNumbered: (event) => events.push(event),
    });
    host.addMember({
      peer: 'host',
      name: 'Host',
      capabilities: [...HOST_CAPABILITIES, ...DEFAULT_MEMBER_CAPABILITIES],
      agent: false,
      joinedAt: 0,
    });
    host.knock({ peer: 'ada', name: 'Ada' });
    must(host, 'host', { type: 'admit', peer: 'ada' });
    must(host, 'host', { type: 'start', string: planForStructure('1-2-4-all') });
    agreeFrame(host);

    must(host, 'ada', { type: 'proposeProcessChange', kind: 'extend', minutes: 5 });
    const appliedId = host.state.processChanges?.[0]?.id ?? '';
    must(host, 'ada', { type: 'proposeProcessChange', kind: 'other', text: 'break after this' });
    const withdrawnId = host.state.processChanges?.[1]?.id ?? '';
    must(host, 'ada', { type: 'answerProcessChange', changeId: appliedId, option: 'agree' });
    must(host, 'host', { type: 'answerProcessChange', changeId: appliedId, option: 'agree' });
    must(host, 'ada', { type: 'withdrawProcessChange', changeId: withdrawnId });

    const markdown = exportSessionMarkdown({
      roomId: 'room_process_export',
      state: host.state,
      exportedAt: 1_700_000_100_000,
    });
    expect(markdown).toContain('## Process changes');
    expect(markdown).toContain('Proposed by Ada: Extend this step by 5 minutes');
    expect(markdown).toContain("Applied by the room's agreement (Host, Ada)");
    expect(markdown).toContain('Proposed by Ada: break after this');
    expect(markdown).toContain('Withdrawn by the proposer');

    const json = JSON.parse(
      exportSessionJson({
        roomId: 'room_process_export',
        state: host.state,
        events,
        exportedAt: 1_700_000_100_000,
      }),
    ) as {
      events: Array<{ event: { type: string } }>;
      snapshot: { state: { processChanges?: Array<{ id: string; status: string }> } };
    };
    const types = json.events.map((entry) => entry.event.type);
    expect(types).toEqual(
      expect.arrayContaining([
        'processProposed',
        'processAnswered',
        'processApplied',
        'processWithdrawn',
      ]),
    );
    expect(json.snapshot.state.processChanges?.map((change) => change.status)).toEqual([
      'applied',
      'withdrawn',
    ]);
  });
});
