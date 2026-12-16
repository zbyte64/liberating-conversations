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
 * were skipped.
 */
export function skipNotice(lead: string, skips: readonly SkippedStepView[]): string {
  const wholeRoom = skips.filter((skip) => skip.round === undefined);
  const titles = wholeRoom.map((skip) => `“${skip.title}”`);
  const named =
    titles.length > 1
      ? `${titles.slice(0, -1).join(', ')} and ${titles.slice(-1)}`
      : titles.join('');
  const people = wholeRoom[0]?.people ?? 0;
  const sentences = wholeRoom.length
    ? [`${lead} ${named}: ${people} ${people === 1 ? 'person' : 'people'} make one group.`]
    : [];
  const rounds = [
    ...new Set(skips.flatMap((skip) => (skip.round === undefined ? [] : [skip.round]))),
  ];
  for (const round of rounds) {
    const ordinal = ORDINALS[round - 1] ?? `${round}th`;
    sentences.push(`Round ${round} skipped: no group has a ${ordinal} person.`);
  }
  return sentences.join(' ');
}
