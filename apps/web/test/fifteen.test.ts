import type { FlowView } from '@libcon/agent-peer';
import { describe, expect, it } from 'vitest';

import {
  CONTROL_FLAG,
  flagsEchoed,
  flagsOf,
  fifteenBoardCards,
  fifteenBoardLabel,
  fifteenCopy,
  fifteenHelpCards,
  fifteenHelpReplies,
  fifteenMode,
  fifteenNextStep,
  helpTargetOf,
  keptBackCards,
  HELP_ID,
  NEXT_ID,
  NOTES_ID,
  SHARED_STATUS,
  sharedCards,
  toggleFlag,
  unsharedOwnNoteIds,
} from '#lib/surfaces/fifteen';

type Rungs = FlowView['priorRungs'];
type Entry = Rungs[number]['entries'][number];
type EntryTags = FlowView['entryTags'];

type Artifacts = FlowView['artifacts'];

const artifact = (overrides: Partial<Artifacts[number]> = {}): Artifacts[number] => ({
  artifactId: NOTES_ID,
  kind: 'notes',
  scope: 'participant',
  label: 'My 15%',
  declarationLabel: 'My 15%',
  held: false,
  owner: 'ada',
  text: 'ask once, in the standup',
  entries: [],
  ownerName: 'Ada',
  stepId: 'solo',
  noteId: 'n1',
  ...overrides,
});

const tag = (overrides: Partial<EntryTags[number]> = {}): EntryTags[number] => ({
  stepId: 'solo',
  artifactId: 'solo-notes',
  owner: 'ada',
  ownerName: 'Ada',
  entry: 'n1',
  tags: [CONTROL_FLAG],
  ...overrides,
});

const card = (overrides: Partial<Entry> = {}): Entry => ({
  owner: 'ada',
  ownerName: 'Ada',
  text: 'ask the team lead once',
  noteId: 'n1',
  status: SHARED_STATUS,
  ...overrides,
});

const rung = (overrides: Partial<Rungs[number]> = {}): Rungs[number] => ({
  stepId: 'solo',
  artifactId: 'solo-notes',
  label: 'My 15%',
  entries: [card()],
  ...overrides,
});

describe('the 15% step fields', () => {
  it('reads the share and consultation modes from the declared artifacts', () => {
    expect(fifteenMode([])).toEqual({ sharing: false, consulting: false });
    expect(fifteenMode([artifact({ artifactId: NEXT_ID, kind: 'notes' })])).toEqual({
      sharing: true,
      consulting: false,
    });
    expect(fifteenMode([artifact({ artifactId: HELP_ID, kind: 'notes' })])).toEqual({
      sharing: false,
      consulting: true,
    });
  });

  it('shows my cards and, once the group is together, the cards it brought', () => {
    const artifacts = [
      artifact({ noteId: 'mine', owner: 'ada' }),
      artifact({ noteId: 'brought', owner: 'bo', status: SHARED_STATUS }),
      artifact({ noteId: 'kept', owner: 'bo' }),
      artifact({ artifactId: NEXT_ID, noteId: 'next', owner: 'bo' }),
    ];
    const base = { ownPeerId: 'ada', together: false, facilitating: false, sharing: false };
    expect(fifteenBoardCards(artifacts, base).map((card) => card.noteId)).toEqual(['mine']);
    expect(
      fifteenBoardCards(artifacts, { ...base, together: true }).map((card) => card.noteId),
    ).toEqual(['mine', 'brought']);
    expect(
      fifteenBoardCards(artifacts, { ...base, facilitating: true }).map((card) => card.noteId),
    ).toEqual(['mine', 'brought']);
    expect(fifteenBoardCards(artifacts, { ...base, sharing: true })).toEqual([]);
  });

  it('stacks help notes as replies under the board card they hang on, dropping strays', () => {
    const artifacts = [
      artifact({ noteId: 'mine' }),
      artifact({ artifactId: HELP_ID, noteId: 'h1', attachedTo: 'mine', text: 'first' }),
      artifact({ artifactId: HELP_ID, noteId: 'h2', attachedTo: 'other', text: 'second' }),
      artifact({ artifactId: HELP_ID, noteId: 'h3', attachedTo: 'mine', text: 'third' }),
    ];
    const help = fifteenHelpCards(artifacts);
    expect(help.map((card) => card.noteId)).toEqual(['h1', 'h2', 'h3']);
    const board = fifteenBoardCards(artifacts, {
      ownPeerId: 'ada',
      together: true,
      facilitating: false,
      sharing: false,
    });
    const replies = fifteenHelpReplies(help, board);
    expect(replies.map((card) => [card.noteId, card.replyTo])).toEqual([
      ['h1', 'mine'],
      ['h3', 'mine'],
    ]);
    expect(fifteenHelpReplies(help, [])).toEqual([]);
  });

  it('aims a reply on a help note at the brought card that help hangs on', () => {
    const artifacts = [
      artifact({ noteId: 'brought' }),
      artifact({ artifactId: HELP_ID, noteId: 'h1', attachedTo: 'brought' }),
    ];
    const [brought] = fifteenBoardCards(artifacts, {
      ownPeerId: 'ada',
      together: false,
      facilitating: false,
      sharing: false,
    });
    const [help] = fifteenHelpCards(artifacts);
    expect(helpTargetOf(brought!)).toBe('brought');
    expect(helpTargetOf(help!)).toBe('brought');
  });

  it('finds my next step and the other next steps in the room', () => {
    const artifacts = [
      artifact({ artifactId: NEXT_ID, noteId: 'n1', owner: 'ada', text: 'book the room' }),
      artifact({ artifactId: NEXT_ID, noteId: 'n2', owner: 'bo', text: 'email the lead' }),
      artifact({ artifactId: NEXT_ID, noteId: 'n3', owner: 'cy', text: '' }),
    ];
    const state = fifteenNextStep(artifacts, 'ada');
    expect(state.myNext?.noteId).toBe('n1');
    expect(state.nextText).toBe('book the room');
    expect(state.roomNext.map((value) => value.noteId)).toEqual(['n2']);
  });

  it('names the board from its artifact label, or the surface default', () => {
    expect(fifteenBoardLabel([artifact({ label: 'My 15% card' })])).toBe('My 15% card');
    expect(fifteenBoardLabel([])).toBe('My 15%');
  });

  it('toggles one mark on a card and retires a pending set once the room echoes it', () => {
    expect(toggleFlag([], CONTROL_FLAG)).toEqual([CONTROL_FLAG]);
    expect(toggleFlag([CONTROL_FLAG], CONTROL_FLAG)).toEqual([]);
    expect(toggleFlag([CONTROL_FLAG], SHARED_STATUS)).toEqual([CONTROL_FLAG, SHARED_STATUS]);
    expect(flagsEchoed([CONTROL_FLAG, SHARED_STATUS], [SHARED_STATUS, CONTROL_FLAG])).toBe(true);
    expect(flagsEchoed([CONTROL_FLAG], [CONTROL_FLAG, SHARED_STATUS])).toBe(false);
    expect(flagsEchoed([CONTROL_FLAG], [])).toBe(false);
  });

  it('marks my fresh consultation cards shared, leaving others and echoed cards alone', () => {
    const artifacts = [
      artifact({ noteId: 'fresh', owner: 'ada', stepId: 'consultation' }),
      artifact({ artifactId: HELP_ID, noteId: 'help', owner: 'ada', stepId: 'consultation' }),
      artifact({
        noteId: 'echoed',
        owner: 'ada',
        stepId: 'consultation',
        status: SHARED_STATUS,
      }),
      artifact({ noteId: 'seen', owner: 'ada', stepId: 'consultation' }),
      artifact({ noteId: 'older', owner: 'ada', stepId: 'solo' }),
      artifact({ noteId: 'theirs', owner: 'bo', stepId: 'consultation' }),
    ];
    const already = new Set(['seen']);
    expect(unsharedOwnNoteIds(artifacts, 'ada', 'consultation', already)).toEqual(['fresh']);
  });

  it('keeps the Enter hints off the column view and names the step’s task', () => {
    const solo = fifteenCopy({ consulting: false, together: false, column: false });
    expect(solo.nextPlaceholder).toBe('My next step, in one line. Enter to save');
    expect(solo.composerPlaceholder).toBe('Add a card… Enter to post');
    expect(solo.guide).toContain('Write what is in your reach.');
    expect(solo.boardEmptyText).toBe('Write the part you can act on yourself.');
    expect(solo.keptNote).toBe('Only you see these cards; they stayed back with you.');

    const column = fifteenCopy({ consulting: true, together: true, column: true });
    expect(column.nextPlaceholder).toBe('My next step, in one line');
    expect(column.composerPlaceholder).toBe('Add a card…');
    expect(column.guide).toContain('The cards you and your group brought.');
    expect(column.boardEmptyText).toBe('No cards brought to your group yet.');
    expect(column.keptNote).toContain('Bring one to your group');
  });
});

describe('flagsOf', () => {
  it('reads the flags on one card of one owner', () => {
    expect(flagsOf([tag()], 'solo-notes', 'ada', 'n1')).toEqual([CONTROL_FLAG]);
  });

  it('lets the last record for a card win, whichever step wrote it', () => {
    const tags = [
      tag({ stepId: 'solo', tags: [CONTROL_FLAG] }),
      tag({ stepId: 'consultation', tags: [] }),
    ];
    expect(flagsOf(tags, 'solo-notes', 'ada', 'n1')).toEqual([]);
  });

  it('ignores the same card id on another owner or artifact', () => {
    const tags = [tag({ owner: 'bo' }), tag({ artifactId: 'my-next-step' })];
    expect(flagsOf(tags, 'solo-notes', 'ada', 'n1')).toEqual([]);
  });

  it('keys by card id, not by the text of the card', () => {
    expect(flagsOf([tag({ entry: 'n1' })], 'solo-notes', 'ada', 'n2')).toEqual([]);
  });
});

describe('keptBackCards', () => {
  it('lists only my own cards not marked shared, ignoring the group and other artifacts', () => {
    const board: FlowView['myNotesBoard'] = [
      {
        artifactId: 'solo-notes',
        noteId: 'n1',
        owner: 'ada',
        ownerName: 'Ada',
        text: 'brought',
        stepId: 'solo',
        bornStepId: 'solo',
        held: false,
        status: SHARED_STATUS,
      },
      {
        artifactId: 'solo-notes',
        noteId: 'n2',
        owner: 'ada',
        ownerName: 'Ada',
        text: 'kept back',
        stepId: 'solo',
        bornStepId: 'solo',
        held: false,
      },
      {
        artifactId: 'solo-notes',
        noteId: 'n3',
        owner: 'bo',
        ownerName: 'Bo',
        text: 'someone else',
        stepId: 'solo',
        bornStepId: 'solo',
        held: false,
      },
      {
        artifactId: 'help',
        noteId: 'n4',
        owner: 'ada',
        ownerName: 'Ada',
        text: 'help offered',
        stepId: 'consultation',
        bornStepId: 'consultation',
        held: false,
      },
    ];
    expect(keptBackCards(board, 'solo-notes', 'ada').map((card) => card.noteId)).toEqual(['n2']);
  });

  it('lists a card kept from an earlier step but not one added on the running step', () => {
    const board: FlowView['myNotesBoard'] = [
      {
        artifactId: 'solo-notes',
        noteId: 'n2',
        owner: 'ada',
        ownerName: 'Ada',
        text: 'kept from solo',
        stepId: 'solo',
        bornStepId: 'solo',
        held: false,
      },
      {
        artifactId: 'solo-notes',
        noteId: 'n5',
        owner: 'ada',
        ownerName: 'Ada',
        text: 'added during consultation',
        stepId: 'consultation',
        bornStepId: 'consultation',
        held: false,
      },
    ];
    expect(
      keptBackCards(board, 'solo-notes', 'ada', 'consultation').map((card) => card.noteId),
    ).toEqual(['n2']);
  });
});

describe('sharedCards', () => {
  it('keeps only the cards their author brought to the group', () => {
    const rungs = [
      rung({
        entries: [
          card({ text: 'shared', noteId: 'n1' }),
          { owner: 'ada', ownerName: 'Ada', text: 'kept to myself', noteId: 'n2' },
        ],
      }),
    ];
    expect(sharedCards(rungs, 'solo-notes').map((shared) => shared.noteId)).toEqual(['n1']);
  });

  it('shows the newest text of a carried card and keeps the rung it was born on', () => {
    const rungs = [
      rung({ stepId: 'solo', entries: [card({ text: 'draft' })] }),
      rung({ stepId: 'consultation', entries: [card({ text: 'sharper' })] }),
    ];
    const [shared] = sharedCards(rungs, 'solo-notes');
    expect(shared).toMatchObject({ text: 'sharper', stepId: 'consultation', bornStepId: 'solo' });
  });

  it('reads only the artifact it is asked about', () => {
    expect(sharedCards([rung({ artifactId: 'my-next-step' })], 'solo-notes')).toEqual([]);
  });

  it('drops a card its author took back in a later rung', () => {
    const rungs = [
      rung({ stepId: 'solo' }),
      rung({
        stepId: 'consultation',
        entries: [{ owner: 'ada', ownerName: 'Ada', text: 'ask the team lead once', noteId: 'n1' }],
      }),
    ];
    expect(sharedCards(rungs, 'solo-notes')).toEqual([]);
  });
});
