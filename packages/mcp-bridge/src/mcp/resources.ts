/**
 * MCP resources (`libcon://`): read-only views of the room as this peer may see it.
 */
import {
  ACTIVITY_LIMIT,
  type ArtifactView,
  type FlowView,
  activityOf,
  progressOf,
  statementReading,
  stepContractOf,
  traceTail,
} from '@libcon/agent-peer';
import {
  activeCharterFieldsOf,
  artifactHeldIn,
  cadenceStatusOf,
  charterOf,
  choicesOf,
  consentStateOf,
  currentStructure,
  ledgerOf,
  processChangeCost,
  processChangeLabel,
  processChangeRecordStatusOf,
  roomRulesOf,
  type SessionState,
  type StructurePlan,
  votePointsOf,
} from '@libcon/engine';
import { STRUCTURES, summarizeStructure, toJsonSchemas } from '@libcon/structures';
import type {
  ReadResourceCallback,
  ResourceMetadata,
} from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

import { frameNext, readableFrame, readableRungs, readableValue } from './readable.js';
import { processStatusOf, type McpContext } from './shared.js';

/** `read_resource` text past this many characters is paged down, never cut mid-value. */
const READ_TEXT_MAX = 60_000;
const ARTIFACTS_LIMIT = 200;
const TRUNCATED_HINT =
  'Too large for one read: page with offset and limit, or filter with artifactId, owner, status or zone.';

/** Filters and paging of `libcon://artifacts`; an absent field matches every artifact. */
export interface ArtifactsQuery {
  readonly artifactId?: string;
  readonly owner?: string;
  readonly status?: string;
  readonly zone?: string;
  readonly offset?: number;
  readonly limit?: number;
}

/**
 * The state without what a reader has no use for: the plan as first agreed where nothing in it
 * has changed since, and the SVG of every board (`libcon://board` has the running step's).
 */
function readableState(state: SessionState): unknown {
  const undrawn = (plan: SessionState['string']) => ({
    ...plan,
    structures: plan.structures.map((structure) =>
      structure.boards === undefined
        ? structure
        : { ...structure, boards: structure.boards.map(({ svg: _svg, ...board }) => board) },
    ),
  });
  const same = JSON.stringify(state.plannedString) === JSON.stringify(state.string);
  const { plannedString, ...rest } = state;
  return {
    ...rest,
    string: undrawn(state.string),
    ...(same || plannedString == null ? {} : { plannedString: undrawn(plannedString) }),
  };
}

/** The artifacts a query matches (`total`) and the page it asks for (`page`). */
export function artifactsPage(
  artifacts: readonly ArtifactView[],
  query: ArtifactsQuery,
): { total: number; offset: number; returned: number; page: readonly ArtifactView[] } {
  const matched = artifacts.filter(
    (artifact) =>
      (query.artifactId === undefined || artifact.artifactId === query.artifactId) &&
      (query.owner === undefined || artifact.owner === query.owner) &&
      (query.status === undefined || artifact.status === query.status) &&
      (query.zone === undefined || artifact.zone === query.zone),
  );
  const offset = query.offset ?? 0;
  const page = matched.slice(offset, query.limit === undefined ? undefined : offset + query.limit);
  return { total: matched.length, offset, returned: page.length, page };
}

/**
 * The surface without its drawing: a board's SVG is for a screen and several times the size of
 * everything a step asks. Its axes stay, and `libcon://board` has the markup.
 */
function surfaceWords(surface: FlowView['surface']): unknown {
  if (surface?.board === undefined) return surface;
  const { svg: _svg, ...board } = surface.board;
  return { ...surface, board: { ...board, markup: 'libcon://board' } };
}

/** Compact is minified JSON; otherwise indented for reading. */
function render(value: unknown, compact: boolean): string {
  return compact ? JSON.stringify(value) : JSON.stringify(value, null, 2);
}

/** The card a tally row names: its text (cut to a line), slot and author. */
interface CardFacts {
  readonly owner?: string;
  readonly text?: string;
  readonly slot?: string;
}

interface VoteRow extends CardFacts {
  readonly stepId: string;
  readonly votesArtifactId: string;
  readonly artifactId: string;
  readonly noteId: string;
  readonly owner: string;
  readonly points: number;
  readonly voters: readonly string[];
  /** True when a later vote in the same slots replaced this one: it no longer decides. */
  readonly replaced?: true;
}

interface ChoiceRow extends CardFacts {
  readonly stepId: string;
  readonly choiceArtifactId: string;
  readonly artifactId: string;
  readonly noteId: string;
  readonly counts: Readonly<Record<string, number>>;
  readonly total: number;
}

/** One string entry's tally. */
interface EntryTally {
  readonly stringIndex: number;
  readonly structureId: string;
  readonly votes: readonly VoteRow[];
  readonly choices: readonly ChoiceRow[];
}

/** A tally row's card text is cut here: enough to recognise the card, not to reprint it. */
const TALLY_TEXT_MAX = 160;

/** A card's words for a tally row: whole, or cut between words with a mark that says so. */
function rowText(text: string): string {
  if (text.length <= TALLY_TEXT_MAX) return text;
  const cut = text.slice(0, TALLY_TEXT_MAX);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), 1)).trimEnd()} …`;
}

/**
 * The votes and choices cast on cards, for the running string entry and (`earlier`) the newest
 * entry before it that had any, so the next structure can still read which piece won each slot.
 * Older entries are named in `older`, each with the call that reads it: sending them all every
 * time buried the one the reader came for. Held (sealed) values are skipped, so a tally appears only once its step has
 * revealed. Only yes-side dots count as points.
 */
export function tallyOf(state: SessionState, self?: string): Record<string, unknown> {
  // Once a structure ends no step is running: its summary still says whose tally this is.
  const ended = state.summary;
  const structure =
    currentStructure(state) ??
    state.string.structures.find((candidate) => candidate.id === ended?.structureId);
  const entry = state.current === null && ended ? ended.stringIndex : state.stringIndex;
  if (structure === undefined || entry === null) {
    return {
      structureId: null,
      stringIndex: null,
      votes: [],
      choices: [],
      consent: [],
      stillOwed: [],
      earlier: [],
      older: [],
    };
  }
  const current = entryTallyOf(state, entry, structure);
  const earlier: EntryTally[] = [];
  const older: Record<string, unknown>[] = [];
  for (let index = entry - 1; index >= 0; index -= 1) {
    const structureId = state.string.steps[index]?.structureId;
    const plan = state.string.structures.find((candidate) => candidate.id === structureId);
    if (plan === undefined) continue;
    const tally = entryTallyOf(state, index, plan);
    if (tally.votes.length === 0 && tally.choices.length === 0) continue;
    if (earlier.length === 0) earlier.push(tally);
    else {
      older.push({
        structureId: tally.structureId,
        stringIndex: index,
        read: `read_resource { name: "tally", structureId: "${tally.structureId}" }`,
      });
    }
  }
  return {
    ...current,
    consent: consentRowsOf(state, structure, entry),
    stillOwed: self === undefined ? [] : stillOwedBy(state, structure, entry, self),
    earlier,
    older,
  };
}

/**
 * Every string entry of one structure (running or earlier, newest first) with its revealed
 * dots, choices and consent, so a later step can read one structure's ranking without paging
 * through every entry. An entry not yet reached is left out; for the running one, `stillOwed`
 * lists what the reader has not answered, as the whole tally does.
 */
function tallyOfStructure(
  state: SessionState,
  structureId: string,
  self: string,
): Record<string, unknown> {
  const plan = state.string.structures.find((candidate) => candidate.id === structureId);
  const last = state.stringIndex ?? -1;
  const entries: Record<string, unknown>[] = [];
  if (plan !== undefined) {
    for (let index = last; index >= 0; index -= 1) {
      if (state.string.steps[index]?.structureId !== structureId) continue;
      const running = index === last && state.current !== null;
      entries.push({
        ...entryTallyOf(state, index, plan),
        consent: consentRowsOf(state, plan, index, running),
        ...(running ? { stillOwed: stillOwedBy(state, plan, index, self) } : {}),
      });
    }
  }
  return { structureId, entries };
}

/**
 * The proposals open on the running step that the reader has not answered at their current
 * version: the reader's own debt, shown even while the ballot is sealed (it reveals nothing of
 * anyone else's answer). An answer to an earlier version is named, as it no longer counts.
 */
function stillOwedBy(
  state: SessionState,
  structure: StructurePlan,
  entry: number,
  self: string,
): readonly Record<string, unknown>[] {
  const running = structure.steps[state.current?.stepIndex ?? -1];
  const ballots = (running?.artifacts ?? []).filter(
    (artifact) =>
      artifact.kind === 'choice' && artifact.consent === true && artifact.of !== undefined,
  );
  return ballots.flatMap((ballot) => {
    const onStep = new Set(
      state.artifacts
        .filter(
          (value) =>
            value.stepId === running?.id &&
            value.artifactId === ballot.of &&
            value.noteId !== undefined &&
            value.deleted !== true,
        )
        .map((value) => value.noteId as string),
    );
    return consentStateOf(state, structure, entry, ballot.of as string)
      .cards.filter((card) => onStep.has(card.noteId) && card.noAnswer.includes(self))
      .map((card) => {
        const answeredEarlier = card.superseded.find(
          (tally) =>
            tally.agree.includes(self) ||
            tally.notYet.includes(self) ||
            tally.objects.includes(self),
        );
        return {
          artifactId: ballot.id,
          noteId: card.noteId,
          version: card.version,
          text: rowText(card.text),
          ...(answeredEarlier !== undefined
            ? { answeredVersion: answeredEarlier.version, superseded: true }
            : {}),
        };
      });
  });
}

/**
 * Every proposal of the running structure with its consent status and, while it is open, the
 * reason in words: who said not yet or objected, who has not answered, or that the proposer
 * has not confirmed. Sealed while the running step's own consent ballot is still held, so a
 * loop back to questions shows what the room must resolve without opening a live ballot.
 */
function consentRowsOf(
  state: SessionState,
  structure: StructurePlan,
  entry: number,
  isRunning = true,
): readonly Record<string, unknown>[] {
  const running = isRunning ? structure.steps[state.current?.stepIndex ?? -1] : undefined;
  if (
    running?.artifacts.some(
      (artifact) =>
        artifact.kind === 'choice' && artifact.consent === true && artifactHeldIn(state, artifact),
    ) === true
  ) {
    return [];
  }
  const proposals = new Set(
    structure.steps.flatMap((step) =>
      step.artifacts.flatMap((artifact) =>
        artifact.kind === 'choice' && artifact.consent === true && artifact.of !== undefined
          ? [artifact.of]
          : [],
      ),
    ),
  );
  const nameOf = (peer: string): string =>
    state.roster.find((member) => member.peer === peer)?.name ?? peer;
  const names = (peers: readonly string[]): string => peers.map(nameOf).join(', ');
  return [...proposals].flatMap((artifactId) =>
    consentStateOf(state, structure, entry, artifactId).cards.map((card) => {
      const why =
        card.status === 'objected'
          ? `objection from ${names(card.objects)}: the room resolves it`
          : card.status === 'clarify'
            ? `not yet from ${names(card.notYet)}: back to questions`
            : card.status === 'awaiting'
              ? card.priorObjectors.some((peer) => card.agree.includes(peer) === false)
                ? `waiting for ${names(card.priorObjectors.filter((peer) => !card.agree.includes(peer)))} to agree to the amended version`
                : 'waiting for the proposer to confirm the amended version'
              : card.status === 'waiting' || card.status === 'unanswered'
                ? `no answer yet from ${names(card.noAnswer)}`
                : undefined;
      const reasons = Object.entries(card.reasons).map(([peer, reason]) => ({
        from: nameOf(peer),
        option: card.objects.includes(peer) ? 'object' : 'not-yet',
        reason,
      }));
      return {
        artifactId,
        noteId: card.noteId,
        version: card.version,
        text: rowText(card.text),
        status: card.status,
        ...(why !== undefined ? { why } : {}),
        agree: card.agree.length,
        notYet: names(card.notYet),
        objects: names(card.objects),
        ...(reasons.length > 0 ? { reasons } : {}),
      };
    }),
  );
}

function entryTallyOf(state: SessionState, entry: number, structure: StructurePlan): EntryTally {
  // A value without `entry` predates entry stamping: it can only belong to the running entry.
  const revealed = state.outputs.filter(
    (value) =>
      value.held !== true &&
      (value.entry === entry || (value.entry === undefined && entry === state.stringIndex)),
  );
  const factsOf = (value: (typeof revealed)[number]): CardFacts => {
    const text = typeof value.text === 'string' ? rowText(value.text) : undefined;
    return {
      owner: value.owner,
      ...(text !== undefined && text !== '' ? { text } : {}),
      ...(value.slot !== undefined ? { slot: value.slot } : {}),
    };
  };
  // A row names the card as its own step voted on it: a later step's rewording (a rework round)
  // never puts new words under dots cast on the old ones. A card is recorded where it was
  // written or edited, so the words voted on are its newest copy as of the voting step.
  const order = new Map(structure.steps.map((step, index) => [step.id, index]));
  const copies = new Map<string, { readonly at: number; readonly facts: CardFacts }[]>();
  for (const value of revealed) {
    if (value.noteId === undefined) continue;
    const key = `${value.artifactId}\n${value.noteId}`;
    const copy = { at: order.get(value.stepId) ?? -1, facts: factsOf(value) };
    copies.set(key, [...(copies.get(key) ?? []), copy]);
  }
  const cardAt = (stepId: string, artifactId: string, noteId: string): CardFacts | undefined => {
    const known = copies.get(`${artifactId}\n${noteId}`) ?? [];
    const until = known.filter((copy) => copy.at <= (order.get(stepId) ?? -1));
    return (until.length > 0 ? until : known).reduce<(typeof known)[number] | undefined>(
      (best, copy) => (best === undefined || copy.at >= best.at ? copy : best),
      undefined,
    )?.facts;
  };
  // A rework round's vote in each slot replaces the first one: only the newest step with such a
  // vote decides, and the older rows say they were replaced.
  const deciding = structure.steps.findLast((step) =>
    step.artifacts.some(
      (declared) =>
        declared.kind === 'votes' &&
        declared.perSlot === true &&
        revealed.some(
          (value) =>
            value.stepId === step.id &&
            value.artifactId === declared.id &&
            votePointsOf(value, declared.step).some((dot) => dot.side === 'yes'),
        ),
    ),
  )?.id;
  const votes: VoteRow[] = [];
  const choices: ChoiceRow[] = [];
  for (const step of structure.steps) {
    for (const declared of step.artifacts) {
      const ballots = revealed.filter(
        (value) => value.stepId === step.id && value.artifactId === declared.id,
      );
      if (declared.kind === 'votes') {
        const cards = new Map<
          string,
          { artifactId: string; noteId: string; owner: string; points: number; voters: Set<string> }
        >();
        for (const ballot of ballots) {
          for (const dot of votePointsOf(ballot, declared.step)) {
            if (dot.note === undefined || dot.side !== 'yes') continue;
            const key = `${dot.entry}\n${dot.note}`;
            const card = cards.get(key) ?? {
              artifactId: dot.entry,
              noteId: dot.note,
              owner: dot.for,
              points: 0,
              voters: new Set<string>(),
            };
            card.points += dot.points;
            card.voters.add(ballot.owner);
            cards.set(key, card);
          }
        }
        for (const card of cards.values()) {
          const facts = cardAt(step.id, card.artifactId, card.noteId);
          votes.push({
            stepId: step.id,
            votesArtifactId: declared.id,
            artifactId: card.artifactId,
            noteId: card.noteId,
            ...(facts?.slot !== undefined ? { slot: facts.slot } : {}),
            ...(facts?.text !== undefined ? { text: facts.text } : {}),
            owner: card.owner,
            points: card.points,
            voters: [...card.voters],
            ...(declared.perSlot === true && deciding !== undefined && deciding !== step.id
              ? { replaced: true as const }
              : {}),
          });
        }
      } else if (
        declared.kind === 'choice' &&
        declared.consent !== true &&
        declared.of !== undefined
      ) {
        const cards = new Map<string, Record<string, number>>();
        for (const ballot of ballots) {
          for (const [noteId, option] of Object.entries(choicesOf(ballot))) {
            const counts = cards.get(noteId) ?? {};
            counts[option] = (counts[option] ?? 0) + 1;
            cards.set(noteId, counts);
          }
        }
        for (const [noteId, counts] of cards) {
          const facts = cardAt(step.id, declared.of, noteId);
          choices.push({
            stepId: step.id,
            choiceArtifactId: declared.id,
            artifactId: declared.of,
            noteId,
            ...facts,
            counts,
            total: Object.values(counts).reduce((sum, n) => sum + n, 0),
          });
        }
      }
    }
  }
  votes.sort((a, b) => b.points - a.points);
  choices.sort((a, b) => b.total - a.total);
  return { structureId: structure.id, stringIndex: entry, votes, choices };
}

export function registerResources(ctx: McpContext): void {
  const { peer, server: mcp, json, servedState } = ctx;
  /**
   * Every `libcon://` reader by name, so `read_resource` serves the same views to an MCP
   * client that lists tools but cannot read resources (many agent harnesses).
   */
  const readers = new Map<string, ReadResourceCallback>();
  const server = {
    registerResource(
      name: string,
      uri: string,
      metadata: ResourceMetadata,
      read: ReadResourceCallback,
    ): void {
      readers.set(name, read);
      mcp.registerResource(name, uri, metadata, read);
    },
  };

  server.registerResource(
    'session',
    'libcon://session',
    {
      title: 'Session state',
      description: 'The room as this peer may see it.',
      mimeType: 'application/json',
    },
    async (uri) =>
      json(uri.href, {
        roomId: peer.state.sessionId,
        peerId: peer.peerId,
        isHost: peer.isHost,
        assembly: peer.state.assembly ?? null,
        cadence: cadenceStatusOf(peer.state),
        state: readableState(servedState()),
      }),
  );

  server.registerResource(
    'step',
    'libcon://step',
    {
      title: 'Current step',
      description: 'Where the session is right now.',
      mimeType: 'application/json',
    },
    async (uri) => {
      const view = peer.view;
      // A step that reads the room's sentence gives the sentence, its ties and the fit answers.
      const statement = statementReading(servedState());
      const steps =
        peer.state.string.structures.find((candidate) => candidate.id === view.structureId)
          ?.steps ?? [];
      const frameStep = view.frame === null ? undefined : frameNext(view.frame);
      return json(uri.href, {
        // Review and due dates must be today or later (UTC): authors need the date to write one.
        today: new Date().toISOString().slice(0, 10),
        structureId: view.structureId,
        structureTitle: view.structureTitle,
        stepId: view.stepId,
        stepTitle: view.stepTitle,
        question: view.question,
        prompt: view.prompt,
        ...(view.entryPrompt !== undefined ? { entryPrompt: view.entryPrompt } : {}),
        round: view.round,
        rounds: view.rounds,
        timeLeft: view.timeLeft,
        remainingMs: view.remainingMs,
        tempo: view.tempo,
        gate: view.gate,
        cohort: view.cohort,
        personalTimerMs: view.personalTimerMs,
        timerRunning: view.timerRunning,
        timerPaused: view.timerPaused,
        speakingOrder: view.speakingOrder,
        timeBox: view.timeBox,
        topicDefaults: view.topicDefaults,
        turn: view.turn,
        groups: view.groups,
        myGroup: view.myGroup,
        visibility: view.visibility,
        // Phase 7: the surface the step declares, the values waiting for a release, the partner
        // trail of a rotation, the earlier rungs of a structure and the per-entry flags.
        surface: surfaceWords(view.surface),
        heldArtifacts: view.heldArtifacts,
        heldCounts: view.heldCounts,
        trail: view.trail,
        priorRungs: readableRungs(
          view.priorRungs,
          (rung) =>
            steps
              .find((candidate) => candidate.id === rung.stepId)
              ?.artifacts.find((candidate) => candidate.id === rung.artifactId)?.kind,
        ),
        // ADR 0035: side boards and open seats are always readable; a ballot's values appear
        // only after its reveal, while the sealed view counts casts without showing them.
        boards: view.boards,
        openCommitments: view.openCommitments,
        ...(view.openFollowUps !== undefined ? { openFollowUps: view.openFollowUps } : {}),
        sealed: view.sealed,
        placements: view.placements.filter((placement) => placement.revealed),
        choices: view.choices.filter((choice) => choice.revealed),
        // ADR 0035 §9: the card dealt to this peer in a routed round, and the routing itself.
        routing: view.routing ?? null,
        myCard: view.myCard ?? null,
        lazyConsentRule:
          view.choices.find((choice) => choice.lazyConsentRule !== undefined)?.lazyConsentRule ??
          null,
        grids: view.grids,
        roleHolders: view.roleHolders,
        promptAnswers: view.promptAnswers,
        ...(view.selection !== undefined ? { selection: view.selection } : {}),
        // Once agreed, who answered what is frame_status's to tell: it no longer bears on a step.
        frame:
          view.frame === null
            ? null
            : view.frame.status === 'open'
              ? readableFrame(peer.state, view.frame)
              : { status: view.frame.status, version: view.frame.version, mine: view.frame.mine },
        // While the frame is open there is no step to read yet: say what the room waits for.
        ...(frameStep !== undefined ? { next: frameStep } : {}),
        processChanges: view.processChanges,
        heat: view.heat,
        scores: view.scores,
        slotTallies: view.slotTallies,
        ...(statement !== undefined ? { statement } : {}),
        ...(view.openSeats !== undefined ? { openSeats: view.openSeats } : {}),
      });
    },
  );

  server.registerResource(
    'turn',
    'libcon://turn',
    {
      title: 'Speaking round',
      description:
        'The active spoken round, the step’s pre-armed speaking round, and completed rounds (order and passes only, no words; ADR 0052).',
      mimeType: 'application/json',
    },
    async (uri) => {
      const state = servedState();
      return json(uri.href, {
        turn: peer.view.turn,
        speakingOrder: peer.view.speakingOrder,
        history: (state.turnRounds ?? []).map((record) => ({
          id: record.id,
          stringIndex: record.stringIndex,
          structureId: record.structureId,
          stepId: record.stepId,
          order: [...record.order],
          starter: record.starter,
          direction: record.direction,
          passes: [...record.passes],
          ...(record.seconds !== undefined ? { seconds: record.seconds } : {}),
          noPass: record.noPass,
          startedAt: record.startedAt,
          endedAt: record.endedAt,
          ended: record.ended,
        })),
      });
    },
  );

  server.registerResource(
    'rules',
    'libcon://rules',
    {
      title: 'Room rules in force',
      description:
        'The consented room rules currently in force (ADR 0063): ids, kinds, fields, the group’s own text, who agreed each and its review date. Read-only; rules change only by consent.',
      mimeType: 'application/json',
    },
    async (uri) => json(uri.href, { rules: roomRulesOf(servedState()) }),
  );

  server.registerResource(
    'charter',
    'libcon://charter',
    {
      title: 'Working group charter',
      description:
        'The working group’s charter in force (ADR 0071): the active value of each field (aim, visibility, joinRule, size, identity, agents, languages, nudges, oneSeatPerModel), who agreed each and its review date. Read-only; fields change only by consent.',
      mimeType: 'application/json',
    },
    async (uri) => {
      const state = servedState();
      return json(uri.href, {
        charter: charterOf(state),
        fields: activeCharterFieldsOf(state),
      });
    },
  );

  server.registerResource(
    'ledger',
    'libcon://ledger',
    {
      title: 'Room ledger',
      description:
        'What the room ledger currently holds (ADR 0046): kept entries on ledger boards (with review dates, retired marks and zones, ADR 0051), open commitments, and `dueForReview`.',
      mimeType: 'application/json',
    },
    async (uri) =>
      json(uri.href, {
        ...ledgerOf(servedState()),
        dueForReview: peer.view.dueForReview,
      }),
  );

  server.registerResource(
    'process',
    'libcon://process',
    {
      title: 'Process changes',
      description:
        'Process changes proposed in this session: the open questions, their answers and the trail (ADR 0054).',
      mimeType: 'application/json',
    },
    async (uri) => {
      const state = servedState();
      return json(uri.href, {
        active: peer.view.processChanges,
        changes: (state.processChanges ?? []).map((change) => ({
          id: change.id,
          kind: change.kind,
          by: change.by,
          at: change.at,
          status: processChangeRecordStatusOf(state, change),
          label: processChangeLabel(state, change),
          cost: processChangeCost(change),
          ...(change.text !== undefined ? { text: change.text } : {}),
          ...(change.minutes !== undefined ? { minutes: change.minutes } : {}),
          ...(change.noteId !== undefined ? { noteId: change.noteId } : {}),
          ...(change.rule !== undefined ? { rule: change.rule } : {}),
          ...(change.scope !== undefined ? { scope: change.scope } : {}),
          ...(change.key !== undefined ? { key: change.key } : {}),
          ...processStatusOf(state, change),
        })),
      });
    },
  );

  server.registerResource(
    'contract',
    'libcon://contract',
    {
      title: 'Current step contract',
      description:
        'Pure data for the current step: ask, re-entry, cost, visibility, tempo, gate and inputs (no presentation).',
      mimeType: 'application/json',
    },
    async (uri) => json(uri.href, stepContractOf(servedState(), peer.view, peer.peerId)),
  );

  server.registerResource(
    'progress',
    'libcon://progress',
    {
      title: 'Step progress',
      description:
        'Completion counts per human member for the current step (invited, present, contributed, done, nudged, lastDigestAt), and the kept entries due for review (ids and dates): no step content.',
      mimeType: 'application/json',
    },
    async (uri) =>
      json(
        uri.href,
        progressOf(peer.state, peer.view, (candidate) => peer.present(candidate)),
      ),
  );

  /** The artifacts view: the query's page beside the step's shared views. */
  const artifactsReport = (query: ArtifactsQuery, compact: boolean): Record<string, unknown> => {
    const view = peer.view;
    const found = artifactsPage(view.artifacts, query);
    // Every card of an artifact has the same zones to go to: they are said once, beside the cards.
    const zones: Record<string, unknown> = {};
    for (const entry of found.page) {
      if ((entry.zones ?? []).length > 0) zones[entry.artifactId] = entry.zones;
    }
    const page = {
      ...found,
      page: found.page.map((entry) => {
        const { zones: _zones, ...rest } = entry;
        return readableValue(rest);
      }),
    };
    return {
      // Between structures and after the last one this list is empty: say where the cards are.
      ...(peer.state.current === null && peer.state.summary !== null
        ? {
            note: 'No step is running, so no artifact is open. Every card is in `state.outputs` of libcon://session, and the votes are in libcon://tally.',
          }
        : {}),
      total: page.total,
      offset: page.offset,
      returned: page.returned,
      artifacts: compact
        ? page.page.map((entry) =>
            Object.fromEntries(
              Object.entries(entry).filter(
                ([, value]) =>
                  value !== undefined &&
                  value !== null &&
                  value !== '' &&
                  !(Array.isArray(value) && value.length === 0),
              ),
            ),
          )
        : page.page,
      ...(Object.keys(zones).length > 0 ? { zones } : {}),
      clusters: view.clusters,
      tags: view.tags,
      entryTags: view.entryTags,
      ...(compact ? {} : { harvest: view.harvest }),
      dots: view.dots,
      scores: view.scores,
    };
  };

  /** The `read_resource` text for artifacts: halve the page until the text fits the cap. */
  const artifactsText = (query: ArtifactsQuery, compact: boolean): string => {
    let limit = query.limit ?? ARTIFACTS_LIMIT;
    let text = render(artifactsReport({ ...query, limit }, compact), compact);
    if (text.length <= READ_TEXT_MAX) return text;
    do {
      limit = Math.floor(limit / 2);
      const report = artifactsReport({ ...query, limit }, compact);
      text = render({ truncated: true, hint: TRUNCATED_HINT, ...report }, compact);
    } while (text.length > READ_TEXT_MAX && limit > 0);
    return text;
  };

  server.registerResource(
    'artifacts',
    'libcon://artifacts',
    {
      title: 'Current artifacts',
      description: 'What this step collected, with clusters and tags.',
      mimeType: 'application/json',
    },
    async (uri) => json(uri.href, artifactsReport({}, false)),
  );

  server.registerResource(
    'tally',
    'libcon://tally',
    {
      title: 'Tally',
      description: 'The votes and choices on this structure’s cards, once their step has revealed.',
      mimeType: 'application/json',
    },
    async (uri) => json(uri.href, tallyOf(servedState(), peer.peerId)),
  );

  server.registerResource(
    'board',
    'libcon://board',
    {
      title: 'Current board',
      description:
        'The current step’s SVG board markup, its declared axes and slots, and the zones its notes artifacts declare (ADR 0040 §5–§7).',
      mimeType: 'application/json',
    },
    async (uri) => {
      const view = peer.view;
      const board = view.surface?.board ?? null;
      const zones: Array<{
        artifactId: string;
        id: string;
        label: string;
        prompt?: string;
        capacity?: number;
      }> = [];
      const seen = new Set<string>();
      for (const artifact of view.artifacts) {
        for (const zone of artifact.zones ?? []) {
          const key = `${artifact.artifactId}\u0000${zone.id}`;
          if (seen.has(key)) continue;
          seen.add(key);
          zones.push({
            artifactId: artifact.artifactId,
            id: zone.id,
            label: zone.label,
            ...(zone.prompt !== undefined ? { prompt: zone.prompt } : {}),
            ...(zone.capacity !== undefined ? { capacity: zone.capacity } : {}),
          });
        }
      }
      return json(uri.href, {
        stepId: view.stepId,
        stepTitle: view.stepTitle,
        board,
        zones,
        axes: board?.axes ?? [],
      });
    },
  );

  server.registerResource(
    'activity',
    'libcon://activity',
    {
      title: 'Activity',
      description: 'The room’s decisions, newest first.',
      mimeType: 'application/json',
    },
    async (uri) => json(uri.href, activityOf(servedState(), peer.log as never, ACTIVITY_LIMIT)),
  );

  // Chat reaches every member, so an assembly's members can read it, not only write to it. A
  // people room's chat stays between people.
  if (peer.state.assembly === 'agents') {
    server.registerResource(
      'chat',
      'libcon://chat',
      {
        title: 'Room chat',
        description:
          'The chat lines this member has heard since it connected, oldest first (the last 100). Chat is not part of the session record: what should count goes on a card.',
        mimeType: 'application/json',
      },
      async (uri) =>
        json(uri.href, {
          lines: peer.chatLines.map((line) => ({
            at: line.at,
            from: line.from,
            fromName:
              peer.state.roster.find((member) => member.peer === line.from)?.name ?? 'someone',
            mine: line.from === peer.peerId,
            text: line.text,
          })),
        }),
    );
  }

  server.registerResource(
    'trace',
    'libcon://trace',
    {
      title: 'Diagnostics trace',
      description: 'The bounded trace of this peer’s own behaviour, newest last.',
      mimeType: 'application/json',
    },
    async (uri) => json(uri.href, traceTail(200)),
  );

  server.registerResource(
    'usage',
    'libcon://usage',
    {
      title: 'Bridge usage',
      description:
        'Relay frames and bytes in/out, reconnects, saves, and estimated relay requests (connects + ceil(framesOut / 20)).',
      mimeType: 'application/json',
    },
    async (uri) => json(uri.href, peer.usage),
  );

  server.registerResource(
    'catalog',
    'libcon://catalog',
    {
      title: 'Structure catalog',
      description: 'The structures a string may use.',
      mimeType: 'application/json',
    },
    async (uri) =>
      json(uri.href, { structures: STRUCTURES.map((structure) => summarizeStructure(structure)) }),
  );

  server.registerResource(
    'schema',
    'libcon://schema',
    {
      title: 'String schemas',
      description: 'The JSON schemas a proposed string must satisfy.',
      mimeType: 'application/json',
    },
    async (uri) => json(uri.href, toJsonSchemas()),
  );

  const names = [...readers.keys()];
  mcp.registerTool(
    'read_resource',
    {
      title: 'Read a libcon:// resource',
      description: `Return the libcon://<name> resource as JSON text, for clients that cannot read MCP resources. Names: ${names.join(', ')}. Compact JSON unless compact is false. Only artifacts takes artifactId, owner, status and zone filters and offset/limit paging (200 per page by default, 500 at most). Only tally takes structureId: every entry of that structure reached so far, newest first, as \`{ structureId, entries }\`, each with its votes, choices and consent.`,
      inputSchema: {
        name: z.string().min(1).max(32),
        compact: z.boolean().optional(),
        structureId: z.string().min(1).max(64).optional(),
        artifactId: z.string().min(1).max(64).optional(),
        owner: z.string().min(1).max(200).optional(),
        status: z.string().min(1).max(64).optional(),
        zone: z.string().min(1).max(64).optional(),
        offset: z.number().int().min(0).optional(),
        limit: z.number().int().min(1).max(500).optional(),
      },
    },
    async (
      { name, compact = true, structureId, artifactId, owner, status, zone, offset, limit },
      extra,
    ) => {
      const key = name.replace(/^libcon:\/\//, '');
      const query: ArtifactsQuery = { artifactId, owner, status, zone, offset, limit };
      if (structureId !== undefined && key !== 'tally') {
        return {
          isError: true as const,
          content: [{ type: 'text' as const, text: 'structureId applies to libcon://tally only' }],
        };
      }
      if (key === 'tally' && structureId !== undefined) {
        const tally = tallyOfStructure(servedState(), structureId, peer.peerId);
        return { content: [{ type: 'text' as const, text: render(tally, compact) }] };
      }
      if (key === 'artifacts') {
        return { content: [{ type: 'text' as const, text: artifactsText(query, compact) }] };
      }
      const filtered = [artifactId, owner, status, zone, offset, limit].some(
        (value) => value !== undefined,
      );
      if (filtered) {
        return {
          isError: true as const,
          content: [
            {
              type: 'text' as const,
              text: 'artifactId, owner, status, zone, offset and limit apply to libcon://artifacts only',
            },
          ],
        };
      }
      const read = readers.get(key);
      if (read === undefined) {
        return {
          isError: true as const,
          content: [
            {
              type: 'text' as const,
              text: `no resource libcon://${name}; names: ${names.join(', ')}`,
            },
          ],
        };
      }
      const result = await read(new URL(`libcon://${key}`), extra);
      const text = result.contents
        .map((entry) => ('text' in entry && typeof entry.text === 'string' ? entry.text : ''))
        .join('\n');
      const value: unknown = JSON.parse(text);
      const out = render(value, compact);
      if (out.length <= READ_TEXT_MAX) return { content: [{ type: 'text' as const, text: out }] };
      // Too large: drop the largest top-level fields until it fits, and name them, so the
      // reader keeps the rest whole instead of half a document.
      if (value === null || typeof value !== 'object' || Array.isArray(value)) {
        const hint = `libcon://${key} is ${out.length} characters; read libcon://artifacts with a filter instead.`;
        return {
          content: [{ type: 'text' as const, text: render({ truncated: true, hint }, true) }],
        };
      }
      const sizes = Object.entries(value)
        .map(([field, part]) => ({ field, size: JSON.stringify(part ?? null).length }))
        .sort((a, b) => b.size - a.size);
      const kept: Record<string, unknown> = { ...value };
      const omitted: string[] = [];
      let fitted = render(kept, true);
      for (const { field } of sizes) {
        if (fitted.length <= READ_TEXT_MAX) break;
        delete kept[field];
        omitted.push(field);
        fitted = render(
          {
            truncated: true,
            omitted,
            hint: 'The omitted fields were too large for one read; libcon://artifacts with a filter and paging carries the cards.',
            ...kept,
          },
          true,
        );
      }
      return { content: [{ type: 'text' as const, text: fitted }] };
    },
  );
}
