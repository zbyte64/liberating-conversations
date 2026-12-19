import { describe, expect, it } from 'vitest';

import { FlowSession, type ArtifactView } from '@libcon/agent-peer';
import type { FlowTransport } from '@libcon/engine';

import {
  commitmentSaveOf,
  commitmentUnchanged,
  composerCardsFor,
  composerSaveTarget,
  composerStepKey,
  refreshComposerDrafts,
  resetComposerDrafts,
} from '#lib/room/composer';

function hostSession(): FlowSession {
  return new FlowSession({
    role: 'state-host',
    ownPeerId: 'host',
    sessionId: 'room_composer_000001',
    transport: {
      send: () => undefined,
      broadcast: () => undefined,
    } satisfies FlowTransport,
    now: () => 1_000,
  });
}

const note = (overrides: Partial<ArtifactView> = {}): ArtifactView => ({
  artifactId: 'notes',
  kind: 'notes',
  scope: 'participant',
  label: 'My answer',
  declarationLabel: 'My answer',
  held: false,
  owner: 'ada',
  text: '',
  entries: [],
  ownerName: 'Ada',
  stepId: 'rounds',
  ...overrides,
});

describe('composer card rules', () => {
  it('keeps both cards when a many-card step posts a second one', () => {
    const host = hostSession();
    host.start('value-chain-map');
    const own = 'host';
    const artifact = host.view().artifacts.find((value) => value.artifactId === 'components');
    if (artifact === undefined) throw new Error('the components step declares components');
    expect(artifact.multiple).toBe(true);

    for (const text of ['Checkout API', 'Payment provider']) {
      const view = host.view();
      const current = view.artifacts.find((value) => value.artifactId === 'components');
      if (current === undefined) throw new Error('components are declared');
      const rule = composerCardsFor(view.artifacts, current, own, undefined);
      expect(rule.multiple).toBe(true);
      // Many-card composers always add; the previous card is never the save target.
      expect(composerSaveTarget(rule, rule.editable)).toEqual({ kind: 'add' });
      host.saveNote('components', text);
    }

    const texts = host
      .view()
      .artifacts.filter((value) => value.artifactId === 'components' && value.owner === own)
      .map((value) => value.text);
    expect(texts).toEqual(['Checkout API', 'Payment provider']);
  });

  it('starts a one-answer step empty when its only card was carried in, then adds', () => {
    const artifact = note();
    const carried = note({
      noteId: 'n1',
      text: 'last partner note',
      bornStepId: 'solo',
      stepId: 'rounds',
    });
    const rule = composerCardsFor([artifact, carried], artifact, 'ada', undefined);
    expect(rule.multiple).toBe(false);
    expect(rule.editable).toBeUndefined();
    expect(composerSaveTarget(rule, rule.editable)).toEqual({ kind: 'add' });
  });

  it('edits a one-answer card only when exactly one was born in this step', () => {
    const artifact = note();
    const carried = note({ noteId: 'n1', text: 'carried', bornStepId: 'solo' });
    const born = note({ noteId: 'n2', text: 'made here', bornStepId: 'rounds' });
    const one = composerCardsFor([artifact, carried, born], artifact, 'ada', undefined);
    expect(one.editable?.noteId).toBe('n2');
    expect(composerSaveTarget(one, one.editable)).toEqual({ kind: 'edit', noteId: 'n2' });

    const bornToo = note({ noteId: 'n3', text: 'also here', bornStepId: 'rounds' });
    const two = composerCardsFor([artifact, carried, born, bornToo], artifact, 'ada', undefined);
    expect(two.editable).toBeUndefined();
    expect(composerSaveTarget(two, two.editable)).toEqual({ kind: 'add' });
  });

  it('keeps the promise text on a date-only commitment save', () => {
    const existing = note({
      artifactId: 'my-next-step',
      kind: 'commitment',
      label: 'My next step',
      text: 'book the room',
      dueDate: '2026-01-01',
    });
    const dateOnly = commitmentSaveOf('', '2026-02-02', existing);
    expect(dateOnly).toEqual({ text: 'book the room', due: '2026-02-02' });
    expect(commitmentUnchanged(existing, dateOnly as NonNullable<typeof dateOnly>)).toBe(false);
    expect(commitmentSaveOf('book the room', '2026-01-01', existing)).toEqual({
      text: 'book the room',
      due: '2026-01-01',
    });
    expect(commitmentUnchanged(existing, { text: 'book the room', due: '2026-01-01' })).toBe(true);
    expect(commitmentSaveOf('', '', undefined)).toBeNull();
  });

  it('resets drafts when the structure, step or round changes', () => {
    const first = composerStepKey({ structureIndex: 0, stepId: 'r1', round: 1 });
    const second = composerStepKey({ structureIndex: 0, stepId: 'r2', round: 1 });
    const third = composerStepKey({ structureIndex: 0, stepId: 'r2', round: 2 });
    expect(new Set([first, second, third]).size).toBe(3);

    const stale = {
      ...resetComposerDrafts(first),
      drafts: { 'builds\u0000': 'last round build' },
      dueDrafts: { tasks: '2026-01-01' },
      chosenSlots: { pieces: 'who' },
    };
    expect(refreshComposerDrafts(stale, first)).toBe(stale);
    const next = refreshComposerDrafts(stale, second);
    expect(next).toEqual(resetComposerDrafts(second));
    expect(next.drafts).toEqual({});
    expect(next.dueDrafts).toEqual({});
    expect(next.chosenSlots).toEqual({});
  });
});
