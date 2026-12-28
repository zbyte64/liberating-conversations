/**
 * The facilitator console's release button follows session state (FlowContent C1): disabled at
 * zero held, labelled with the held count, and its "on the wall" status appears only once
 * released cards exist. A zero-held release changes nothing, so the next seal enables it again;
 * a release that revealed cards opens the step so later writes show at once.
 */
import { describe, expect, it } from 'vitest';
import { build } from '@libcon/engine';

import { FlowSession } from '@libcon/agent-peer';
import type { FlowTransport } from '@libcon/engine';

import { releaseState } from '#lib/room/release-state';
import { agreeFrame } from './frame.js';

function room(): { host: FlowSession; participant: FlowSession } {
  let host: FlowSession | null = null;
  let participant: FlowSession | null = null;
  const toParticipant: FlowTransport = {
    send: (_to, body) => participant?.receive('host', body),
    broadcast: (body) => participant?.receive('host', body),
  };
  const toHost: FlowTransport = {
    send: (_to, body) => host?.receive('p1', body),
    broadcast: (body) => host?.receive('p1', body),
  };
  host = new FlowSession({
    role: 'state-host',
    ownPeerId: 'host',
    sessionId: 'room_release_0005',
    transport: toParticipant,
    now: () => 1_000,
  });
  participant = new FlowSession({
    role: 'participant',
    ownPeerId: 'p1',
    sessionId: 'room_release_0005',
    transport: toHost,
    now: () => 1_000,
  });
  host.admitPeer('p1', 'Ada', ['facilitate', 'contribute']);
  return { host, participant };
}

function harvest(): { host: FlowSession; participant: FlowSession } {
  const sessions = room();
  sessions.host.start('1-2-4-all');
  agreeFrame(sessions.host);
  // Two people: pairs and foursomes seat the whole room, so Next reaches the harvest.
  sessions.host.command(build.advance());
  expect(sessions.host.view().stepId).toBe('all');
  return sessions;
}

describe('the console release state (FlowContent C1)', () => {
  it('is disabled at zero held, counts held cards, and shows status only when cards are on the wall', () => {
    const { host, participant } = harvest();
    const before = host.view();
    expect(before.heldArtifacts).toContain('ideas');
    expect(before.heldCounts['ideas']).toBe(0);
    expect(releaseState(before, 'ideas')).toMatchObject({
      count: 0,
      disabled: true,
      label: 'No ideas held yet',
      status: null,
    });

    participant.saveNote('ideas', 'first held idea');
    const one = host.view();
    expect(one.heldCounts['ideas']).toBe(1);
    expect(releaseState(one, 'ideas')).toMatchObject({
      count: 1,
      disabled: false,
      label: 'Release 1 idea',
      status: null,
    });

    participant.saveNote('ideas', 'second held idea');
    const two = host.view();
    expect(two.heldCounts['ideas']).toBe(2);
    expect(releaseState(two, 'ideas')).toMatchObject({
      count: 2,
      disabled: false,
      label: 'Release 2 ideas',
    });
  });

  it('shows the wall status after a release, and reveals a later write without re-sealing it', () => {
    const { host, participant } = harvest();
    participant.saveNote('ideas', 'first held idea');
    host.command(build.release('ideas'));
    const released = host.view();
    expect(released.heldCounts['ideas']).toBe(0);
    expect(releaseState(released, 'ideas')).toMatchObject({
      count: 0,
      disabled: true,
      status: 'Ideas are on the wall',
    });

    // A write after the release posts unheld: it joins the wall at once (no silent re-sealing).
    participant.saveNote('ideas', 'written after the release');
    const after = host.view();
    expect(after.heldCounts['ideas']).toBe(0);
    expect(releaseState(after, 'ideas').status).toBe('Ideas are on the wall');
    expect(
      after.artifacts
        .filter((artifact) => artifact.artifactId === 'ideas' && artifact.held !== true)
        .map((artifact) => artifact.text)
        .sort(),
    ).toEqual(['first held idea', 'written after the release']);
  });

  it('leaves author-only and running step-end artifacts out of heldArtifacts', () => {
    const troika = room();
    troika.host.start('troika-consulting');
    agreeFrame(troika.host);
    troika.host.command(build.advance());
    troika.host.command(build.advance());
    troika.host.command(build.advance());
    expect(troika.host.view().stepId).toBe('r1-consult');
    // Takeaways are `reveal: 'never'`; nothing else in the consult step waits for release.
    expect(troika.host.view().heldArtifacts).toEqual([]);
    expect(troika.host.view().heldCounts['takeaways']).toBe(0);

    const lean = room();
    lean.host.start('lean-coffee');
    agreeFrame(lean.host);
    lean.host.command(build.advance());
    lean.host.command(build.advance());
    const view = lean.host.view();
    expect(view.stepId).toBe('vote');
    expect(view.sealed.map((entry) => entry.artifactId)).toContain('topic-dots');
    expect(view.heldArtifacts).not.toContain('topic-dots');
    expect(view.heldCounts['topic-dots']).toBe(0);
  });

  it('re-enables after a zero-held release and a new seal', () => {
    const { host, participant } = harvest();
    // Releasing an empty artifact is a no-op: it does not lock the button or open the wall.
    host.command(build.release('ideas'));
    expect(releaseState(host.view(), 'ideas')).toMatchObject({
      count: 0,
      disabled: true,
      status: null,
    });
    participant.saveNote('ideas', 'sealed after the empty release');
    expect(releaseState(host.view(), 'ideas')).toMatchObject({
      count: 1,
      disabled: false,
      label: 'Release 1 idea',
    });
  });
});
