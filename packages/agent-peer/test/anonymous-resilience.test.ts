/**
 * Anonymous surveys through the resilience layer: the standby (deputy) keeps the raw state and
 * a new standby gets a full snapshot; after promotion the new host keeps redacting the room.
 */
import { describe, expect, it } from 'vitest';
import { build } from '@libcon/engine';

import { RESILIENCE_TIMING, type SessionState } from '@libcon/engine';

import type { PresenceView } from '../src/failover.js';
import { FlowSession, planForStructure } from '../src/flow-session.js';
import { agreeFrame } from './frame.js';

class Bus {
  readonly queue: Array<{ from: string; to: string; body: Record<string, unknown> }> = [];
  readonly alive = new Set<string>();
  readonly sessions = new Map<string, FlowSession>();

  link(peer: string) {
    this.alive.add(peer);
    return {
      send: (to: string, body: Record<string, unknown>) => {
        this.queue.push({ from: peer, to, body });
      },
      broadcast: (body: Record<string, unknown>) => {
        for (const target of this.alive) {
          if (target === peer) continue;
          this.queue.push({ from: peer, to: target, body });
        }
      },
    };
  }

  flush(): void {
    const batch = this.queue.splice(0);
    for (const entry of batch) {
      if (!this.alive.has(entry.from) || !this.alive.has(entry.to)) continue;
      this.sessions.get(entry.to)?.receive(entry.from, entry.body);
    }
  }

  kill(peer: string): void {
    this.alive.delete(peer);
    this.sessions.delete(peer);
    for (let index = this.queue.length - 1; index >= 0; index -= 1) {
      if (this.queue[index]?.from === peer) this.queue.splice(index, 1);
    }
  }
}

function settle(bus: Bus, passes = 12): void {
  for (let index = 0; index < passes; index += 1) {
    if (bus.queue.length === 0) return;
    bus.flush();
  }
}

async function tick(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

async function settleAsync(bus: Bus): Promise<void> {
  for (let pass = 0; pass < 10; pass += 1) {
    settle(bus);
    await tick();
  }
}

function rawState(host: FlowSession): SessionState {
  return host.state;
}

function pulse(state: SessionState) {
  return state.outputs.filter((artifact) => artifact.artifactId === 'pulse');
}

describe('anonymous survey resilience (ADR 0042, amended)', () => {
  it('keeps raw state on the host and standby, and keeps redacting after promotion', async () => {
    const bus = new Bus();
    const clock = { now: 1_000 };
    const presence: PresenceView[] = [
      { peer: 'p2', kind: 'browser', stable: true },
      { peer: 'p3', kind: 'browser', stable: true },
    ];
    const present = new Set(['p1', 'p2', 'p3']);
    const make = (peer: string, role: 'state-host' | 'participant') => {
      const session = new FlowSession({
        role,
        ownPeerId: peer,
        sessionId: 'anon-resilience',
        transport: bus.link(peer),
        ownName: peer,
        hostPeerId: role === 'state-host' ? peer : 'p1',
        presence: () => presence,
        present: (candidate) => present.has(candidate),
        now: () => clock.now,
      });
      bus.sessions.set(peer, session);
      return session;
    };
    const host = make('p1', 'state-host');
    const p2 = make('p2', 'participant');
    const p3 = make('p3', 'participant');
    try {
      host.admitPeer('p1', 'p1', ['facilitate', 'host:settings', 'host:admit']);
      host.command(build.startString(planForStructure('team-pulse')));
      agreeFrame(host);
      host.admitPeer('p2', 'p2', ['contribute']);
      host.admitPeer('p3', 'p3', ['contribute']);
      await settleAsync(bus);
      expect(host.deputy).toBe('p2');

      p2.command(build.score({ artifactId: 'pulse', question: 'direction', value: 'green' }));
      await settleAsync(bus);
      p3.command(build.score({ artifactId: 'pulse', question: 'direction', value: 'amber' }));
      await settleAsync(bus);
      host.command(build.score({ artifactId: 'pulse', question: 'direction', value: 'red' }));
      await settleAsync(bus);

      expect(
        pulse(rawState(host))
          .map((value) => value.owner)
          .sort(),
      ).toEqual(['p1', 'p2', 'p3']);
      // The standby keeps the raw state to take over.
      expect(
        pulse(p2.state)
          .map((value) => value.owner)
          .sort(),
      ).toEqual(['p1', 'p2', 'p3']);
      // A plain member gets only their own answer and the others' aggregate.
      expect(
        pulse(p3.state)
          .map((value) => value.owner)
          .sort(),
      ).toEqual(['anonymous', 'p3']);

      // Change the standby: the new deputy receives the full raw snapshot.
      presence.splice(0, presence.length, { peer: 'p3', kind: 'browser', stable: true });
      host.electDeputy();
      await settleAsync(bus);
      expect(host.deputy).toBe('p3');
      expect(
        pulse(p3.state)
          .map((value) => value.owner)
          .sort(),
      ).toEqual(['p1', 'p2', 'p3']);

      // The host dies; p3 promotes and still redacts for p2.
      present.delete('p1');
      bus.kill('p1');
      clock.now += RESILIENCE_TIMING.hostSilenceMs + RESILIENCE_TIMING.presenceGraceMs + 1;
      p3.checkHostLoss();
      settle(bus);
      await settleAsync(bus);
      expect(p3.isHost).toBe(true);
      expect(
        pulse(rawState(p3))
          .map((value) => value.owner)
          .sort(),
      ).toEqual(['p1', 'p2', 'p3']);

      p2.command(build.score({ artifactId: 'pulse', question: 'q2', value: 'green' }));
      await settleAsync(bus);
      expect(
        pulse(p2.state)
          .map((value) => value.owner)
          .sort(),
      ).toEqual(['anonymous', 'p2']);
      const aggregate = pulse(p2.state).find((value) => value.owner === 'anonymous');
      expect(aggregate?.text).not.toMatch(/p1|p3/);
      expect(aggregate?.text).toContain('aggregate');
    } finally {
      for (const session of bus.sessions.values()) session.close();
      p2.close();
      p3.close();
      host.close();
    }
  });
});
