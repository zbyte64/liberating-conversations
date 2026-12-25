/**
 * Agenda labels: short labels only, one item each, so the agenda is visible before discussion.
 */
import { AGENDA_LABELS_ID } from '@libcon/structures';
import { ALL_IDS, buildExample, note, noteEach } from './build.js';

export const agendaLabelsExample = buildExample({
  structureId: AGENDA_LABELS_ID,
  stages: [
    {
      stepIndex: 0,
      commands: [
        ...noteEach(
          'labels',
          {
            maya: 'Decision-first weekly planning',
            devon: 'Shorten the handoff sheet',
            priya: 'Family callback script',
            tomas: 'Duplicate intake question',
            ines: 'Four-week rota and cover',
            kwame: 'Night team at the morning huddle',
          },
          { zone: 'queue' },
        ),
        ...ALL_IDS.map((by) =>
          note(by, 'labels', '[Next] Confirm who owns the follow-up on each item', {
            zone: 'queue',
          }),
        ),
      ],
    },
  ],
});
