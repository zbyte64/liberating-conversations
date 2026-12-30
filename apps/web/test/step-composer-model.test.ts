import { describe, expect, it } from 'vitest';
import type { ArtifactView } from '@libcon/agent-peer';

import {
  EMPTY_PROPOSAL_EXTRAS,
  composerWriterState,
  type ProposalExtras,
} from '#lib/room/composer';
import {
  activeArtifactOf,
  answerSavedOf,
  attachTargetOf,
  attachTargetsOfArtifact,
  attachedToOf,
  buildCardOf,
  canWriteOf,
  declaredArtifacts,
  declaredOf,
  draftForSlot,
  draftKeyOf,
  editableOf,
  extraFor,
  fullNoteText,
  fullTextOf,
  hiddenLabelsOf,
  patchExtra,
  prefillComposerDrafts,
  prefixOf,
  proposalMetadataChanged,
  resetExtra,
  roundBuildOf,
  ruleOf,
  slotIdOf,
  tailOf,
  type ComposerStepContext,
} from '#lib/room/step-composer-model';

const artifact = (overrides: Partial<ArtifactView> = {}): ArtifactView => ({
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
  stepId: 'step',
  ...overrides,
});

const card = (overrides: Partial<ArtifactView> = {}): ArtifactView =>
  artifact({
    noteId: 'n1',
    text: 'a card',
    owner: 'ada',
    ...overrides,
  });

function context(overrides: Partial<ComposerStepContext> = {}): ComposerStepContext {
  return {
    artifacts: [],
    ownPeerId: 'ada',
    routing: undefined,
    myCard: undefined,
    ...overrides,
  };
}

function writerOf(input: {
  readonly readOnly?: boolean;
  readonly writer?: 'facilitator' | 'role';
  readonly roleHolders?: readonly string[];
  readonly canFacilitate?: boolean;
  readonly openSeat?: boolean;
}) {
  return (value: ArtifactView) =>
    composerWriterState({
      artifact: value,
      ownPeerId: 'ada',
      roleHolders: input.roleHolders ?? [],
      canFacilitate: input.canFacilitate ?? false,
      nameOf: (peer) => peer,
      openSeat: input.openSeat ?? false,
    });
}

describe('step composer declarations', () => {
  it('keeps writable artifacts once in declaration order, minus excluded ids', () => {
    const notes = artifact({ artifactId: 'notes' });
    const list = artifact({ artifactId: 'list', kind: 'list' });
    const votes = artifact({ artifactId: 'votes', kind: 'votes' });
    expect(
      declaredArtifacts([notes, list, notes, votes], undefined, ['list']).map(
        (value) => value.artifactId,
      ),
    ).toEqual(['notes']);
  });

  it('in a build round keeps only the build hanging on the routed card', () => {
    const routed = artifact({ artifactId: 'ideas' });
    const build = artifact({ artifactId: 'builds', attachTo: 'ideas' });
    const other = artifact({ artifactId: 'other', attachTo: 'questions' });
    const routing = {
      round: 1,
      rounds: 1,
      of: 'ideas',
      action: 'build' as const,
      deal: 'rotate' as const,
    };
    expect(
      declaredArtifacts([routed, build, other], routing, []).map((value) => value.artifactId),
    ).toEqual(['builds']);
  });

  it('hides read-only and facilitator-only artifacts, keeping role labels as hints', () => {
    const all = [
      artifact({ artifactId: 'mine' }),
      artifact({ artifactId: 'read', readOnly: true }),
      artifact({ artifactId: 'fac', writer: 'facilitator' }),
      artifact({ artifactId: 'role', writer: 'role' }),
    ];
    const writer = writerOf({ roleHolders: ['ada'] });
    expect(declaredOf(all, writer).map((value) => value.artifactId)).toEqual(['mine', 'role']);
    expect(hiddenLabelsOf(all, writerOf({ roleHolders: ['bo'] }))).toEqual([
      'Only the facilitator writes this.',
    ]);
    expect(hiddenLabelsOf(all, writerOf({ roleHolders: [] }))).not.toContain(
      'Read-only in this step.',
    );
  });

  it('picks the chosen artifact while writable, else the first enabled one', () => {
    const first = artifact({ artifactId: 'first', writer: 'role' });
    const second = artifact({ artifactId: 'second' });
    const writer = writerOf({ roleHolders: [] });
    expect(activeArtifactOf([first, second], 'second', writer)?.artifactId).toBe('second');
    expect(activeArtifactOf([first, second], 'first', writer)?.artifactId).toBe('first');
    expect(activeArtifactOf([first, second], null, writer)?.artifactId).toBe('second');
    expect(activeArtifactOf([], 'first', writer)).toBeUndefined();
  });
});

describe('step composer slots and text', () => {
  it('selects the chosen slot, else the first, and prefixes the full sentence once', () => {
    const slotted = artifact({
      prefix: 'We will ',
      slots: [
        { id: 'a', label: 'A', prefix: 'start ' },
        { id: 'b', label: 'B', prefix: 'begin ' },
      ],
    });
    expect(slotIdOf(slotted, {})).toBe('a');
    expect(slotIdOf(slotted, { notes: 'b' })).toBe('b');
    expect(slotIdOf(artifact(), { notes: 'b' })).toBeUndefined();

    expect(prefixOf(slotted, 'b')).toBe('We will begin ');
    expect(prefixOf(slotted, undefined)).toBe('We will ');
    expect(prefixOf(artifact(), undefined)).toBe('');

    const prefix = 'We will ';
    expect(tailOf('We will ship it', prefix)).toBe('ship it');
    expect(tailOf('other', prefix)).toBe('other');
    expect(fullNoteText(' ship it ', prefix)).toBe('We will ship it');
    expect(fullNoteText('We will ship it', prefix)).toBe('We will ship it');
    expect(fullNoteText('ship it', '')).toBe('ship it');
    expect(fullTextOf(slotted, 'We will begin now', 'b')).toBe('We will begin now');
    expect(fullTextOf(slotted, 'now', 'b')).toBe('We will begin now');

    expect(draftKeyOf(slotted, 'b')).toBe('notes\u0000b');
    expect(draftKeyOf(slotted, undefined)).toBe('notes\u0000');
  });
});

describe('step composer editable cards', () => {
  it('edits a born-here answer in place, never a carried card', () => {
    const declaration = artifact();
    const carried = card({ noteId: 'old', text: 'earlier', bornStepId: 'before' });
    const born = card({ noteId: 'here', text: 'made here', bornStepId: 'step' });
    const ctx = context({ artifacts: [declaration, carried, born] });
    expect(editableOf(ctx, declaration, undefined)?.noteId).toBe('here');
    expect(draftForSlot(ctx, declaration, undefined)).toBe('made here');

    const carriedOnly = context({ artifacts: [declaration, carried] });
    expect(editableOf(carriedOnly, declaration, undefined)).toBeUndefined();
    expect(draftForSlot(carriedOnly, declaration, undefined)).toBe('');
  });

  it('hangs a build round on the routed card handed to the writer', () => {
    const routing = {
      round: 1,
      rounds: 1,
      of: 'ideas',
      action: 'build' as const,
      deal: 'rotate' as const,
    };
    const build = artifact({ artifactId: 'builds', attachTo: 'ideas' });
    const carriedBuild = card({
      artifactId: 'builds',
      noteId: 'old',
      text: 'earlier build',
      attachedTo: 'card-1',
      bornStepId: 'before',
    });
    const thisRound = card({
      artifactId: 'builds',
      noteId: 'new',
      text: 'this round',
      attachedTo: 'card-1',
      bornStepId: 'step',
    });
    const ctx = context({
      artifacts: [build, carriedBuild, thisRound],
      routing,
      myCard: { noteId: 'card-1', text: 'handed over' },
    });
    expect(buildCardOf(ctx, build)).toEqual({ noteId: 'card-1', text: 'handed over' });
    expect(roundBuildOf(ctx.artifacts, build, 'ada', ctx.myCard ?? null)?.noteId).toBe('new');
    expect(editableOf(ctx, build, undefined)?.noteId).toBe('new');
    expect(ruleOf(ctx, build, undefined).multiple).toBe(false);

    const noCard = context({ artifacts: [build], routing, myCard: null });
    expect(buildCardOf(noCard, build)).toBeNull();
    expect(editableOf(noCard, build, undefined)).toBeUndefined();
  });

  it('resolves attach targets and whether the field can take a save', () => {
    const parent = card({ artifactId: 'ideas', noteId: 'p1', text: 'first' });
    const second = card({ artifactId: 'ideas', noteId: 'p2', text: 'second' });
    const child = artifact({ artifactId: 'angles', attachTo: 'ideas' });
    const ctx = context({ artifacts: [parent, second, child] });
    const targets = attachTargetsOfArtifact(ctx, child);
    expect(targets.map((value) => value.noteId)).toEqual(['p1', 'p2']);
    expect(attachTargetOf(targets, {}, 'angles')).toBe('p1');
    expect(attachTargetOf(targets, { angles: 'p2' }, 'angles')).toBe('p2');
    expect(attachedToOf(ctx, child, undefined, { angles: 'p2' })).toBe('p2');
    expect(canWriteOf(child, undefined, 'p2')).toBe(true);
    expect(canWriteOf(child, undefined, undefined)).toBe(false);
    expect(canWriteOf(child, null, 'p2')).toBe(false);

    const routing = {
      round: 1,
      rounds: 1,
      of: 'ideas',
      action: 'build' as const,
      deal: 'rotate' as const,
    };
    const build = artifact({ artifactId: 'builds', attachTo: 'ideas' });
    const buildCtx = context({
      artifacts: [parent, build],
      routing,
      myCard: { noteId: 'p1', text: 'first' },
    });
    expect(attachTargetsOfArtifact(buildCtx, build)).toEqual([]);
    expect(attachedToOf(buildCtx, build, buildCardOf(buildCtx, build), {})).toBe('p1');
  });
});

describe('step composer drafts and save state', () => {
  it('prefills born-here answers and commitments without overwriting drafts', () => {
    const note = artifact({ artifactId: 'notes', driverLine: true });
    const born = card({
      artifactId: 'notes',
      noteId: 'here',
      text: 'We will ship it',
      bornStepId: 'step',
      driver: 'deadline',
    });
    const promise = artifact({ artifactId: 'promise', kind: 'commitment' });
    const mine = card({
      artifactId: 'promise',
      kind: 'commitment',
      noteId: 'p1',
      text: 'book the room',
      dueDate: '2026-01-01',
    });
    const ctx = context({ artifacts: [note, born, promise, mine] });
    const result = prefillComposerDrafts({
      declared: [note, promise],
      context: ctx,
      drafts: {},
      dueDrafts: {},
      chosenSlots: {},
      extras: {},
    });
    expect(result.changed).toBe(true);
    expect(result.drafts['notes\u0000']).toBe('We will ship it');
    expect(result.dueDrafts['promise']).toBe('2026-01-01');
    expect(result.extras['notes']).toEqual({ ...EMPTY_PROPOSAL_EXTRAS, driver: 'deadline' });

    // An existing draft wins, and an empty step changes nothing.
    const kept = prefillComposerDrafts({
      declared: [note, promise],
      context: ctx,
      drafts: { 'notes\u0000': 'typed', 'promise\u0000': 'typed promise' },
      dueDrafts: { promise: '2026-02-02' },
      chosenSlots: {},
      extras: {},
    });
    expect(kept.changed).toBe(false);
    expect(kept.drafts['notes\u0000']).toBe('typed');
    expect(kept.dueDrafts['promise']).toBe('2026-02-02');

    const empty = prefillComposerDrafts({
      declared: [note],
      context: context({ artifacts: [note] }),
      drafts: {},
      dueDrafts: {},
      chosenSlots: {},
      extras: {},
    });
    expect(empty.changed).toBe(false);
  });

  it('reports a draft saved when it matches the edited card or cleared after a many-card save', () => {
    const note = artifact({ prefix: 'We will ' });
    const mine = card({ text: 'We will ship it' });
    expect(
      answerSavedOf({
        artifact: note,
        draft: 'ship it',
        slotId: undefined,
        mine,
        savedKey: null,
        key: 'notes\u0000',
      }),
    ).toBe(true);
    expect(
      answerSavedOf({
        artifact: note,
        draft: 'something else',
        slotId: undefined,
        mine,
        savedKey: null,
        key: 'notes\u0000',
      }),
    ).toBe(false);
    expect(
      answerSavedOf({
        artifact: note,
        draft: '',
        slotId: undefined,
        mine: undefined,
        savedKey: 'notes\u0000',
        key: 'notes\u0000',
      }),
    ).toBe(true);
  });

  it('holds one artifact extra map and detects proposal metadata edits', () => {
    const proposal = artifact({ driverLine: true, reviewable: true, rules: ['lazy-consent'] });
    let extras: Record<string, ProposalExtras | undefined> = {};
    expect(extraFor(extras, 'notes')).toEqual(EMPTY_PROPOSAL_EXTRAS);
    extras = patchExtra(extras, 'notes', { driver: 'deadline' });
    extras = patchExtra(extras, 'notes', { rule: true });
    expect(extraFor(extras, 'notes')).toEqual({
      driver: 'deadline',
      followUp: '',
      review: '',
      rule: true,
      roomRule: null,
      charter: null,
    });
    expect(proposalMetadataChanged(proposal, extraFor(extras, 'notes'), undefined)).toBe(true);
    const existing = card({ driver: 'deadline', rule: 'lazy-consent' });
    expect(proposalMetadataChanged(proposal, extraFor(extras, 'notes'), existing)).toBe(false);
    expect(resetExtra(extras, 'notes')['notes']).toEqual(EMPTY_PROPOSAL_EXTRAS);
  });
});
