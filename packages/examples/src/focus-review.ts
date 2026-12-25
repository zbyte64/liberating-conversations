/**
 * Focus-person Review: the focus person reflects first, reviewers write cards, the focus
 * person sums up and drafts a plan, then the room consents.
 */
import { FOCUS_REVIEW_ID } from '@libcon/structures';
import { ALL_IDS, buildExample, cardOf, choose, note, takeSeat } from './build.js';

const REVIEWS: Readonly<Record<string, readonly (readonly [string, string])[]>> = {
  maya: [
    ['did-well', 'You keep the focus on decisions and check who owns each one.'],
    ['could-improve', 'Try ending the huddle five minutes early so people leave on time.'],
  ],
  devon: [
    ['did-well', 'You explain the handover clearly even when the ward is busy.'],
    ['could-improve', 'Ask for a second reader before the sheet goes out.'],
  ],
  tomas: [
    ['did-well', 'You catch the small data mistakes before they spread.'],
    ['could-improve', 'Share your checks earlier so others can learn them.'],
  ],
  ines: [
    ['did-well', 'You hold the line on fair rotas and named cover.'],
    ['could-improve', 'Say when a swap is not possible sooner, so people can plan.'],
  ],
  kwame: [
    ['did-well', 'You bring the night team’s view without putting anyone on the spot.'],
    ['could-improve', 'Write one written note before the huddle so mornings see it too.'],
  ],
};

export const focusReviewExample = buildExample({
  structureId: FOCUS_REVIEW_ID,
  stages: [
    {
      stepIndex: 0,
      commands: [
        takeSeat('priya'),
        note(
          'priya',
          'self-feedback',
          'I kept the family callback promise on every call this week.',
          {
            zone: 'did-well',
          },
        ),
        note(
          'priya',
          'self-feedback',
          'I want to give people a realistic date even when the rota is tight.',
          { zone: 'could-improve' },
        ),
      ],
    },
    {
      stepIndex: 1,
      commands: ALL_IDS.filter((by) => by !== 'priya').flatMap((by) =>
        (REVIEWS[by] ?? []).map(([zone, text]) => note(by, 'feedback', text, { zone })),
      ),
    },
    {
      stepIndex: 2,
      commands: [
        takeSeat('priya'),
        note(
          'priya',
          'sum-up',
          'I heard: keep the clear calls and the named contact; give earlier notice when dates shift.',
        ),
        note(
          'priya',
          'proposals',
          'I offer two dates for every callback and say which one I will hold if I cannot reach you.',
          { review: '2026-06-30' },
        ),
      ],
    },
    {
      stepIndex: 3,
      commands: ALL_IDS.map((by) =>
        choose(by, 'plan-consent', cardOf('proposals', 'priya'), 'agree'),
      ),
    },
  ],
});
