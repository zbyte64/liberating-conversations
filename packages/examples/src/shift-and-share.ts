/**
 * Shift & Share: three stations, seven rounds of visiting and feedback, then a plenary.
 */
import { SHIFT_AND_SHARE_ID } from '@libcon/structures';
import { ALL_IDS, buildExample, note, noteEach, stationCard } from './build.js';
import type { ExampleCommand } from './types.js';

const STATIONS: readonly (readonly [string, string])[] = [
  ['priya', 'The family callback script: one named contact and a date.'],
  ['tomas', 'The shorter intake form: what comes out before anything is added.'],
  ['ines', 'The four-week rota: cover named before it is published.'],
];

const FEEDBACK: Readonly<Record<string, readonly string[]>> = {
  maya: [
    'The callback script should fit on a postcard so it is easy to use on a busy day.',
    'Ask families what time works before promising the call window.',
    'The script needs a fallback line for when the named contact is off.',
    'Try reading it aloud once before giving it to families.',
    'Keep the tone conversational; it should not sound like a survey.',
    'Note which families preferred a morning call and which preferred evening.',
    'The script worked best when the next date was said plainly.',
  ],
  devon: [
    'The shorter form should keep the field the reporting export actually uses.',
    'Check that one referral letter still gives everything the form asks for.',
    'If the form gets shorter, tell people what they no longer need to send.',
    'Test the shorter form on two referrals before switching the live one.',
    'The duplicate question is the obvious first cut.',
    'Ask the audit team whether they need the removed field for a report.',
    'Keep a copy of the old form until the new one has survived a week.',
  ],
  priya: [
    'A named cover person makes people more willing to plan ahead.',
    'Publish the rota where everyone can see it, not in a shared inbox.',
    'Check the leave book before locking the four weeks.',
    'Name a second call person for every day.',
    'Ask the agency about their booking cut-off before promising cover.',
    'Review the cover list on Friday so swaps are not a surprise.',
    'Four weeks felt far enough ahead for people to plan their lives.',
  ],
  tomas: [
    'The station on cover was clearest when we named one person per day.',
    'The callback script needs a sentence for what happens if the family misses the call.',
    'The shorter form should keep a comments line for the odd case.',
    'I would test the station changes on one week before rolling out.',
    'Ask reception to flag which questions families stumble over.',
    'Write the cover list on the same page as the rota.',
    'The read-back line is the part families will remember.',
  ],
  ines: [
    'The callback station reminded me to check the family’s preferred time.',
    'On the form station, the export dependency is the real constraint.',
    'On the rota station, a swap board might be easier than a long email.',
    'The feedback from the other stations fits together: one owner, one date.',
    'Ask the night team to read the shorter form out loud.',
    'The cover list should show the second person as well as the first.',
    'The script is stronger when it ends with “who will call you”.',
  ],
  kwame: [
    'The callback script should say what happens out of hours.',
    'The shorter form should not remove the field the night team reads first.',
    'On the rota station, a named cover person avoids the morning scramble.',
    'Try the new form with one night shift and ask them what was missing.',
    'The station worked because we could see the form beside the notes.',
    'Ask the cover person to confirm by Thursday, not on the day.',
    'The call-back sentence sounds better when the worker pauses after it.',
  ],
};

function feedbackFor(round: number): ExampleCommand[] {
  return ALL_IDS.map((by) => {
    const texts = FEEDBACK[by] ?? ['Useful; we will try the small version next week.'];
    return note(
      by,
      'feedback',
      texts[(round - 1) % texts.length] ?? 'Useful; we will try the small version next week.',
      {
        attachedTo: stationCard('stations'),
      },
    );
  });
}

export const shiftAndShareExample = buildExample({
  structureId: SHIFT_AND_SHARE_ID,
  stages: [
    {
      stepIndex: 0,
      commands: STATIONS.map(([by, text]) => note(by, 'stations', text)),
    },
    ...[1, 2, 3, 4, 5, 6, 7].flatMap((round) => {
      const base = 1 + (round - 1) * 2;
      return [
        { stepIndex: base, round: 1, commands: [] },
        { stepIndex: base + 1, round: 1, commands: feedbackFor(round) },
      ];
    }),
    {
      stepIndex: 15,
      commands: noteEach('inspired', {
        maya: 'The callback script gives us a concrete first change for next week.',
        devon: 'The intake station confirmed the duplicate field can go.',
        priya: 'The cover list idea is worth trying before the next rota.',
        tomas: 'The script’s so-what: one contact, one date, said aloud.',
        ines: 'The stations connected: a named owner makes the handover reliable.',
        kwame: 'The callback script should include an out-of-hours line.',
      }),
    },
  ],
});
