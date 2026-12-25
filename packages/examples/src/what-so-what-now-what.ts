/**
 * What, So What, Now What?: a team review after a difficult referral week.
 */
import { WHAT_SO_WHAT_NOW_WHAT_ID } from '@libcon/structures';
import { ALL_IDS, buildExample, cardOf, noteEach, vote } from './build.js';
import type { ExampleCommand } from './types.js';

const DOT_OWNERS = ['devon', 'priya', 'tomas'] as const;

function dots(artifact: string, target: string): ExampleCommand[] {
  return ALL_IDS.flatMap((by) =>
    DOT_OWNERS.map((owner) => vote(by, artifact, target, owner, cardOf(target, owner))),
  );
}

export const whatSoWhatNowWhatExample = buildExample({
  structureId: WHAT_SO_WHAT_NOW_WHAT_ID,
  stages: [
    {
      stepIndex: 0,
      commands: [
        ...noteEach('observations', {
          maya: 'Three referrals sat untouched for two days and nobody noticed until the Thursday huddle.',
          devon: 'The new intake form asked for a detail we already had in the referral letter.',
          priya: 'Two families called back because they were not sure who would contact them next.',
          tomas: 'The afternoon handover was cancelled twice because the room was double-booked.',
          ines: 'We closed eight cases this week, our best number in a month.',
          kwame: 'The night team heard about the new process only after it had started.',
        }),
      ],
    },
    {
      stepIndex: 1,
      commands: [
        ...noteEach('what-list', {
          maya: 'Work waited silently: the delay showed up at the huddle, not at the point it started.',
          devon: 'We are asking for information we already hold, so families repeat themselves.',
          priya: 'Families left the first call unsure about the next step and called back.',
          tomas: 'The handover relied on one room and one time, so it disappeared when either did.',
          ines: 'The flow works when we have cover: eight cases closed with the same team.',
          kwame: 'The night team is outside the loop until someone remembers to tell them.',
        }),
        ...dots('what-dots', 'what-list'),
      ],
    },
    {
      stepIndex: 2,
      commands: [
        ...noteEach('what-list', {
          maya: 'Across the room: delays are invisible until a meeting, and the same handover gap keeps recurring.',
          devon:
            'The duplication and the callback problem are both “ask once, tell them what happens next”.',
          priya:
            'When people know the next step, they call less; when they do not, the phone fills the gap.',
          tomas: 'Cancelled handovers are the common thread behind both delays and missed context.',
          ines: 'The eight-case week happened when cover was planned, not by luck.',
          kwame: 'Include nights earlier and they catch problems before they reach families.',
        }),
        ...dots('what-dots', 'what-list'),
      ],
    },
    {
      stepIndex: 3,
      commands: [
        ...noteEach('meaning-notes', {
          maya: 'It matters because a two-day delay is someone at home still waiting for an answer.',
          devon:
            'If we ask twice, we are telling families their time matters less than our filing.',
          priya: 'A clear next step is part of the care, not an admin extra.',
          tomas: 'A process that needs luck is not a process; it is a hope.',
          ines: 'We already know how to do this when we plan cover, so this is about making it normal.',
          kwame: 'A night team outside the loop cannot prevent the morning problem.',
        }),
      ],
    },
    {
      stepIndex: 4,
      commands: [
        ...noteEach('so-what-list', {
          maya: 'The real cost is trust: families and staff both learn that the handover is unreliable.',
          devon: 'Every extra ask turns into another place for the referral to stall.',
          priya:
            'People reconnect when they are unsure, which hides the gap rather than fixing it.',
          tomas: 'Protecting one handover slot is a cheap way to cut several downstream delays.',
          ines: 'If planned cover is what produced eight closures, we should name who covers every handover.',
          kwame: 'Bringing nights in early would change what reaches the morning huddle.',
        }),
        ...dots('so-what-dots', 'so-what-list'),
      ],
    },
    {
      stepIndex: 5,
      commands: [
        ...noteEach('so-what-list', {
          maya: 'So what: the fix is not more reminders, it is making the next step visible without a meeting.',
          devon:
            'So what: the referral form should say who owns the next contact before it is sent.',
          priya: 'So what: families need one name and one date at the end of the first call.',
          tomas: 'So what: a protected handover slot every day is the backbone of the rest.',
          ines: 'So what: planned cover made the good week possible and can make it repeatable.',
          kwame: 'So what: nights must be in the handover by design, not by favour.',
        }),
        ...dots('so-what-dots', 'so-what-list'),
      ],
    },
    {
      stepIndex: 6,
      commands: [
        ...noteEach('next-step', {
          maya: 'Try a protected morning handover slot for two weeks, with a named cover person.',
          devon: 'Add the “next contact owner and date” field to the referral handoff.',
          priya: 'End every first call by reading back the next step and who will call.',
          tomas: 'Move the intake form to ask only what is missing from the letter.',
          ines: 'Publish a cover person beside the handover slot each day.',
          kwame: 'Invite a night-team representative to the Monday huddle.',
        }),
      ],
    },
    {
      stepIndex: 7,
      commands: [
        ...noteEach('next-step', {
          maya: 'Our group will start with the protected handover slot and a named cover person.',
          devon: 'Our group will simplify the intake form and test it on next week’s referrals.',
          priya: 'Our group will make the read-back of the next step standard on first calls.',
          tomas: 'Our group will check the handover slot survives a busy Thursday.',
          ines: 'Our group will review the cover list every Monday morning.',
          kwame: 'Our group will bring nights into the Monday huddle and hear what they catch.',
        }),
      ],
    },
    {
      stepIndex: 8,
      commands: [
        ...noteEach('next-step', {
          maya: 'Room agreement: protect the handover slot, name cover, and read back the next step.',
          devon: 'Room agreement: test the shorter intake form and count repeat asks.',
          priya: 'Room agreement: every first call ends with one name and one date.',
          tomas:
            'Room agreement: review whether the handover survived Thursday at next week’s huddle.',
          ines: 'Room agreement: the cover list is posted with the handover rota.',
          kwame: 'Room agreement: nights join the Monday huddle and own one item.',
        }),
        ...ALL_IDS.flatMap((by) => [
          vote(by, 'claims', 'next-step', 'maya', cardOf('next-step', 'maya')),
          vote(by, 'claims', 'next-step', 'priya', cardOf('next-step', 'priya')),
        ]),
      ],
    },
  ],
});
