/**
 * Creative Destruction: name the worst outcome, the ways we cause it, and what must stop.
 */
import { CREATIVE_DESTRUCTION_ID } from '@libcon/structures';
import { ALL_IDS, buildExample, mark, note, noteEach, ownCard } from './build.js';

const WAYS = {
  maya: 'Keep the planning meeting as a round-robin status update with no decisions.',
  devon: 'Add another form so nobody has to ask the night team what happened.',
  priya: 'Read from a script and hope families work out who calls next.',
  tomas: 'Keep the duplicate intake field because the export might need it one day.',
  ines: 'Publish the rota late and let cover be agreed by whoever answers first.',
  kwame: 'Tell the night team about changes after they have already started.',
};

const COMBINE = {
  maya: 'Let decisions stay in the chat thread so only half the room remembers.',
  devon: 'Let the handoff sheet grow to a three-page checklist.',
  priya: 'Let callbacks wait until someone complains twice.',
  tomas: 'Never ask whether anyone reads the extra field.',
  ines: 'Let the same person always be the unpaid cover plan.',
  kwame: 'Let the morning team decide the night rota without asking nights.',
};

const FIRST_STEPS = {
  maya: 'Stop opening the meeting with status updates; send them ahead.',
  devon: 'Stop adding fields before we remove the duplicate.',
  priya: 'Stop reading the complaint script on first calls.',
  tomas: 'Stop keeping the duplicate intake question.',
  ines: 'Stop leaving cover unnamed when the rota goes out.',
  kwame: 'Stop letting nights hear about changes only afterwards.',
};

export const creativeDestructionExample = buildExample({
  structureId: CREATIVE_DESTRUCTION_ID,
  stages: [
    {
      stepIndex: 0,
      commands: [
        note(
          'maya',
          'worst',
          'Families wait two days for a handover, nobody knows who owns the next step, and staff blame each other across shifts.',
        ),
      ],
    },
    { stepIndex: 1, commands: noteEach('ways', WAYS) },
    { stepIndex: 2, commands: noteEach('ways', COMBINE) },
    {
      stepIndex: 3,
      commands: ALL_IDS.map((by) => mark(by, 'ways', ownCard('ways'), 'we-do')),
    },
    {
      stepIndex: 4,
      commands: ALL_IDS.flatMap((by) => [
        mark(by, 'ways', ownCard('ways'), 'stop'),
        note(by, 'first-steps', FIRST_STEPS[by] ?? 'Stop the habit we named.', {
          attachedTo: ownCard('ways'),
        }),
      ]),
    },
    { stepIndex: 5, commands: [] },
  ],
});
