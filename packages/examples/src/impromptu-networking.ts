/**
 * Impromptu Networking: three rounds of meeting someone new over one challenge.
 */
import { IMPROMPTU_NETWORKING_ID } from '@libcon/structures';
import { buildExample, listNote, noteEach } from './build.js';

export const impromptuNetworkingExample = buildExample({
  structureId: IMPROMPTU_NETWORKING_ID,
  stages: [
    {
      stepIndex: 0,
      commands: [
        ...noteEach('notes', {
          maya: 'I have a minute to meet someone new: what are you working on that matters this week?',
          devon:
            'I am trying to make our onboarding handovers clearer without adding another document.',
          priya: 'I am working on getting families into the clinic conversation earlier.',
          tomas: 'I am trying to cut duplicate data entry from the referral process.',
          ines: 'I am working on making our rota predictable enough that people can plan their lives.',
          kwame: 'I am trying to get the night team’s concerns into the morning huddle.',
        }),
      ],
    },
    {
      stepIndex: 1,
      round: 1,
      commands: [
        ...noteEach('notes', {
          maya: 'My partner said the first step is to ask who currently feels left out of the handover.',
          devon:
            'I heard that a one-page checklist only helps if it is written with the night team.',
          priya:
            'My partner suggested bringing one family to the service review and listening first.',
          tomas: 'I heard a simple shared intake field could remove a whole re-typing step.',
          ines: 'My partner said publish the rota four weeks out and name who swaps cover.',
          kwame: 'My partner suggested a two-minute night-team slot at the start of the huddle.',
        }),
      ],
    },
    {
      stepIndex: 1,
      round: 2,
      commands: [
        ...noteEach('notes', {
          maya: 'My second partner said to test the handover change with one shift before rolling it out.',
          devon:
            'We wondered whether the checklist could live where people already look, not in a new tab.',
          priya: 'I heard that families would rather be asked once by someone they already trust.',
          tomas:
            'A second partner pointed out the referral form is the real source of the duplicate.',
          ines: 'We talked about a shared swap board so nobody has to remember who agreed to what.',
          kwame: 'We agreed the night team needs a written note, not only a verbal update.',
        }),
      ],
    },
    {
      stepIndex: 1,
      round: 3,
      commands: [
        ...noteEach('notes', {
          maya: 'My last partner asked how we would know the meeting is better, and I had no measure yet.',
          devon: 'I heard a good test: ask someone on nights to explain the handover back to us.',
          priya: 'My partner suggested starting with the question families most often ask twice.',
          tomas: 'We said to count the forms filled twice in one week as a simple baseline.',
          ines: 'My last partner said to name a cover person before publishing the rota.',
          kwame: 'We decided to try the huddle slot every day for two weeks and review it.',
        }),
      ],
    },
    {
      stepIndex: 2,
      commands: [
        listNote('maya', 'harvest', ['Ask who feels left out of the handover before changing it.']),
        listNote('devon', 'harvest', [
          'Test a one-page checklist with one night shift before rolling it out.',
        ]),
        listNote('priya', 'harvest', [
          'Bring one family into the service review and ask what they needed to hear first.',
        ]),
        listNote('tomas', 'harvest', [
          'Find the duplicate intake field and count how often it is typed twice.',
        ]),
        listNote('ines', 'harvest', [
          'Publish the rota four weeks ahead with a named cover person.',
        ]),
        listNote('kwame', 'harvest', [
          'Give the night team a two-minute slot at the start of the morning huddle.',
        ]),
      ],
    },
  ],
});
