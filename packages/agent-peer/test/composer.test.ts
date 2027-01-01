import { describe, expect, it } from 'vitest';

import { attachTargetsOf, composerPlaceholder } from '../src/composer.js';
import type { ArtifactView } from '../src/view/types.js';

const view = (overrides: Partial<ArtifactView> = {}): ArtifactView => ({
  artifactId: 'dimensions',
  kind: 'notes',
  scope: 'participant',
  label: 'Dimension',
  declarationLabel: 'Dimension',
  held: false,
  owner: 'ada',
  text: 'budget?',
  entries: [],
  ownerName: 'Ada',
  stepId: 'ideas',
  ...overrides,
});

describe('attach targets', () => {
  it('lists the live target cards an attached idea can hang on, once each', () => {
    const artifacts = [
      view({ noteId: 'd1', text: 'budget?' }),
      view({ noteId: 'd1', text: 'budget?', owner: 'host', ownerName: 'Hosty' }),
      view({ noteId: 'd2', text: 'who decides?', owner: 'host', ownerName: 'Hosty' }),
      view({ noteId: 'd3', text: '   ' }),
      view({ artifactId: 'ideas', noteId: 'i1', text: 'an idea', attachTo: 'dimensions' }),
    ];
    const ideas = artifacts.find((artifact) => artifact.artifactId === 'ideas');
    if (ideas === undefined) throw new Error('ideas declaration is in the view');
    expect(attachTargetsOf(artifacts, ideas).map((target) => target.noteId)).toEqual(['d1', 'd2']);
    expect(attachTargetsOf(artifacts, view({ attachTo: undefined }))).toEqual([]);
  });
});

describe('composer placeholders', () => {
  it('names the artifact a commitment asks for instead of a hard-coded next step', () => {
    const challenge = view({
      kind: 'commitment',
      label: 'My challenge',
      declarationLabel: 'My challenge',
    });
    expect(composerPlaceholder(challenge)).toBe('My challenge… Enter to save');
    expect(composerPlaceholder(challenge, { bare: true })).toBe('My challenge…');
    // Another member's value is at hand, and what I write is still mine.
    expect(
      composerPlaceholder(
        { kind: 'commitment', label: 'Next step', declarationLabel: 'My next step' },
        { bare: true },
      ),
    ).toBe('My next step…');
    expect(
      composerPlaceholder(view({ kind: 'commitment', declarationLabel: 'My first step' })),
    ).toBe('My first step… Enter to save');
  });

  it('drops the Enter suffix on coarse pointers and keeps it on fine pointers', () => {
    const idea = view({ artifactId: 'ideas', kind: 'notes', label: 'Idea' });
    expect(composerPlaceholder(idea, { multiple: true })).toBe('Add a card… Enter to add');
    expect(composerPlaceholder(idea, { multiple: true, bare: true })).toBe('Add a card…');
    expect(composerPlaceholder(idea, { buildCard: true, bare: true })).toBe(
      'Build on the card above…',
    );
    expect(composerPlaceholder(view({ kind: 'list' }), { bare: true })).toBe('Add to the list…');
  });
});
