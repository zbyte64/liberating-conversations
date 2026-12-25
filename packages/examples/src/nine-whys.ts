/**
 * Nine Whys: a purpose on the root card, then eight answers that follow why it matters.
 */
import { NINE_WHYS_ID } from '@libcon/structures';
import { ALL_IDS, buildExample, lastOwnCard, note, noteEach } from './build.js';

const ROOTS = {
  maya: 'Make our team’s decisions something people actually trust.',
  devon: 'Help new nurses feel safe asking for help.',
  priya: 'Make every family feel they know what happens next.',
  tomas: 'Keep our records clean enough to be useful.',
  ines: 'Make the rota something people can plan their lives around.',
  kwame: 'Make the night shift a full voice in how we work.',
};

const CHAINS: Readonly<Record<string, readonly string[]>> = {
  maya: [
    'Because trust decides whether people raise the problem early or hide it until it is urgent.',
    'Because early problems are cheaper and kinder to fix than late ones.',
    'Because people only raise problems early when they believe their voice will change something.',
    'Because a decision nobody explained gets reopened in the corridor a week later.',
    'Because reopening decisions eats the time we need for the work itself.',
    'Because the work itself is families getting the right help sooner.',
    'Because a family waiting does not know whether we remembered them.',
    'Because being remembered is the heart of the trust we are trying to earn.',
  ],
  devon: [
    'Because asking for help early is the difference between a near miss and a bad week.',
    'Because new nurses are not sure whether a question is welcome in a busy ward.',
    'Because people learn by seeing experienced colleagues ask questions too.',
    'Because when asking is normal, the whole team catches problems sooner.',
    'Because caught problems stay small enough to solve inside a shift.',
    'Because a solved problem means nobody has to carry it home at night.',
    'Because people who are not carrying worry do better work with families.',
    'Because a safe team is a team that keeps learning out loud together.',
  ],
  priya: [
    'Because not knowing who calls next turns a simple wait into a week of worry.',
    'Because families often have to chase us to find out what happens.',
    'Because being clear at the first call saves everyone a second one.',
    'Because a second call is a small failure of trust we can prevent.',
    'Because trust is built slowly and lost in one unanswered question.',
    'Because families who trust us tell us what is really going on.',
    'Because hearing what is really going on changes the help we offer.',
    'Because the whole point of our service is that families feel held between contacts.',
  ],
  tomas: [
    'Because clean records let the next person act without re-reading everything.',
    'Because re-reading everything means the referral waits while someone catches up.',
    'Because waiting referrals are people at home wondering why the phone is quiet.',
    'Because a field that does not help the work is a small tax on every case.',
    'Because taxes on every case add up to tired staff and missed details.',
    'Because we want the time we save to go to the person in front of us.',
    'Because the person in front of us notices whether we are rushed or present.',
    'Because being present with someone is the reason we chose this work.',
  ],
  ines: [
    'Because people cannot make plans for their lives when the rota keeps moving.',
    'Because uncertainty at home shows up as tiredness and swapped shifts at work.',
    'Because a four-week rota gives people a chance to plan and ask early.',
    'Because asking early is easier than finding cover on the morning.',
    'Because finding cover on the morning is where mistakes and blame creep in.',
    'Because a named cover person keeps the handover safe without a scramble.',
    'Because safety on a difficult morning is what keeps the service steady.',
    'Because a steady service is one families can rely on whatever the week holds.',
  ],
  kwame: [
    'Because the night shift sees things the morning team never will.',
    'Because what nights see only helps if it reaches the people deciding.',
    'Because when nights are outside the room, changes land badly at 3 a.m.',
    'Because a change that lands badly at night gets quietly worked around.',
    'Because worked-around rules do not protect anyone.',
    'Because a rule that protects everyone is one everyone helped shape.',
    'Because people support what they helped build, even on the hard days.',
    'Because a team that hears every shift is a team that can trust its own plan.',
  ],
};

export const nineWhysExample = buildExample({
  structureId: NINE_WHYS_ID,
  stages: [
    { stepIndex: 0, commands: noteEach('whys', ROOTS) },
    ...Array.from({ length: 8 }, (_, roundIndex) => ({
      stepIndex: 1,
      round: roundIndex + 1,
      commands: ALL_IDS.map((by) => {
        const chain = CHAINS[by];
        const text = chain?.[roundIndex];
        if (text === undefined) throw new Error(`nine-whys: no why ${roundIndex + 1} for ${by}`);
        return note(by, 'whys', text, { attachedTo: lastOwnCard('whys') });
      }),
    })),
    { stepIndex: 2, commands: [] },
  ],
});
