/**
 * Social Network Webbing: the roles that matter, who we know, who is missing, and the links.
 */
import { SOCIAL_NETWORK_WEBBING_ID } from '@libcon/structures';
import { ALL_IDS, anyCard, buildExample, cardOf, linkCards, noteEach, ownCard } from './build.js';

const NEXT_OWNER: Readonly<Record<string, string>> = {
  maya: 'devon',
  devon: 'priya',
  priya: 'tomas',
  tomas: 'ines',
  ines: 'kwame',
  kwame: 'maya',
};

export const socialNetworkWebbingExample = buildExample({
  structureId: SOCIAL_NETWORK_WEBBING_ID,
  stages: [
    {
      stepIndex: 0,
      commands: noteEach('roles', {
        maya: 'Team lead who coordinates the weekly plan',
        devon: 'Day nurse who owns referrals',
        priya: 'Family liaison who makes first calls',
        tomas: 'Data clerk who checks the intake form',
        ines: 'Rota coordinator who covers handovers',
        kwame: 'Night nurse who hands over each morning',
      }),
    },
    {
      stepIndex: 1,
      commands: noteEach(
        'people',
        {
          maya: 'Maya Chen — chair of the planning meeting',
          devon: 'Devon Brooks — day-shift referral nurse',
          priya: 'Priya Nair — family liaison',
          tomas: 'Tomás Alvarez — intake data clerk',
          ines: 'Inês Duarte — rota coordinator',
          kwame: 'Kwame Osei — night-shift lead',
        },
        { attachedTo: ownCard('roles') },
      ),
    },
    {
      stepIndex: 2,
      commands: noteEach(
        'people',
        {
          maya: 'Dr. Amari — clinical lead who signs off the referral criteria',
          devon: 'Rosa — receptionist who books the first appointments',
          priya: 'The local family support group — they host the coffee mornings',
          tomas: 'The IT helpdesk — they own the referral system',
          ines: 'The staffing agency — they supply temporary cover',
          kwame: 'The pharmacy team — they hear what families ask for',
        },
        { attachedTo: ownCard('roles') },
      ),
    },
    {
      stepIndex: 3,
      commands: noteEach(
        'people',
        {
          maya: 'The regional commissioner — not yet in our meetings',
          devon: 'The school nurse — hears about families before we do',
          priya: 'The evening advice line — families call them at night',
          tomas: 'The audit team — they see the missing data before us',
          ines: 'The leave book — names the people who are away',
          kwame: 'The agency night staff — seldom in the handover room',
        },
        { attachedTo: ownCard('roles') },
      ),
    },
    {
      stepIndex: 4,
      commands: ALL_IDS.map((by) =>
        linkCards(
          by,
          'links',
          cardOf('people', by),
          cardOf('people', NEXT_OWNER[by] ?? 'maya'),
          'knows',
        ),
      ),
    },
    {
      stepIndex: 5,
      commands: noteEach(
        'commitments',
        {
          maya: 'I will introduce the night lead to the clinical lead this month.',
          devon: 'I will ask the school nurse to share what she sees before referral.',
          priya: 'I will invite the evening advice line to our next review.',
          tomas: 'I will ask the audit team to show us the three fields they miss most.',
          ines: 'I will check the leave book before publishing the rota.',
          kwame: 'I will introduce the agency night staff at the Monday huddle.',
        },
        { attachedTo: anyCard('links') },
      ),
    },
    {
      stepIndex: 6,
      commands: noteEach('introductions', {
        maya: 'Introduced the clinical lead to the night handover issue.',
        devon: 'Introduced the school nurse to the referral review.',
        priya: 'Introduced the advice line to the family callback test.',
        tomas: 'Introduced the audit team to the intake form clean-up.',
        ines: 'Introduced the leave book to the rota planning session.',
        kwame: 'Introduced an agency night worker to the day team huddle.',
      }),
    },
  ],
});
