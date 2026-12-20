import { describe, expect, it } from 'vitest';

import { attachmentOf } from '#lib/surfaces/template';

describe('hanging notes attachment', () => {
  it('resolves a first-steps declaration to the strategies artifact it hangs on', () => {
    const declaration = attachmentOf([
      { artifactId: 'scenario', kind: 'notes', label: 'Scenario' },
      { artifactId: 'strategies', kind: 'notes', label: 'Strategies' },
      {
        artifactId: 'first-steps',
        kind: 'notes',
        label: 'First step',
        attachTo: 'strategies',
      },
    ]);
    expect(declaration).toEqual({
      notesId: 'first-steps',
      targetId: 'strategies',
      label: 'First step',
    });
  });

  it('returns no attachment when the step declares no hanging notes', () => {
    expect(attachmentOf([{ artifactId: 'scenario', kind: 'notes' }])).toBeUndefined();
  });
});
