import type { SkippedStepView } from '@libcon/agent-peer';

const ORDINALS = [
  'first',
  'second',
  'third',
  'fourth',
  'fifth',
  'sixth',
  'seventh',
  'eighth',
  'ninth',
  'tenth',
];

/**
 * Says which steps a room skips and why, in plain sentences. A widening step reads “Next step
 * skips “2 — Pair up”: 3 people make one group.” (the skipped step would seat everyone together,
 * the same conversation twice; `lead` is the words before the titles). A Troika round reads
 * “Round 4 skipped: no group has a fourth person.”, once per round however many of its steps
 * were skipped. A stations round past the stations reads “Rounds 4 and 5 skipped: there are 3
 * stations, one round each.”, once for all of them. A step with nothing left to settle reads
 * “Next step skips “Resolve objections”: nothing is left open for it.” A step a later one asks for
 * (a rework round) is never announced: nobody has been asked about it yet.
 */
export function skipNotice(lead: string, allSkips: readonly SkippedStepView[]): string {
  const skips = allSkips.filter((skip) => skip.onRequest !== true);
  const listOf = (picked: readonly SkippedStepView[]): string => {
    const titles = picked.map((skip) => `“${skip.title}”`);
    return titles.length > 1
      ? `${titles.slice(0, -1).join(', ')} and ${titles.slice(-1)}`
      : titles.join('');
  };
  const wholeRoom = skips.filter((skip) => skip.round === undefined && skip.settled !== true);
  const settled = skips.filter((skip) => skip.settled === true);
  const people = wholeRoom[0]?.people ?? 0;
  const sentences = wholeRoom.length
    ? [
        `${lead} ${listOf(wholeRoom)}: ${people} ${people === 1 ? 'person' : 'people'} make one group.`,
      ]
    : [];
  if (settled.length > 0) {
    sentences.push(
      `${lead} ${listOf(settled)}: nothing is left open for ${settled.length > 1 ? 'them' : 'it'}.`,
    );
  }
  const rounds = [
    ...new Set(
      skips.flatMap((skip) =>
        skip.round === undefined || skip.stations !== undefined ? [] : [skip.round],
      ),
    ),
  ];
  for (const round of rounds) {
    const ordinal = ORDINALS[round - 1] ?? `${round}th`;
    sentences.push(`Round ${round} skipped: no group has a ${ordinal} person.`);
  }
  const stationRounds = [
    ...new Set(skips.flatMap((skip) => (skip.stations === undefined ? [] : [skip.round ?? 0]))),
  ];
  const stations = skips.find((skip) => skip.stations !== undefined)?.stations ?? 0;
  if (stationRounds.length > 0) {
    const listed =
      stationRounds.length > 1
        ? `${stationRounds.slice(0, -1).join(', ')} and ${stationRounds.slice(-1)}`
        : `${stationRounds[0]}`;
    const noun = stationRounds.length > 1 ? 'Rounds' : 'Round';
    sentences.push(
      `${noun} ${listed} skipped: there ${stations === 1 ? 'is' : 'are'} ${stations} ${stations === 1 ? 'station' : 'stations'}, one round each.`,
    );
  }
  return sentences.join(' ');
}
