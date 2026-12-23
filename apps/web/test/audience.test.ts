import { describe, expect, it } from 'vitest';

import type { ArtifactView } from '@libcon/agent-peer';

import { audienceCue, composerAudience } from '#lib/surfaces/audience';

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
});
