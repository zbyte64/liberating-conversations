import { describe, expect, it } from 'vitest';

import type { ArtifactView } from '@libcon/agent-peer';

import {
  artifactAudience,
  audienceCue,
  composerAudience,
  heldCue,
  stepAudience,
  stepIsPrivate,
} from '#lib/surfaces/audience';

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
  stepId: 'self',
  ...overrides,
});

describe('audience cues for held artifacts', () => {
  it('says who sees a step-end held card and when', () => {
    expect(composerAudience({ reveal: 'step-end', held: true, visibility: 'all' })).toEqual({
      audience: 'you',
      label: 'Only you until this step ends; then the whole room sees it.',
    });
    expect(
      audienceCue(
        {
          visibility: 'all',
          heldArtifacts: [],
          artifacts: [artifact({ reveal: 'step-end' })],
        },
        'notes',
      ),
    ).toEqual({
      audience: 'you',
      label: 'Only you until this step ends; then the whole room sees it.',
    });
  });

  it('keeps the release, gate, private and ordinary labels distinct', () => {
    expect(composerAudience({ reveal: 'release', held: true, visibility: 'all' }).label).toBe(
      'Only you, until a facilitator releases it',
    );
    expect(composerAudience({ reveal: 'gate', held: true, visibility: 'group' }).label).toBe(
      'Only you until the gate closes; then your group sees it.',
    );
    expect(composerAudience({ reveal: 'never', held: true, visibility: 'all' }).label).toBe(
      'Only you. This stays private to you.',
    );
    expect(composerAudience({ held: false, visibility: 'agents-excluded' }).label).toBe(
      'Shared with the room. Agents do not see it.',
    );
  });

  it('treats a solo step with group visibility as private to its author', () => {
    expect(composerAudience({ held: false, visibility: 'group', groupingKind: 'solo' })).toEqual({
      audience: 'you',
      label: 'Only you, in this step.',
    });
    expect(
      audienceCue(
        {
          visibility: 'group',
          groupingKind: 'solo',
          heldArtifacts: [],
          artifacts: [artifact()],
        },
        'notes',
      ),
    ).toEqual({ audience: 'you', label: 'Only you, in this step.' });
    expect(heldCue(false, { visibility: 'group', groupingKind: 'solo' }).audience).toBe('you');
    // A pair or whole-room step with group visibility still names the group.
    expect(
      composerAudience({ held: false, visibility: 'group', groupingKind: 'pairs' }).label,
    ).toBe('Shared with your group.');
  });
});

describe('one rule for step audience and private artefacts', () => {
  const VISIBILITIES = ['group', 'all', 'agents-excluded'] as const;
  const GROUPINGS = ['solo', 'pairs', 'groupsOf', 'all', 'merge'] as const;

  it('keeps a plain note private only in a solo group-visible step', () => {
    for (const groupingKind of GROUPINGS) {
      for (const visibility of VISIBILITIES) {
        const step = { groupingKind, visibility };
        const cue = artifactAudience(step, {});
        const expected = groupingKind === 'solo' && visibility === 'group';
        expect(cue.audience, `${groupingKind} × ${visibility}`).toBe(
          expected ? 'you' : visibility === 'group' ? 'group' : 'room',
        );
        expect(stepIsPrivate({ ...step, artifacts: [{ kind: 'notes' }] })).toBe(expected);
        expect(cue.label.startsWith('Shared with')).toBe(!expected);
        if (expected) expect(cue.label.startsWith('Only you')).toBe(true);
      }
    }
  });

  it('a held ballot beside shared notes does not make the whole step "Only you"', () => {
    const step = { groupingKind: 'all', visibility: 'all' } as const;
    const artifacts = [{ kind: 'notes' }, { kind: 'votes', held: true, reveal: 'step-end' }];
    expect(stepIsPrivate({ ...step, artifacts })).toBe(false);
    expect(artifactAudience(step, {})).toEqual({
      audience: 'room',
      label: 'Shared with the whole room.',
    });
    expect(artifactAudience(step, { held: true, reveal: 'step-end' })).toEqual({
      audience: 'you',
      label: 'Only you until this step ends; then the whole room sees it.',
    });
  });

  it('a never-revealed pad beside a shared pad keeps the step shared and the pad private', () => {
    const step = { groupingKind: 'groupsOf', visibility: 'group' } as const;
    const artifacts = [{ kind: 'notes' }, { kind: 'notes', held: true, reveal: 'never' }];
    expect(stepIsPrivate({ ...step, artifacts })).toBe(false);
    expect(artifactAudience(step, {})).toEqual({
      audience: 'group',
      label: 'Shared with your group.',
    });
    expect(artifactAudience(step, { held: true, reveal: 'never' })).toEqual({
      audience: 'you',
      label: 'Only you. This stays private to you.',
    });
    expect(
      audienceCue(
        {
          visibility: 'group',
          groupingKind: 'groupsOf',
          heldArtifacts: [],
          artifacts: [
            artifact({ artifactId: 'ideas', text: 'One idea' }),
            artifact({ artifactId: 'takeaways', held: true, reveal: 'never' }),
          ],
        },
        'takeaways',
      ),
    ).toEqual({ audience: 'you', label: 'Only you. This stays private to you.' });
  });

  it('a step whose only writable artifact is held is private even beside read-only cards', () => {
    const step = { groupingKind: 'all', visibility: 'all' } as const;
    const artifacts = [
      { kind: 'notes', readOnly: true },
      { kind: 'grid', held: true, reveal: 'step-end' },
    ];
    expect(stepIsPrivate({ ...step, artifacts })).toBe(true);
    expect(
      stepIsPrivate({ ...step, artifacts: [{ kind: 'grid', held: true, reveal: 'step-end' }] }),
    ).toBe(true);
  });

  it('a step with no artifacts follows its grouping and visibility', () => {
    expect(stepAudience({ groupingKind: 'solo', visibility: 'group' }).audience).toBe('you');
    expect(stepAudience({ groupingKind: 'all', visibility: 'group' }).audience).toBe('group');
    expect(stepAudience({ groupingKind: 'solo', visibility: 'agents-excluded' }).audience).toBe(
      'room',
    );
    expect(stepIsPrivate({ groupingKind: 'solo', visibility: 'group' })).toBe(true);
    expect(stepIsPrivate({ groupingKind: 'solo', visibility: 'all' })).toBe(false);
  });
});
