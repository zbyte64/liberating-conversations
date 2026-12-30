import { describe, expect, it } from 'vitest';
import { skipNotice } from './skip-notice';

describe('skipNotice', () => {
  it('says why a step with nothing left open was skipped, apart from a widening skip', () => {
    expect(
      skipNotice('Next step skips', [
        { stepId: 'pairs', title: 'Pairs', people: 3, landedOn: 'all' },
        {
          stepId: 'resolve',
          title: 'Resolve objections',
          people: 3,
          landedOn: 'decide',
          settled: true,
        },
        { stepId: 'reconsent', title: 'Re-consent', people: 3, landedOn: 'decide', settled: true },
      ]),
    ).toBe(
      'Next step skips “Pairs”: 3 people make one group. Next step skips “Resolve objections” and “Re-consent”: nothing is left open for them.',
    );
  });
});
