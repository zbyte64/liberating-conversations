import type { ArtifactView, ChoiceView, DotCount } from '@libcon/agent-peer';
import { describe, expect, it } from 'vitest';

import {
  artifactCount,
  artifactGroups,
  artifactLabelOf,
  choiceWriterLabel,
  clusterMemberKey,
  clusterMemberOwner,
  clusterMemberTiltKey,
  dotEntriesOf,
  dotsOn,
  groupLabelOf,
  inlineAnswerIds,
  myDotsOn,
  optionLabel,
  percent,
  pointsOnEntry,
  shownArtifact,
  voteTargetOf,
  votables,
  type ChoiceRoleLookup,
} from '#lib/artifact-panels/helpers';
import { NoteExpansion } from '#lib/artifact-panels/note-expansion';
import type { BudgetDot } from '#lib/surfaces/budget';

const artifact = (overrides: Partial<ArtifactView> = {}): ArtifactView => ({
  artifactId: 'notes-1',
  kind: 'notes',
  scope: 'participant',
  label: 'Notes',
  declarationLabel: 'Notes',
  held: false,
  owner: 'ada',
  text: 'hello',
  entries: [],
  ownerName: 'Ada',
  stepId: 'step-1',
  ...overrides,
});

const choice = (overrides: Partial<ChoiceView> = {}): ChoiceView => ({
  artifactId: 'choice-1',
  of: 'notes-1',
  options: [],
  consent: false,
  revealed: false,
  cards: [],
  ...overrides,
});

const dotCount = (overrides: Partial<DotCount> = {}): DotCount => ({
  forOwner: 'ada',
  forId: 'notes-1',
  dots: 1,
  points: 1,
  voters: ['ada'],
  ...overrides,
});

const myDot = (overrides: Partial<BudgetDot> = {}): BudgetDot => ({
  forOwner: 'ada',
  forId: 'notes-1',
  points: 1,
  ...overrides,
});

describe('artifact strip filtering', () => {
  it('hides dedicated panels, empty participant notes and choice targets', () => {
    const targets = new Set(['notes-choice']);
    expect(shownArtifact(artifact(), targets)).toBe(true);
    expect(shownArtifact(artifact({ kind: 'votes' }), targets)).toBe(false);
    expect(shownArtifact(artifact({ kind: 'choice' }), targets)).toBe(false);
    expect(shownArtifact(artifact({ kind: 'placement' }), targets)).toBe(false);
    expect(shownArtifact(artifact({ text: '' }), targets)).toBe(false);
    expect(shownArtifact(artifact({ scope: 'group', text: '' }), targets)).toBe(true);
    expect(shownArtifact(artifact({ artifactId: 'notes-choice' }), targets)).toBe(false);
    expect(shownArtifact(artifact({ kind: 'commitment', text: '' }), targets)).toBe(true);
  });

  it('counts list entries and non-empty single-line values only', () => {
    expect(artifactCount(artifact({ kind: 'list', entries: ['a', 'b'] }))).toBe(2);
    expect(artifactCount(artifact({ text: '  ' }))).toBe(0);
    expect(artifactCount(artifact({ text: 'x' }))).toBe(1);
    expect(artifactCount(artifact({ kind: 'commitment', text: 'x' }))).toBe(1);
    expect(artifactCount(artifact({ kind: 'votes' }))).toBe(0);
  });

  it('finds a declared label only on choice, placement or votes artifacts', () => {
    const artifacts = [
      artifact({ artifactId: 'panel', kind: 'notes', label: 'Notes' }),
      artifact({ artifactId: 'pick', kind: 'choice', label: 'Pick one' }),
      artifact({ artifactId: 'place', kind: 'placement', label: 'Place it' }),
      artifact({ artifactId: 'dots', kind: 'votes', label: 'Vote' }),
    ];
    expect(artifactLabelOf(artifacts, 'pick')).toBe('Pick one');
    expect(artifactLabelOf(artifacts, 'place')).toBe('Place it');
    expect(artifactLabelOf(artifacts, 'dots')).toBe('Vote');
    expect(artifactLabelOf(artifacts, 'panel')).toBe('panel');
    expect(artifactLabelOf(artifacts, 'missing')).toBe('missing');
  });
});

describe('one-answer notes written on the own sticky', () => {
  const me = { peer: 'ada', name: 'Ada' };

  it('writes inline only a plain one-answer participant note', () => {
    const inline = inlineAnswerIds(
      [
        artifact({ artifactId: 'plain' }),
        artifact({ artifactId: 'many', multiple: true }),
        artifact({ artifactId: 'slotted', slots: [{ id: 's', label: 'S' }] }),
        artifact({ artifactId: 'prefixed', prefix: 'We ' }),
        artifact({ artifactId: 'hung', attachTo: 'plain' }),
        artifact({ artifactId: 'role', writer: 'role' }),
        artifact({ artifactId: 'room', scope: 'group' }),
        artifact({ artifactId: 'picked' }),
        artifact({ artifactId: 'routed' }),
      ],
      { action: 'build', of: 'routed' } as never,
      [{ of: 'picked' }],
    );
    expect([...inline]).toEqual(['plain']);
  });

  it('gives me an empty sticky first when only others have answered', () => {
    const [group] = artifactGroups(
      [artifact({ owner: 'bo', ownerName: 'Bo', label: 'Answer', declarationLabel: 'My answer' })],
      new Set(),
      new Set(['notes-1']),
      me,
    );
    // Bo's sticky and mine share the head, so it drops the first person.
    expect(group?.label).toBe('Answer');
    expect(group?.own).toMatchObject({ owner: 'ada', ownerName: 'Ada', text: '' });
    expect(group?.own?.noteId).toBeUndefined();
    expect(group?.values.map((value) => value.artifact.owner)).toEqual(['bo']);
    expect(group?.count).toBe(1);
  });

  it('draws my answer born here once, as my own sticky', () => {
    const mine = artifact({ noteId: 'n1', text: 'mine' });
    const [group] = artifactGroups(
      [mine, artifact({ owner: 'bo', noteId: 'n2' })],
      new Set(),
      new Set(['notes-1']),
      me,
    );
    expect(group?.own).toBe(mine);
    expect(group?.values.map((value) => value.artifact.noteId)).toEqual(['n2']);
    expect(group?.count).toBe(2);
  });

  it('keeps the first person on a head over my sticky alone', () => {
    const [group] = artifactGroups(
      [artifact({ owner: 'ada', text: '', label: 'My answer', declarationLabel: 'My answer' })],
      new Set(),
      new Set(['notes-1']),
      me,
    );
    expect(group?.label).toBe('My answer');
    // Over somebody else's card, and for a person who only watches, it is never "my" answer: a
    // watcher reads one name for it from the step that writes it to the step that shares it.
    const headOf = (owner: string, writes: boolean) =>
      artifactGroups(
        [artifact({ owner, label: 'My next step', declarationLabel: 'My next step' })],
        new Set(),
        new Set(),
        { ...me, writes },
      )[0]?.label;
    expect(headOf('ada', true)).toBe('My next step');
    expect(headOf('bo', true)).toBe('Next step');
    expect(headOf('bo', false)).toBe('Next step');
    expect(groupLabelOf('Our plan')).toBe('Plan');
    expect(groupLabelOf('What the room said')).toBe('What the room said');
    expect(groupLabelOf('What partners told me')).toBe('What partners told each other');
    expect(groupLabelOf('What it means to me')).toBe('What it means to me');
  });

  it('keeps a carried answer read-only and starts a fresh sticky beside it', () => {
    const carried = artifact({ noteId: 'n0', text: 'earlier', bornStepId: 'step-0' });
    const [group] = artifactGroups([carried], new Set(), new Set(['notes-1']), me);
    expect(group?.own?.text).toBe('');
    expect(group?.values.map((value) => value.artifact)).toEqual([carried]);
  });
});

describe('vote targets and tallies', () => {
  it('names the note as part of the target only on a note card', () => {
    expect(voteTargetOf(artifact({ owner: 'bo', artifactId: 'ideas', noteId: 'n1' }))).toEqual({
      forOwner: 'bo',
      forId: 'ideas',
      forNote: 'n1',
    });
    expect(voteTargetOf(artifact({ owner: 'bo', artifactId: 'ideas' }))).toEqual({
      forOwner: 'bo',
      forId: 'ideas',
    });
  });

  it('counts my dots on one exact target, including the note', () => {
    const card = artifact({ noteId: 'n1' });
    const myDots = [
      myDot({ forNote: 'n1' }),
      myDot({ forNote: 'n1' }),
      myDot(),
      myDot({ forOwner: 'bo', forNote: 'n1' }),
    ];
    expect(myDotsOn(myDots, card)).toBe(2);
    expect(myDotsOn(myDots, artifact())).toBe(1);
  });

  it('shows only my dot entries while sealed and everybody once open', () => {
    const card = artifact({ noteId: 'n1' });
    const dots = [
      dotCount({ forNote: 'n1', dots: 2, points: 4 }),
      dotCount({ forNote: 'n1', dots: 3, points: 6 }),
      dotCount({ forOwner: 'bo', forNote: 'n1', dots: 7, points: 7 }),
      dotCount({ forNote: 'other', dots: 9, points: 9 }),
    ];
    const myDots = [myDot({ forNote: 'n1', points: 2 })];
    expect(dotsOn(dots, myDots, card, true)).toBe(1);
    expect(dotsOn(dots, myDots, card, false)).toBe(5);
    expect(pointsOnEntry(dots, myDots, card, true)).toBe(2);
    expect(pointsOnEntry(dots, myDots, card, false)).toBe(10);
  });

  it('lists only list, notes and commitment artifacts as votables', () => {
    const artifacts = [
      artifact({ artifactId: 'a', kind: 'list' }),
      artifact({ artifactId: 'b', kind: 'choice' }),
      artifact({ artifactId: 'c', kind: 'notes' }),
      artifact({ artifactId: 'd', kind: 'votes' }),
      artifact({ artifactId: 'e', kind: 'commitment' }),
      artifact({ artifactId: 'f', kind: 'placement' }),
    ];
    expect(votables(artifacts).map((item) => item.artifactId)).toEqual(['a', 'c', 'e']);
  });

  it('splits a list into non-empty entries and keeps a note as one line', () => {
    expect(dotEntriesOf(artifact({ kind: 'list', entries: [' one ', '', '  ', 'two'] }))).toEqual([
      ' one ',
      'two',
    ]);
    expect(dotEntriesOf(artifact({ text: '  keep me  ' }))).toEqual(['  keep me  ']);
    expect(dotEntriesOf(artifact({ text: '   ' }))).toEqual([]);
    expect(dotEntriesOf(artifact({ kind: 'list', entries: [] }))).toEqual([]);
  });
});

describe('choice wording', () => {
  const roles = (
    roleHolders: readonly string[],
    roster?: ChoiceRoleLookup['roster'],
    nameOf: ChoiceRoleLookup['nameOf'] = (owner) => owner,
  ): ChoiceRoleLookup => ({ roleHolders, roster, nameOf });

  it('explains hidden and facilitator-restricted choices', () => {
    expect(choiceWriterLabel(choice({ hidden: true }), roles([]))).toBe(
      'This choice is hidden from you this step.',
    );
    expect(choiceWriterLabel(choice(), roles([]))).toBeUndefined();
    expect(choiceWriterLabel(choice({ readOnly: true, writer: 'facilitator' }), roles([]))).toBe(
      'Only the facilitator writes this.',
    );
    expect(choiceWriterLabel(choice({ readOnly: true, writer: 'role' }), roles([]))).toBe(
      'Only the role holder writes this.',
    );
  });

  it('names role holders from the roster, deduplicated, falling back to nameOf', () => {
    const roster = [
      { peer: 'p1', name: 'Ada' },
      { peer: 'p2', name: 'Bo' },
      { peer: 'p3', name: 'Cy' },
    ];
    const lookup = roles(['p1', 'p1', 'p2'], roster, (owner) => `Guest ${owner}`);
    expect(choiceWriterLabel(choice({ readOnly: true, writer: 'role' }), lookup)).toBe(
      'Only Ada and Bo writes this.',
    );
    expect(
      choiceWriterLabel(
        choice({ readOnly: true, writer: 'role' }),
        roles(['p4'], roster, (owner) => `Guest ${owner}`),
      ),
    ).toBe('Only Guest p4 writes this.');
    expect(
      choiceWriterLabel(
        choice({ readOnly: true, writer: 'role' }),
        roles(['p1', 'p2', 'p3'], roster),
      ),
    ).toBe('Only Ada, Bo and Cy writes this.');
  });

  it('uses fixed consent wording for agree, not-yet and object only', () => {
    const consent = choice({ consent: true });
    expect(optionLabel(consent, { id: 'agree', label: 'Yes please' })).toBe('Agree');
    expect(optionLabel(consent, { id: 'not-yet', label: 'Later' })).toBe('Not yet');
    expect(optionLabel(consent, { id: 'object', label: 'No' })).toBe('Object');
    expect(optionLabel(consent, { id: 'other', label: 'Other' })).toBe('Other');
    expect(optionLabel(choice(), { id: 'agree', label: 'Yes please' })).toBe('Yes please');
  });
});

describe('placement and cluster text helpers', () => {
  it('renders placement readouts as percentages or "not placed"', () => {
    expect(percent(undefined)).toBe('not placed');
    expect(percent(0)).toBe('0%');
    expect(percent(0.5)).toBe('50%');
    expect(percent(0.666)).toBe('67%');
    expect(percent(1)).toBe('100%');
  });

  it('resolves a cluster member owner through the roster by display name', () => {
    const roster = [{ peer: 'p1', name: 'Ada' }];
    expect(clusterMemberOwner({ ownerName: 'Ada' }, roster)).toBe('p1');
    expect(clusterMemberOwner({ ownerName: 'Bo' }, roster)).toBe('Bo');
    expect(clusterMemberOwner({ ownerName: 'Ada' })).toBe('Ada');
  });

  it('builds stable cluster keys and tilts from the cluster identity', () => {
    const member = { ownerName: 'Ada', text: 'hello' };
    expect(clusterMemberKey('ideas', 'Theme', 2, member.ownerName)).toBe(
      'cluster:ideas:Theme:2:Ada',
    );
    expect(clusterMemberTiltKey('ideas', 'Theme', member)).toBe('ideas:Theme:Ada:hello');
  });
});

describe('note expansion state', () => {
  it('toggles one card open and closed without touching others', () => {
    const expansion = new NoteExpansion();
    expansion.toggle('a');
    expansion.toggle('b');
    expect([...expansion.expanded]).toEqual(['a', 'b']);
    expansion.toggle('a');
    expect([...expansion.expanded]).toEqual(['b']);
  });
});
