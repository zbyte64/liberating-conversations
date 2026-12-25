/**
 * 1-2-4-All: what would make the weekly planning meeting worth everyone's time?
 */
import { ONE_TWO_FOUR_ALL_ID } from '@libcon/structures';
import { ALL_IDS, buildExample, cardOf, noteEach, vote } from './build.js';

export const oneTwoFourAllExample = buildExample({
  structureId: ONE_TWO_FOUR_ALL_ID,
  stages: [
    {
      stepIndex: 0,
      commands: [
        ...noteEach('notes', {
          maya: 'Start with the decisions we actually need, not a round-robin status update.',
          devon: 'Send the status notes before the meeting so the hour goes to the hard calls.',
          priya: 'Make room for the people who will do the work to flag risks before we commit.',
          tomas: 'Keep one shared list of what changed since last week, and read it first.',
          ines: 'Cut the meeting to forty minutes and protect the last ten for who-does-what.',
          kwame: 'Rotate who runs it so everyone learns what it takes to keep it on track.',
        }),
      ],
    },
    {
      stepIndex: 1,
      commands: [
        ...noteEach('notes', {
          maya: 'Our pair liked starting from the decisions and posting status ahead of time.',
          devon: 'We agreed a shared changes list read first would save most of the update time.',
          priya: 'We want risks raised before commitments, with a named owner for each one.',
          tomas: 'Shorten the meeting to forty minutes and end with clear owners and dates.',
          ines: 'Try rotating the chair each week and let the chair keep the list of decisions.',
          kwame: 'Start from the one or two decisions that are actually stuck, not everything.',
        }),
      ],
    },
    {
      stepIndex: 2,
      commands: [
        ...noteEach('notes', {
          maya: 'Foursome pick: a decision-first agenda with status sent in advance.',
          devon: 'Foursome pick: a shared changes list and a forty-minute time box.',
          priya: 'Foursome pick: risk owners named before we leave the room.',
          tomas: 'Foursome pick: rotate the chair and keep a visible decisions log.',
          ines: 'Foursome pick: only bring decisions that are stuck; settle the rest async.',
          kwame:
            'Foursome pick: one page of changes, one page of decisions, ten minutes for risks.',
        }),
        ...ALL_IDS.flatMap((by) => [
          vote(by, 'pick-dots', 'notes', 'priya', cardOf('notes', 'priya')),
          vote(by, 'pick-dots', 'notes', 'tomas', cardOf('notes', 'tomas')),
        ]),
      ],
    },
    {
      stepIndex: 3,
      commands: [
        ...noteEach('notes', {
          maya: 'Harvest: decision-first agenda, status async, forty minutes, named owners.',
          devon: 'Harvest: the changes list goes out the day before and is read first.',
          priya: 'Harvest: every risk gets a name and a date before we close.',
          tomas: 'Harvest: rotate the chair so the meeting does not depend on one person.',
          ines: 'Harvest: we only meet for decisions that need all of us in the room.',
          kwame: 'Harvest: one visible log of decisions and follow-ups, reviewed each week.',
        }),
        {
          by: 'maya',
          command: {
            type: 'postNote',
            artifactId: 'harvest',
            text: 'Decision-first agenda; status async; forty minutes; named owners; rotate the chair.',
          },
        },
        ...noteEach('ideas', {
          maya: 'Try the decision-first format for three weeks and compare how people feel.',
          devon: 'Post a one-page changes note each Monday and see if status time drops.',
          priya: 'Add a risk owner column to the decision log.',
          tomas: 'Let the chair rotate and write down what each chair learns.',
          ines: 'Book forty minutes and stop when the decisions are done.',
          kwame: 'Review the decisions log at the start of every meeting.',
        }),
      ],
    },
  ],
});
