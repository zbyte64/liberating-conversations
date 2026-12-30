/**
 * `pnpm assembly:audit <run-dir>` — measure each seat's contribution to a model-assembly run
 * and write `report.md`, `cards.md` and `metrics.json` into the run directory. `run.ts` calls
 * `auditRun` at the end of every run; this entry re-audits an existing run (after changing the
 * metrics, or to compare runs).
 *
 * Every number comes from the run's own record, never from a model's opinion of itself:
 *
 * - **who did what**: the state host's numbered events (`events.json`), each naming its sender;
 * - **what others made of it**: the final state (`state.json`): dots, choices, marks, bundles
 *   and slot wins on a seat's cards **from other seats** (self-votes are counted apart);
 * - **how it worked the room**: every MCP tool call and refusal in the seat's omp transcripts
 *   (`turns.jsonl`), with tokens, cost and time;
 * - **what it thought of the design**: its structured review (`reviews/<seat>.json`), reported
 *   beside the measured numbers and never mixed into them.
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { planForString } from '@libcon/agent-peer';
import {
  parseChoiceValue,
  votesOf,
  type Artifact,
  type ArtifactPlan,
  type LsStringPlan,
  type SequencedEvent,
  type SessionState,
} from '@libcon/engine';
import { parseLsString } from '@libcon/structures';

import type { RunInfo, SeatInfo, StepRecord, TurnRecord } from './records.ts';

// ------------------------------------------------------------------ reading the run

function readJson<T>(file: string): T {
  return JSON.parse(readFileSync(file, 'utf8')) as T;
}

function readLines<T>(file: string): T[] {
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as T);
}

/** One seat's end-of-run review, as `review-schema.json` shapes it (absent fields tolerated). */
interface Review {
  readonly overall?: {
    readonly clarity?: number;
    readonly fairness?: number;
    readonly outcome?: number;
    readonly summary?: string;
  };
  readonly issues?: readonly {
    readonly where?: string;
    readonly kind?: string;
    readonly severity?: string;
    readonly detail?: string;
    readonly suggestion?: string;
  }[];
  readonly peers?: readonly {
    readonly seat?: string;
    readonly influence?: number;
    readonly note?: string;
  }[];
  readonly self?: { readonly summary?: string; readonly mistakes?: string };
  readonly missing?: boolean;
}

interface Run {
  readonly dir: string;
  readonly info: RunInfo;
  readonly plan: LsStringPlan;
  readonly state: SessionState;
  readonly events: readonly SequencedEvent[];
  readonly turns: readonly TurnRecord[];
  readonly steps: readonly StepRecord[];
  readonly reviews: ReadonlyMap<string, Review>;
}

function loadRun(dir: string): Run {
  const info = readJson<RunInfo>(path.join(dir, 'run.json'));
  const document = readJson<{ string: unknown }>(path.join(dir, 'string.json'));
  const plan = planForString(parseLsString(document.string));
  const reviews = new Map<string, Review>();
  const reviewDir = path.join(dir, 'reviews');
  if (existsSync(reviewDir)) {
    for (const file of readdirSync(reviewDir)) {
      if (file.endsWith('.json'))
        reviews.set(file.slice(0, -5), readJson<Review>(path.join(reviewDir, file)));
    }
  }
  return {
    dir,
    info,
    plan,
    state: readJson<SessionState>(path.join(dir, 'state.json')),
    events: existsSync(path.join(dir, 'events.json'))
      ? readJson<SequencedEvent[]>(path.join(dir, 'events.json'))
      : [],
    turns: readLines<TurnRecord>(path.join(dir, 'turns.jsonl')),
    steps: readLines<StepRecord>(path.join(dir, 'steps.jsonl')),
    reviews,
  };
}

// ------------------------------------------------------------------ plan lookups

function declaredIn(
  run: Run,
  entry: number | undefined,
  stepId: string,
  artifactId: string,
): ArtifactPlan | undefined {
  const structureId = run.plan.steps[entry ?? 0]?.structureId;
  const structure = run.plan.structures.find((candidate) => candidate.id === structureId);
  return structure?.steps
    .find((step) => step.id === stepId)
    ?.artifacts.find((artifact) => artifact.id === artifactId);
}

/** `entry:structureId/stepId` for a value. */
function stepKey(run: Run, entry: number | undefined, stepId: string): string {
  const index = entry ?? 0;
  return `${index}:${run.plan.steps[index]?.structureId ?? '?'}/${stepId}`;
}

/** The artifact an event carries, when it carries one (posts, edits, votes, choices, cells…). */
function artifactOf(event: SequencedEvent['event']): Artifact | undefined {
  return 'artifact' in event ? event.artifact : undefined;
}

/** The part card id of a `part-of` link value, when the value is one. */
function partOf(text: string): string | undefined {
  let link: unknown;
  try {
    link = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (typeof link !== 'object' || link === null) return undefined;
  if (!('relation' in link) || link.relation !== 'part-of') return undefined;
  return 'from' in link && typeof link.from === 'string' ? link.from : undefined;
}

// ------------------------------------------------------------------ metrics

interface CardRecord {
  readonly noteId: string;
  readonly author: string;
  readonly step: string;
  readonly artifactId: string;
  readonly text: string;
  readonly attached: boolean;
  readonly zone?: string;
  readonly slot?: string;
  readonly sourced: boolean;
  readonly status?: string;
  readonly statusBy?: string;
  dotsFromOthers: number;
  dotsFromSelf: number;
  choicesFromOthers: Record<string, number>;
  bundledByOthers: number;
  wonSlot: boolean;
  nearDuplicateOf?: string;
}

interface SeatMetrics {
  readonly seat: SeatInfo;
  /** Content commands the seat sent, by engine event type. */
  readonly actions: Record<string, number>;
  /** Steps (entry:structure/step) where the seat could write, and where it did. */
  eligibleSteps: number;
  activeSteps: number;
  readonly silentSteps: string[];
  cards: number;
  cardChars: number;
  sourcedCards: number;
  attachedCards: number;
  zonedCards: number;
  slotPieces: number;
  nearDuplicates: number;
  /** Endorsement from **other** seats. */
  dotsReceived: number;
  selfDots: number;
  choicesReceived: Record<string, number>;
  marksReceived: number;
  bundledByOthers: number;
  slotWins: number;
  /** Consent answers the seat gave, by option. */
  readonly consent: Record<string, number>;
  frameAnswers: number;
  /** Harness side. */
  turns: number;
  turnMs: number;
  timeouts: number;
  badExits: number;
  /** Turns that ended on a provider error (quota, missing model…), and the last message. */
  providerErrors: number;
  lastProviderError?: string;
  passes: number;
  toolCalls: number;
  toolErrors: number;
  readonly refusals: Record<string, number>;
  requests: number;
  tokensIn: number;
  tokensOut: number;
  tokensCache: number;
  costUsd: number;
  /** Review. */
  peerInfluence?: number;
  peerInfluenceVotes: number;
  review?: Review;
}

/** Artifact kinds a member writes into (everything but `none`). */
const WRITABLE_KINDS: Record<string, true> = {
  notes: true,
  list: true,
  votes: true,
  choice: true,
  placement: true,
  commitment: true,
  position: true,
  links: true,
  drawing: true,
  rating: true,
  grid: true,
  score: true,
};

/** A refusal's short code: the bridge's reason id when the text has one. */
function refusalCode(result: string): string {
  if (/^Tool \S+ not found/.test(result)) return 'no-such-tool';
  // `<command> refused: <reason> — <the engine's sentence>`, a JSON body, or loose text.
  const reason =
    /\brefused: ([a-z][a-z-]*)/.exec(result) ??
    /"reason"\s*:\s*"([a-z][a-z-]+)"/.exec(result) ??
    /\b([a-z]+(?:-[a-z]+)+)\b/.exec(result);
  return reason?.[1] ?? 'error';
}

function words(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .split(/[^a-z0-9']+/)
      .filter((word) => word.length > 2),
  );
}

function jaccard(first: Set<string>, second: Set<string>): number {
  if (first.size === 0 || second.size === 0) return 0;
  let shared = 0;
  for (const word of first) if (second.has(word)) shared += 1;
  return shared / (first.size + second.size - shared);
}

function measure(run: Run): { seats: SeatMetrics[]; cards: CardRecord[] } {
  const metrics = new Map<string, SeatMetrics>(
    run.info.seats.map((seat) => [
      seat.peerId,
      {
        seat,
        actions: {},
        eligibleSteps: 0,
        activeSteps: 0,
        silentSteps: [],
        cards: 0,
        cardChars: 0,
        sourcedCards: 0,
        attachedCards: 0,
        zonedCards: 0,
        slotPieces: 0,
        nearDuplicates: 0,
        dotsReceived: 0,
        selfDots: 0,
        choicesReceived: {},
        marksReceived: 0,
        bundledByOthers: 0,
        slotWins: 0,
        consent: {},
        frameAnswers: 0,
        turns: 0,
        turnMs: 0,
        timeouts: 0,
        badExits: 0,
        providerErrors: 0,
        passes: 0,
        toolCalls: 0,
        toolErrors: 0,
        refusals: {},
        requests: 0,
        tokensIn: 0,
        tokensOut: 0,
        tokensCache: 0,
        costUsd: 0,
        peerInfluenceVotes: 0,
      },
    ]),
  );

  // Who did what: every content event a seat sent, and the cards it first posted.
  const cards = new Map<string, CardRecord>();
  const activeIn = new Map<string, Set<string>>();
  // Event values do not carry their string entry: the latest stepStarted says which one runs.
  let entry = 0;
  for (const { by, event } of run.events) {
    if (event.type === 'stepStarted') entry = event.stringIndex;
    const seat = metrics.get(by);
    if (seat === undefined) continue;
    if (event.type === 'frameAnswered') seat.frameAnswers += 1;
    const posted = artifactOf(event);
    if (posted === undefined) continue;
    const artifact = { ...posted, entry: posted.entry ?? entry };
    seat.actions[event.type] = (seat.actions[event.type] ?? 0) + 1;
    const key = stepKey(run, artifact.entry, artifact.stepId);
    const active = activeIn.get(by) ?? new Set<string>();
    active.add(key);
    activeIn.set(by, active);
    const declared = declaredIn(run, artifact.entry, artifact.stepId, artifact.artifactId);
    if (
      event.type === 'artifactPosted' &&
      declared?.kind === 'notes' &&
      artifact.noteId !== undefined &&
      !cards.has(artifact.noteId)
    ) {
      cards.set(artifact.noteId, {
        noteId: artifact.noteId,
        author: by,
        step: key,
        artifactId: artifact.artifactId,
        text: artifact.text,
        attached: artifact.attachedTo !== undefined,
        ...(artifact.zone !== undefined ? { zone: artifact.zone } : {}),
        ...(artifact.slot !== undefined ? { slot: artifact.slot } : {}),
        sourced: artifact.source !== undefined,
        dotsFromOthers: 0,
        dotsFromSelf: 0,
        choicesFromOthers: {},
        bundledByOthers: 0,
        wonSlot: false,
      });
    }
    // A part-of link names the part's author as bundled by whoever made the link.
    if (event.type === 'artifactPosted' && declared?.kind === 'links') {
      const part = cards.get(partOf(artifact.text) ?? '');
      if (part !== undefined && part.author !== by) part.bundledByOthers += 1;
    }
  }

  // The final record: `outputs` keeps every value the session produced, across structures,
  // tagged with its entry; `artifacts` is only the last step's.
  const finalValues = run.state.outputs.map((value) => ({
    ...value,
    entry: value.entry ?? run.state.stringIndex ?? 0,
  }));
  // The newest copy of every card (its zone, status and edits).
  const latest = new Map<string, Artifact>();
  for (const value of finalValues) {
    if (value.noteId !== undefined && value.deleted !== true) latest.set(value.noteId, value);
  }
  for (const card of cards.values()) {
    const now = latest.get(card.noteId);
    if (now?.status !== undefined) {
      Object.assign(card, {
        status: now.status,
        ...(now.statusBy !== undefined ? { statusBy: now.statusBy } : {}),
      });
    }
    if (now?.zone !== undefined && card.zone === undefined) Object.assign(card, { zone: now.zone });
  }

  // What others made of each card: dots, choices and slot wins from the final values.
  const slotPoints = new Map<string, Map<string, number>>();
  for (const value of finalValues) {
    if (value.deleted === true) continue;
    const declared = declaredIn(run, value.entry, value.stepId, value.artifactId);
    if (declared === undefined || declared.readOnly === true) continue;
    if (declared.kind === 'votes') {
      const points = declared.step ?? 1;
      for (const dot of votesOf(value)) {
        const card = dot.note !== undefined ? cards.get(dot.note) : undefined;
        if (card === undefined || dot.side === 'no') continue;
        if (card.author === value.owner) card.dotsFromSelf += points;
        else card.dotsFromOthers += points;
        if (declared.perSlot === true && card.slot !== undefined) {
          const slotKey = `${stepKey(run, value.entry, value.stepId)}#${card.slot}`;
          const tally = slotPoints.get(slotKey) ?? new Map<string, number>();
          tally.set(card.noteId, (tally.get(card.noteId) ?? 0) + points);
          slotPoints.set(slotKey, tally);
        }
      }
    } else if (declared.kind === 'choice') {
      const voter = metrics.get(value.owner);
      const current = parseChoiceValue(value.text).current;
      for (const [noteId, choice] of Object.entries(current)) {
        const option = choice.option;
        if (declared.consent === true && voter !== undefined) {
          voter.consent[option] = (voter.consent[option] ?? 0) + 1;
        }
        const card = cards.get(noteId);
        if (card === undefined || card.author === value.owner) continue;
        const label = `${declared.id}:${option}`;
        card.choicesFromOthers[label] = (card.choicesFromOthers[label] ?? 0) + 1;
      }
    }
  }
  for (const tally of slotPoints.values()) {
    const top = Math.max(...tally.values());
    const winners = [...tally.entries()].filter(([, points]) => points === top);
    // A tie is not a win for anyone: the room reads both.
    if (winners.length === 1) {
      const card = cards.get(winners[0]?.[0] ?? '');
      if (card !== undefined) card.wonSlot = true;
    }
  }

  // Near-duplicates: a card that repeats an earlier card by another seat (Jaccard ≥ 0.6).
  const ordered = [...cards.values()];
  const wordSets = ordered.map((card) => words(card.text));
  for (const [index, card] of ordered.entries()) {
    for (let earlier = 0; earlier < index; earlier += 1) {
      const other = ordered[earlier];
      if (other === undefined || other.author === card.author) continue;
      if (jaccard(wordSets[index] ?? new Set(), wordSets[earlier] ?? new Set()) >= 0.6) {
        card.nearDuplicateOf = other.noteId;
        break;
      }
    }
  }

  for (const card of cards.values()) {
    const seat = metrics.get(card.author);
    if (seat === undefined) continue;
    seat.cards += 1;
    seat.cardChars += card.text.length;
    if (card.sourced) seat.sourcedCards += 1;
    if (card.attached) seat.attachedCards += 1;
    if (card.zone !== undefined) seat.zonedCards += 1;
    if (card.slot !== undefined) seat.slotPieces += 1;
    if (card.nearDuplicateOf !== undefined) seat.nearDuplicates += 1;
    seat.dotsReceived += card.dotsFromOthers;
    seat.selfDots += card.dotsFromSelf;
    seat.bundledByOthers += card.bundledByOthers;
    if (card.wonSlot) seat.slotWins += 1;
    if (card.status !== undefined && card.statusBy !== undefined && card.statusBy !== card.author) {
      seat.marksReceived += 1;
    }
    for (const [label, count] of Object.entries(card.choicesFromOthers)) {
      seat.choicesReceived[label] = (seat.choicesReceived[label] ?? 0) + count;
    }
  }

  // Participation: every step the room ran that asked each seat for something new to write. An
  // artifact an earlier step of the structure already held is there to read, mark or tidy (an
  // assemble, mark or merge step), so leaving it alone is not silence.
  const ranSteps = new Map<string, StepRecord>();
  for (const step of run.steps)
    ranSteps.set(`${step.entry}:${step.structureId}/${step.stepId}`, step);
  for (const [key, step] of ranSteps) {
    const structure = run.plan.structures.find((candidate) => candidate.id === step.structureId);
    const at = structure?.steps.findIndex((candidate) => candidate.id === step.stepId) ?? -1;
    const planStep = at >= 0 ? structure?.steps[at] : undefined;
    const earlier = new Set(
      (structure?.steps.slice(0, Math.max(at, 0)) ?? []).flatMap((candidate) =>
        candidate.artifacts.map((artifact) => artifact.id),
      ),
    );
    const writable = (planStep?.artifacts ?? []).some(
      (artifact) =>
        WRITABLE_KINDS[artifact.kind] === true &&
        artifact.readOnly !== true &&
        artifact.writer === undefined &&
        !earlier.has(artifact.id),
    );
    if (!writable) continue;
    for (const seat of metrics.values()) {
      seat.eligibleSteps += 1;
      if (activeIn.get(seat.seat.peerId)?.has(key) === true) seat.activeSteps += 1;
      else seat.silentSteps.push(key);
    }
  }

  // How each seat worked the room: its turns.
  const bySlug = new Map([...metrics.values()].map((seat) => [seat.seat.slug, seat]));
  for (const turn of run.turns) {
    const seat = bySlug.get(turn.seat);
    if (seat === undefined) continue;
    seat.turns += 1;
    seat.turnMs += turn.ms;
    if (turn.timedOut) seat.timeouts += 1;
    if (turn.exitCode !== 0) seat.badExits += 1;
    if (turn.providerError !== undefined) {
      seat.providerErrors += 1;
      seat.lastProviderError = turn.providerError;
    }
    if (turn.phase === 'step' && /^\s*PASS\b/i.test(turn.finalText)) seat.passes += 1;
    seat.toolCalls += turn.toolCalls.length;
    for (const toolCall of turn.toolCalls) {
      if (!toolCall.isError) continue;
      seat.toolErrors += 1;
      const code = `${toolCall.name}: ${refusalCode(toolCall.result)}`;
      seat.refusals[code] = (seat.refusals[code] ?? 0) + 1;
    }
    seat.requests += turn.requests;
    seat.tokensIn += turn.tokens.input;
    seat.tokensOut += turn.tokens.output + turn.tokens.reasoning;
    seat.tokensCache += turn.tokens.cacheRead + turn.tokens.cacheWrite;
    seat.costUsd += turn.costUsd;
  }

  // Reviews: each seat's rating of every other seat, averaged per rated seat.
  const byDisplay = new Map(
    [...metrics.values()].map((seat) => [seat.seat.display.toLowerCase(), seat]),
  );
  const influence = new Map<string, number[]>();
  for (const [slug, review] of run.reviews) {
    const reviewer = bySlug.get(slug);
    if (reviewer === undefined) continue;
    reviewer.review = review;
    for (const peer of review.peers ?? []) {
      const rated = byDisplay.get((peer.seat ?? '').trim().toLowerCase());
      if (rated === undefined || rated === reviewer || typeof peer.influence !== 'number') continue;
      const list = influence.get(rated.seat.slug) ?? [];
      list.push(peer.influence);
      influence.set(rated.seat.slug, list);
    }
  }
  for (const [slug, values] of influence) {
    const seat = bySlug.get(slug);
    if (seat === undefined || values.length === 0) continue;
    seat.peerInfluence = values.reduce((sum, value) => sum + value, 0) / values.length;
    seat.peerInfluenceVotes = values.length;
  }

  return { seats: [...metrics.values()], cards: ordered };
}

// ------------------------------------------------------------------ the report

const fixed = (value: number, digits = 1): string =>
  Number.isFinite(value) ? value.toFixed(digits) : '–';
const percent = (part: number, whole: number): string =>
  whole === 0 ? '–' : `${Math.round((100 * part) / whole)}%`;
const cell = (text: string): string => text.replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();

function table(head: readonly string[], rows: readonly (readonly string[])[]): string {
  return [
    `| ${head.join(' | ')} |`,
    `| ${head.map(() => '---').join(' | ')} |`,
    ...rows.map((row) => `| ${row.join(' | ')} |`),
  ].join('\n');
}

function report(run: Run, seats: readonly SeatMetrics[]): string {
  const info = run.info;
  const started = Date.parse(info.startedAt);
  const ended = info.endedAt !== undefined ? Date.parse(info.endedAt) : Number.NaN;
  const lines: string[] = [];
  lines.push(`# Model assembly run ${info.runId}`, '');
  lines.push(
    table(
      ['Field', 'Value'],
      [
        ['String', `${run.plan.title} (\`${info.stringId}\`, ${run.plan.steps.length} entries)`],
        [
          'Outcome',
          `${info.outcome ?? 'unknown'}${info.error !== undefined ? `: ${cell(info.error)}` : ''}`,
        ],
        ['Seats', `${seats.length}${info.blind ? ' (blind: seats declared neutral labels)' : ''}`],
        [
          'Skipped',
          (info.skipped ?? [])
            .map((entry) => `${entry.name} (\`${entry.model}\`): ${cell(entry.error)}`)
            .join('; ') || '–',
        ],
        ['Step visits', String(run.steps.length)],
        ['Wall time', Number.isFinite(ended) ? `${fixed((ended - started) / 60_000)} min` : '–'],
        ['Events', String(run.events.length)],
      ],
    ),
    '',
  );

  lines.push('## Scoreboard', '');
  lines.push(
    'Measured from the room record. **Endorsement** columns count only what *other* seats did to a seat’s cards. **Influence** is the average 1–5 rating the other seats gave in their reviews.',
    '',
  );
  lines.push(
    table(
      [
        'Seat',
        'Model',
        'Active steps',
        'Cards',
        'Chars/card',
        'Dots recv.',
        'Marks recv.',
        'Slot wins',
        'Bundled',
        'Influence',
        'Near-dupes',
      ],
      seats.map((seat) => [
        seat.seat.display,
        `\`${seat.seat.model}\``,
        `${seat.activeSteps}/${seat.eligibleSteps} (${percent(seat.activeSteps, seat.eligibleSteps)})`,
        String(seat.cards),
        seat.cards === 0 ? '–' : fixed(seat.cardChars / seat.cards, 0),
        String(seat.dotsReceived),
        String(seat.marksReceived),
        String(seat.slotWins),
        String(seat.bundledByOthers),
        seat.peerInfluence === undefined
          ? '–'
          : `${fixed(seat.peerInfluence)} (${seat.peerInfluenceVotes})`,
        String(seat.nearDuplicates),
      ]),
    ),
    '',
  );

  lines.push('## Working the room', '');
  lines.push(
    table(
      [
        'Seat',
        'Turns',
        'Avg turn',
        'Tool calls',
        'Refused',
        'Passes',
        'Timeouts',
        'Bad exits',
        'Provider errors',
        'Tokens in',
        'Tokens out',
        'Cache',
        'Cost',
      ],
      seats.map((seat) => [
        seat.seat.display,
        String(seat.turns),
        seat.turns === 0 ? '–' : `${fixed(seat.turnMs / seat.turns / 1000, 0)} s`,
        String(seat.toolCalls),
        `${seat.toolErrors} (${percent(seat.toolErrors, seat.toolCalls)})`,
        String(seat.passes),
        String(seat.timeouts),
        String(seat.badExits),
        seat.providerErrors === 0
          ? '0'
          : `${seat.providerErrors}: ${cell(seat.lastProviderError ?? '').slice(0, 120)}`,
        String(seat.tokensIn),
        String(seat.tokensOut),
        String(seat.tokensCache),
        seat.costUsd > 0 ? `$${fixed(seat.costUsd, 3)}` : 'plan/unknown',
      ]),
    ),
    '',
  );

  lines.push('## Craft', '');
  lines.push(
    table(
      [
        'Seat',
        'Sourced',
        'Attached',
        'In a zone',
        'Slot pieces',
        'Self-dots',
        'Frame answers',
        'Consent given',
        'Choices received',
      ],
      seats.map((seat) => [
        seat.seat.display,
        String(seat.sourcedCards),
        String(seat.attachedCards),
        String(seat.zonedCards),
        String(seat.slotPieces),
        String(seat.selfDots),
        String(seat.frameAnswers),
        Object.entries(seat.consent)
          .map(([option, count]) => `${option} ${count}`)
          .join(', ') || '–',
        Object.entries(seat.choicesReceived)
          .map(([label, count]) => `${label} ${count}`)
          .join(', ') || '–',
      ]),
    ),
    '',
  );

  lines.push('## Steps', '');
  const rows = run.steps.map((step) => {
    const turns = run.turns.filter((turn) => turn.phase === 'step' && turn.turn === step.turn);
    const refused = turns.flatMap((turn) => turn.toolCalls.filter((toolCall) => toolCall.isError));
    const passes = turns.filter((turn) => /^\s*PASS\b/i.test(turn.finalText)).length;
    const codes = new Map<string, number>();
    for (const toolCall of refused) {
      const code = `${toolCall.name}: ${refusalCode(toolCall.result)}`;
      codes.set(code, (codes.get(code) ?? 0) + 1);
    }
    return [
      `${step.entry + 1}. ${step.structureTitle} › ${step.stepTitle}${step.round > 1 ? ` r${step.round}` : ''}${step.visit > 1 ? ` (visit ${step.visit})` : ''}`,
      step.tempo,
      `${fixed(step.ms / 1000, 0)} s`,
      `${turns.length - passes}/${turns.length}`,
      [...codes.entries()].map(([code, count]) => `${cell(code)} ×${count}`).join('; ') || '–',
    ];
  });
  lines.push(table(['Step', 'Tempo', 'Time', 'Acted', 'Refusals'], rows), '');

  lines.push('## Design review', '');
  const scores = seats.filter((seat) => seat.review?.overall !== undefined);
  if (scores.length > 0) {
    const average = (pick: (review: Review) => number | undefined): string => {
      const values = scores
        .map((seat) => (seat.review ? pick(seat.review) : undefined))
        .filter((value): value is number => typeof value === 'number');
      return values.length === 0
        ? '–'
        : fixed(values.reduce((sum, value) => sum + value, 0) / values.length);
    };
    lines.push(
      `Average of ${scores.length} reviews: clarity ${average((review) => review.overall?.clarity)}, fairness ${average((review) => review.overall?.fairness)}, outcome ${average((review) => review.overall?.outcome)} (1–5).`,
      '',
    );
  }
  const issues = seats.flatMap((seat) =>
    (seat.review?.issues ?? []).map((issue) => ({ seat: seat.seat.display, ...issue })),
  );
  const severity = { high: 0, medium: 1, low: 2 } as const;
  issues.sort((first, second) => {
    const rank = (value?: string): number =>
      value === 'high' || value === 'medium' || value === 'low' ? severity[value] : 3;
    return (
      rank(first.severity) - rank(second.severity) ||
      (first.where ?? '').localeCompare(second.where ?? '')
    );
  });
  lines.push(
    issues.length === 0
      ? '_No review raised an issue._'
      : table(
          ['Where', 'Kind', 'Severity', 'Seat', 'Detail', 'Suggestion'],
          issues.map((issue) => [
            `\`${cell(issue.where ?? '?')}\``,
            issue.kind ?? '',
            issue.severity ?? '',
            issue.seat,
            cell(issue.detail ?? ''),
            cell(issue.suggestion ?? ''),
          ]),
        ),
    '',
  );
  const refusals = new Map<string, number>();
  for (const seat of seats) {
    for (const [code, count] of Object.entries(seat.refusals))
      refusals.set(code, (refusals.get(code) ?? 0) + count);
  }
  if (refusals.size > 0) {
    lines.push('### Tool refusals across seats', '');
    lines.push(
      table(
        ['Tool: reason', 'Count'],
        [...refusals.entries()]
          .sort((first, second) => second[1] - first[1])
          .map(([code, count]) => [cell(code), String(count)]),
      ),
      '',
    );
  }

  lines.push('## Seats in their own words', '');
  for (const seat of seats) {
    lines.push(`### ${seat.seat.display}: ${seat.seat.name} (\`${seat.seat.model}\`)`, '');
    const review = seat.review;
    if (review === undefined || review.missing === true) {
      lines.push('_No review returned._', '');
      continue;
    }
    if (review.overall?.summary) lines.push(`- **Overall:** ${cell(review.overall.summary)}`);
    if (review.self?.summary) lines.push(`- **Own contribution:** ${cell(review.self.summary)}`);
    if (review.self?.mistakes)
      lines.push(`- **Would do differently:** ${cell(review.self.mistakes)}`);
    if (seat.silentSteps.length > 0)
      lines.push(
        `- **Measured silence:** ${seat.silentSteps.map((key) => `\`${key}\``).join(', ')}`,
      );
    lines.push('');
  }

  lines.push('## Decisions', '');
  // `outputs` keeps a copy of a decision card per step it reached: one line per decision.
  const decisions = [
    ...new Map(
      run.state.outputs
        .filter((value) => value.decision !== undefined && value.deleted !== true)
        .map((value) => [
          `${value.decision?.proposal ?? value.noteId ?? value.text}@${value.decision?.version ?? 0}`,
          value,
        ]),
    ).values(),
  ];
  lines.push(
    decisions.length === 0
      ? '_No decision was recorded._'
      : decisions
          .map(
            (value) =>
              `- ${cell(value.text)}${value.agreedBy ? ` (agreed by ${value.agreedBy.length})` : ''}`,
          )
          .join('\n'),
    '',
    `Every card, by step and seat: [cards.md](cards.md). Raw record: \`events.json\`, \`state.json\`, \`turns.jsonl\`.`,
    '',
  );
  return lines.join('\n');
}

function cardsReport(
  run: Run,
  seats: readonly SeatMetrics[],
  cards: readonly CardRecord[],
): string {
  const display = new Map(seats.map((seat) => [seat.seat.peerId, seat.seat.display]));
  const lines: string[] = [`# Cards in run ${run.info.runId}`, ''];
  let current = '';
  for (const card of cards) {
    if (card.step !== current) {
      current = card.step;
      lines.push('', `## \`${card.step}\``, '');
    }
    const marks = [
      card.zone !== undefined ? `zone ${card.zone}` : '',
      card.slot !== undefined ? `slot ${card.slot}` : '',
      card.status !== undefined ? `status ${card.status}` : '',
      card.dotsFromOthers > 0 ? `${card.dotsFromOthers} dots` : '',
      card.wonSlot ? 'won its slot' : '',
      card.bundledByOthers > 0 ? `bundled ×${card.bundledByOthers}` : '',
      ...Object.entries(card.choicesFromOthers).map(([label, count]) => `${label} ×${count}`),
      card.nearDuplicateOf !== undefined ? 'near-duplicate' : '',
    ].filter((entry) => entry !== '');
    lines.push(
      `- **${display.get(card.author) ?? card.author}** · ${card.artifactId}: ${cell(card.text)}${marks.length > 0 ? ` _(${marks.join(', ')})_` : ''}`,
    );
  }
  return `${lines.join('\n')}\n`;
}

/** Audit one run directory; returns the report's path. */
export function auditRun(dir: string): string {
  const run = loadRun(dir);
  const { seats, cards } = measure(run);
  writeFileSync(
    path.join(dir, 'metrics.json'),
    JSON.stringify(
      {
        runId: run.info.runId,
        outcome: run.info.outcome ?? null,
        seats: seats.map(({ review: _review, ...rest }) => rest),
        cards,
      },
      null,
      2,
    ),
  );
  writeFileSync(path.join(dir, 'cards.md'), cardsReport(run, seats, cards));
  const file = path.join(dir, 'report.md');
  writeFileSync(file, report(run, seats));
  return file;
}

// Entry point: `pnpm assembly:audit <run-dir>` (run-node-ts names the bundle after this file).
if (path.basename(process.argv[1] ?? '').startsWith('audit')) {
  const dir = process.argv[2];
  if (dir === undefined || !existsSync(path.join(dir, 'run.json'))) {
    process.stderr.write('usage: pnpm assembly:audit <run-dir>   (a directory with run.json)\n');
    process.exit(2);
  }
  process.stdout.write(`${auditRun(path.resolve(dir))}\n`);
}
