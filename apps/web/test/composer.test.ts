import { describe, expect, it } from 'vitest';
import { build } from '@libcon/engine';

import { FlowSession, type ArtifactView } from '@libcon/agent-peer';
import type { FlowTransport } from '@libcon/engine';

import {
  EMPTY_PROPOSAL_EXTRAS,
  commitmentSaveOf,
  commitmentUnchanged,
  composerCardsFor,
  composerSaveTarget,
  composerStepKey,
  composerWriterState,
  proposalAddOptions,
  proposalEditOptions,
  proposalExtrasOf,
  proposalHasExtras,
  refreshComposerDrafts,
  resetComposerDrafts,
} from '#lib/room/composer';
import { agreeFrame } from './frame.js';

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
    agreeFrame(host);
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

  it('builds proposal metadata options only where the artifact declares them', () => {
    const proposal = note({
      driverLine: true,
      reviewable: true,
      rules: ['lazy-consent'],
    });
    expect(proposalHasExtras(proposal)).toBe(true);
    expect(proposalHasExtras(note())).toBe(false);
    expect(proposalHasExtras({ ...proposal, kind: 'commitment' })).toBe(false);
    expect(proposalExtrasOf(undefined)).toEqual(EMPTY_PROPOSAL_EXTRAS);
    expect(
      proposalExtrasOf({
        driver: 'Keep meetings short',
        review: '2027-01-15',
        rule: 'lazy-consent',
      }),
    ).toEqual({
      driver: 'Keep meetings short',
      followUp: '',
      review: '2027-01-15',
      rule: true,
      roomRule: null,
      charter: null,
    });

    const extras = {
      driver: '  Keep meetings short ',
      followUp: '',
      review: '2027-01-15',
      rule: true,
      roomRule: null,
      charter: null,
    };
    expect(proposalAddOptions(proposal, extras)).toEqual({
      driver: 'Keep meetings short',
      review: '2027-01-15',
      rule: 'lazy-consent',
    });
    expect(proposalEditOptions(proposal, extras)).toEqual({
      driver: 'Keep meetings short',
      review: '2027-01-15',
      rule: 'lazy-consent',
    });
    expect(
      proposalAddOptions(note({ driverLine: true }), {
        driver: '',
        followUp: '',
        review: '2027-01-15',
        rule: true,
        roomRule: null,
      }),
    ).toEqual({});
    expect(
      proposalEditOptions(note({ driverLine: true }), {
        driver: '',
        followUp: '',
        review: '2027-01-15',
        rule: true,
        roomRule: null,
      }),
    ).toEqual({ driver: null });
    expect(proposalEditOptions(note(), extras)).toEqual({});
  });

  it('wires saveNote and editNote driver/review/rule through the flow session to the engine', () => {
    const host = hostSession();
    host.start('consent-round');
    agreeFrame(host);
    host.saveNote('proposals', 'We propose that we meet Fridays', undefined, undefined, {
      driver: 'We keep missing each other',
      review: '2027-01-15',
      rule: 'lazy-consent',
    });
    const submitted = host
      .view()
      .artifacts.find((value) => value.artifactId === 'proposals' && value.owner === 'host');
    expect(submitted).toMatchObject({
      driver: 'We keep missing each other',
      review: '2027-01-15',
      rule: 'lazy-consent',
      version: 1,
    });
    if (submitted?.noteId === undefined) throw new Error('proposal note id missing');
    host.command(
      build.editNote(
        'proposals',
        submitted.noteId,
        'We propose that we meet every Friday',
        undefined,
        {
          driver: 'We keep missing each other',
          review: '2027-02-01',
          rule: null,
        },
      ),
    );
    const edited = host
      .view()
      .artifacts.find(
        (value) => value.artifactId === 'proposals' && value.noteId === submitted.noteId,
      );
    expect(edited).toMatchObject({
      text: 'We propose that we meet every Friday',
      driver: 'We keep missing each other',
      review: '2027-02-01',
      version: 2,
    });
    expect(edited?.rule).toBeUndefined();
  });

  it('keeps a role-scoped composer visible but disabled for non-holders, with take-the-seat copy', () => {
    const roleArtifact = note({ writer: 'role' });
    const input = {
      artifact: roleArtifact,
      ownPeerId: 'ada',
      roleHolders: ['bo'],
      canFacilitate: true,
      nameOf: (peer: string) => ({ bo: 'Bo', cy: 'Cy' })[peer] ?? peer,
      openSeat: true,
    };
    expect(composerWriterState(input)).toEqual({
      disabled: true,
      hide: false,
      label: 'Only the person in the seat writes here — take the seat to write',
    });
    expect(composerWriterState({ ...input, ownPeerId: 'bo' })).toEqual({
      disabled: false,
      hide: false,
    });
    // A derived role names the holder instead of talking about a seat anyone can take.
    expect(composerWriterState({ ...input, openSeat: false })).toMatchObject({
      disabled: true,
      hide: false,
      label: 'Only Bo writes this.',
    });
    expect(composerWriterState({ ...input, ownPeerId: 'bo', openSeat: false })).toMatchObject({
      disabled: false,
    });
    expect(
      composerWriterState({
        ...input,
        artifact: note({ writer: 'facilitator' }),
        canFacilitate: false,
      }),
    ).toMatchObject({
      disabled: true,
      hide: true,
    });
    expect(composerWriterState({ ...input, artifact: note({ readOnly: true }) })).toMatchObject({
      disabled: true,
      hide: true,
    });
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
