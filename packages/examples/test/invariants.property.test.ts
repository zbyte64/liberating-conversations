/**
 * Property test for the LS-string data invariants: a random string (the same generator the
 * browser fuzzer uses, in `src/fuzz.ts`), a random roster, and random commands built with
 * `@libcon/engine`'s `build.*` per step's artifacts, applied through the real `SessionHost`.
 * Every viewer's `projectView` is projected at every state and checked with
 * `invariantViolations`; the run must always be able to advance and must reach the closing
 * summary.
 *
 * Reproducing a failure: fast-check prints the failing seed as the counterexample (the
 * property takes one integer seed) and its shrink path. Replay exactly that seed with:
 *
 *   INVARIANT_SEED=<seed> pnpm vitest run packages/examples/test/invariants.property.test.ts
 *
 * `INVARIANT_RUNS=<n>` runs more seeds (default 25; each seed is deterministic). Refused
 * commands are expected (random gestures may not apply) and counted in the run summary.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { projectView } from '@libcon/agent-peer';
import {
  DEFAULT_MEMBER_CAPABILITIES,
  HOST_CAPABILITIES,
  PAGE,
  SessionHost,
  build,
  consentEligiblePeers,
  currentStep,
  encodeMark,
  fixedClock,
  roleHoldersOf,
  routedTo,
  routingOrder,
  scoreLevels,
  type Artifact,
  type ArtifactPlan,
  type Command,
  type ScoreScale,
  type SessionState,
  type StepPlan,
  type StructurePlan,
} from '@libcon/engine';

import {
  invariantViolations,
  nextAdvanceCommand,
  transitionViolation,
  type ViewerProjection,
} from '../src/invariants.js';
import {
  Rng,
  randomName,
  randomStringScript,
  randomText,
  stringPlanFromScript,
} from '../src/fuzz.js';

const RUNS = Math.max(1, Number(process.env['INVARIANT_RUNS'] ?? 25));
const FIXED_SEED = process.env['INVARIANT_SEED'];
const NOW = 0;
const EXPANSION_OPTIONS = ['agree', 'not-yet', 'object', null] as const;

function stateStructure(state: SessionState): StructurePlan | undefined {
  if (state.current === null) return undefined;
  return state.string.structures.find((candidate) => candidate.id === state.current?.structureId);
}

function positionKey(state: SessionState): string {
  const current = state.current;
  const summary = state.summary;
  return JSON.stringify([
    state.stringIndex,
    current?.structureId ?? null,
    current?.stepIndex ?? null,
    state.stepRound ?? state.timer?.round ?? 1,
    summary?.stringIndex ?? null,
    summary?.structureId ?? null,
    state.stopped,
  ]);
}

function projectionsOf(state: SessionState): ViewerProjection[] {
  return state.roster.map((member) => ({
    peer: member.peer,
    view: projectView(state, { peer: member.peer, now: NOW, hostOffset: 0, log: [] }),
  }));
}

function fail(seed: number, message: string): never {
  throw new Error(`seed ${seed}: ${message}`);
}

function checkState(seed: number, state: SessionState, ignoreText: readonly string[]): void {
  const violations = invariantViolations(state, projectionsOf(state), { ignoreText });
  if (violations.length > 0) {
    fail(
      seed,
      `invariant failure at ${positionKey(state)}:\n${violations
        .map(
          (violation) =>
            `  [${violation.check}]${violation.peer ? ` (${violation.peer})` : ''} ${violation.message}`,
        )
        .join('\n')}`,
    );
  }
}

function liveCardsOf(state: SessionState, stepId: string, artifactId: string): Artifact[] {
  return state.artifacts.filter(
    (value) =>
      value.stepId === stepId &&
      value.artifactId === artifactId &&
      value.deleted !== true &&
      value.noteId !== undefined,
  );
}

function allowedActors(
  artifact: ArtifactPlan,
  state: SessionState,
  step: StepPlan,
  actors: readonly string[],
  facilitator: string,
): readonly string[] {
  if (artifact.writer === 'facilitator') return [facilitator];
  if (artifact.writer === 'role') {
    const holders = roleHoldersOf(state, step);
    return holders.length > 0 ? holders : [];
  }
  return actors;
}

function scoreValue(rng: Rng, scale: ScoreScale | undefined): number | 'red' | 'amber' | 'green' {
  return rng.pick(scoreLevels(scale ?? '1-5'));
}

function randomDate(rng: Rng): string {
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `202${rng.int(6, 9)}-${pad(rng.int(1, 12))}-${pad(rng.int(1, 28))}`;
}

interface StepRun {
  refused: number;
  accepted: number;
  moved: boolean;
}

function runStepCommands(
  seed: number,
  host: SessionHost,
  rng: Rng,
  facilitator: string,
  actors: readonly string[],
  ignoreText: string[],
): StepRun {
  const step = currentStep(host.state);
  if (step === undefined) return { refused: 0, accepted: 0, moved: false };
  const structure = stateStructure(host.state);
  if (structure === undefined) return { refused: 0, accepted: 0, moved: false };
  let refused = 0;
  let accepted = 0;
  const startPosition = positionKey(host.state);
  const moved = (): boolean => positionKey(host.state) !== startPosition;

  const tryCommand = (by: string, command: Command): boolean => {
    const before = host.state;
    const result = host.run(by, command);
    if (!result.accepted) {
      refused += 1;
      return false;
    }
    const after = host.state;
    if (positionKey(after) !== positionKey(before)) {
      const broken = transitionViolation(before, after);
      if (broken !== undefined) fail(seed, `bad transition: ${broken}`);
    }
    accepted += 1;
    checkState(seed, after, ignoreText);
    return true;
  };

  const noteText = (max = 160): string => {
    const text = randomText(rng, { nonBlank: true, max });
    ignoreText.push(text);
    return text;
  };

  // Post the material first, so votes/choices/placements/scores have cards to act on.
  for (const artifact of rng.shuffle(step.artifacts)) {
    if (moved()) return { refused, accepted, moved: true };
    if (artifact.readOnly === true || artifact.kind === 'none') continue;
    if (
      artifact.writer === 'facilitator' &&
      host.state.artifacts.some(
        (value) => value.artifactId === artifact.id && value.deleted !== true,
      )
    ) {
      // The facilitator's framing card is set up once and then carried; re-posting it would
      // add a stray copy beside the carried one.
      continue;
    }
    const allowed = rng.shuffle(allowedActors(artifact, host.state, step, actors, facilitator));
    if (allowed.length === 0) continue;
    switch (artifact.kind) {
      case 'notes': {
        for (const by of allowed) {
          if (moved()) return { refused, accepted, moved: true };
          if (!rng.chance(0.8)) continue;
          const text = noteText();
          const command: Record<string, unknown> = {
            type: 'postNote',
            artifactId: artifact.id,
            text,
          };
          if (artifact.slots !== undefined && artifact.slots.length > 0) {
            command['slot'] = rng.pick(artifact.slots).id;
          }
          if (artifact.zones !== undefined && artifact.zones.length > 0 && rng.chance(0.6)) {
            command['zone'] = rng.pick(artifact.zones).id;
          }
          if (artifact.attachTo !== undefined) {
            const targets = liveCardsOf(host.state, step.id, artifact.attachTo);
            if (targets.length > 0 && (artifact.attachTo !== artifact.id || rng.chance(0.5))) {
              const target = rng.pick(targets);
              if (target.noteId !== undefined) command['attachedTo'] = target.noteId;
            }
          }
          if (artifact.review === true && rng.chance(0.4)) command['review'] = randomDate(rng);
          if (artifact.driver === true && rng.chance(0.4)) command['driver'] = noteText(120);
          if (artifact.rules !== undefined && rng.chance(0.4)) {
            command['rule'] = rng.pick(artifact.rules);
          }
          tryCommand(by, command as unknown as Command);
        }
        break;
      }
      case 'list': {
        for (const by of allowed) {
          if (moved()) return { refused, accepted, moved: true };
          if (!rng.chance(0.6)) continue;
          const entries = Array.from({ length: rng.int(1, 3) }, () => noteText(100));
          tryCommand(by, { type: 'postNote', artifactId: artifact.id, list: entries });
        }
        break;
      }
      case 'commitment': {
        for (const by of allowed) {
          if (moved()) return { refused, accepted, moved: true };
          if (!rng.chance(0.7)) continue;
          const text = noteText(200);
          tryCommand(by, {
            type: 'postNote',
            artifactId: artifact.id,
            text,
            ...(artifact.due === true && rng.chance(0.5) ? { due: randomDate(rng) } : {}),
          });
        }
        break;
      }
      case 'position': {
        const axes = artifact.axes ?? [];
        if (axes.length === 0) break;
        for (const by of allowed) {
          if (moved()) return { refused, accepted, moved: true };
          if (!rng.chance(0.7)) continue;
          for (const axis of axes) {
            if (moved()) return { refused, accepted, moved: true };
            tryCommand(by, build.setPosition(artifact.id, axis, rng.next()));
          }
        }
        break;
      }
      case 'drawing': {
        for (const by of allowed) {
          if (moved()) return { refused, accepted, moved: true };
          if (!rng.chance(0.7)) continue;
          const mark = rng.chance(0.5)
            ? {
                kind: 'stroke' as const,
                colour: rng.int(0, 5),
                size: rng.int(1, 4),
                pressure: false,
                points: Array.from({ length: rng.int(2, 5) }, () => ({
                  x: rng.int(0, PAGE.width),
                  y: rng.int(0, PAGE.height),
                })),
              }
            : {
                kind: 'stamp' as const,
                colour: rng.int(0, 5),
                symbol: rng.pick([
                  'circle',
                  'rectangle',
                  'triangle',
                  'spiral',
                  'star-person',
                ] as const),
                x: rng.int(0, PAGE.width),
                y: rng.int(0, PAGE.height),
                size: rng.int(30, 400),
              };
          tryCommand(by, build.draw(artifact.id, encodeMark(mark)));
        }
        break;
      }
      case 'score': {
        if (artifact.questions !== undefined) {
          for (const by of allowed) {
            if (moved()) return { refused, accepted, moved: true };
            if (!rng.chance(0.7)) continue;
            for (const question of artifact.questions) {
              if (!rng.chance(0.7)) continue;
              tryCommand(
                by,
                build.score({
                  artifactId: artifact.id,
                  question: question.id,
                  value: scoreValue(rng, artifact.scale),
                }),
              );
            }
          }
        }
        break;
      }
      default:
        break;
    }
  }

  // Commands that act on the cards the step now holds.
  for (const artifact of rng.shuffle(step.artifacts)) {
    if (moved()) return { refused, accepted, moved: true };
    if (artifact.readOnly === true) continue;
    const allowed = rng.shuffle(allowedActors(artifact, host.state, step, actors, facilitator));
    if (allowed.length === 0) continue;
    switch (artifact.kind) {
      case 'votes': {
        const targets = host.state.artifacts.filter(
          (value) =>
            value.stepId === step.id &&
            value.deleted !== true &&
            step.artifacts.some(
              (declared) =>
                declared.id === value.artifactId &&
                (declared.kind === 'notes' || declared.kind === 'list'),
            ),
        );
        if (targets.length === 0) break;
        for (const by of allowed) {
          if (moved()) return { refused, accepted, moved: true };
          if (!rng.chance(0.6)) continue;
          const target = rng.pick(targets);
          tryCommand(
            by,
            build.vote({
              artifactId: artifact.id,
              forOwner: target.owner,
              forId: target.artifactId,
              ...(target.noteId !== undefined ? { noteFor: target.noteId } : {}),
            }),
          );
        }
        break;
      }
      case 'choice': {
        const options =
          artifact.options !== undefined
            ? artifact.options.map((option) => option.id)
            : ['agree', 'not-yet', 'object'];
        const cards = liveCardsOf(host.state, step.id, artifact.of ?? '');
        if (cards.length === 0) break;
        for (const by of allowed) {
          if (moved()) return { refused, accepted, moved: true };
          if (!rng.chance(0.7)) continue;
          const card = rng.pick(cards);
          if (card.noteId === undefined) continue;
          tryCommand(by, build.choose(artifact.id, card.noteId, rng.pick(options)));
        }
        break;
      }
      case 'placement': {
        const axes = artifact.axes ?? [];
        const cards = liveCardsOf(host.state, step.id, artifact.of ?? '');
        if (axes.length === 0 || cards.length === 0) break;
        for (const by of allowed) {
          if (moved()) return { refused, accepted, moved: true };
          if (!rng.chance(0.7)) continue;
          const card = rng.pick(cards);
          if (card.noteId === undefined) continue;
          const values = Object.fromEntries(axes.map((axis) => [axis, rng.next()]));
          tryCommand(by, build.placeCard(artifact.id, card.noteId, values));
        }
        break;
      }
      case 'score': {
        if (artifact.of === undefined) break;
        const cards = liveCardsOf(host.state, step.id, artifact.of);
        const criteria = artifact.criteria ?? [];
        if (cards.length === 0 || criteria.length === 0) break;
        for (const by of allowed) {
          if (moved()) return { refused, accepted, moved: true };
          if (!rng.chance(0.7)) continue;
          const card = rng.pick(cards);
          if (card.noteId === undefined) continue;
          const criterion = rng.pick(criteria);
          tryCommand(
            by,
            build.score({
              artifactId: artifact.id,
              noteId: card.noteId,
              criterion: criterion.id,
              value: scoreValue(rng, artifact.scale),
            }),
          );
        }
        break;
      }
      case 'rating': {
        const routing = step.routing;
        if (routing === undefined || routing.of !== artifact.of) break;
        const routed = liveCardsOf(host.state, step.id, routing.of).flatMap((value) =>
          value.noteId === undefined ? [] : [{ noteId: value.noteId, owner: value.owner }],
        );
        if (routed.length === 0) break;
        const order = routingOrder(routed);
        for (const by of allowed) {
          if (moved()) return { refused, accepted, moved: true };
          if (!rng.chance(0.6)) continue;
          const assigned = routedTo(order, routing.round, by, routing.deal ?? 'rotate');
          if (assigned === null || assigned === undefined) continue;
          tryCommand(
            by,
            build.rate({ artifactId: artifact.id, noteId: assigned.noteId, score: rng.int(1, 5) }),
          );
        }
        break;
      }
      case 'links': {
        const cards = liveCardsOf(host.state, step.id, artifact.between ?? '');
        if (cards.length < 2) break;
        const relations = artifact.relations ?? [];
        if (relations.length === 0) break;
        for (const by of allowed) {
          if (moved()) return { refused, accepted, moved: true };
          if (!rng.chance(0.5)) continue;
          const from = rng.pick(cards);
          const to = rng.pick(cards.filter((card) => card !== from));
          if (from.noteId === undefined || to.noteId === undefined) continue;
          tryCommand(by, build.link(artifact.id, from.noteId, to.noteId, rng.pick(relations)));
        }
        break;
      }
      case 'grid': {
        const grid = artifact.grid;
        if (grid === undefined) break;
        for (const by of allowed) {
          if (moved()) return { refused, accepted, moved: true };
          if (!rng.chance(0.7)) continue;
          let row: string;
          if (grid.rows.kind === 'people') {
            if (grid.write === 'own-row') row = '@self';
            else if (grid.write === 'others-rows') {
              const others = actors.filter((peer) => peer !== by);
              if (others.length === 0) continue;
              row = rng.pick(others);
            } else {
              row = rng.chance(0.5) ? '@self' : rng.pick(actors);
            }
          } else if (grid.rows.kind === 'labels') {
            row = rng.pick(grid.rows.labels).id;
          } else {
            const cards = liveCardsOf(host.state, step.id, grid.rows.of);
            if (cards.length === 0) continue;
            const card = rng.pick(cards);
            if (card.noteId === undefined) continue;
            row = card.noteId;
          }
          const column = rng.pick(grid.columns);
          let value: boolean | number | string | null;
          switch (column.cell) {
            case 'tick':
              value = rng.chance(0.6);
              break;
            case 'text':
              value = noteText(80);
              break;
            case 'score': {
              const scale = grid.scale;
              value =
                typeof scale === 'object' && scale !== null && 'min' in scale
                  ? rng.int(scale.min, scale.max)
                  : rng.int(1, 5);
              break;
            }
            case 'person':
              value = rng.pick(actors);
              break;
          }
          tryCommand(by, build.setCell(artifact.id, row, column.id, value));
        }
        break;
      }
      case 'commitment': {
        if (artifact.joinable !== true) break;
        const commitments = host.state.artifacts.filter(
          (value) =>
            value.stepId === step.id && value.artifactId === artifact.id && value.deleted !== true,
        );
        if (commitments.length === 0) break;
        for (const by of allowed) {
          if (moved()) return { refused, accepted, moved: true };
          if (!rng.chance(0.4)) continue;
          const target = rng.pick(commitments);
          if (target.owner === by && commitments.length === 1) continue;
          tryCommand(
            by,
            build.joinCommitment({
              artifactId: artifact.id,
              owner: target.owner,
              join: rng.chance(0.7),
            }),
          );
        }
        break;
      }
      default:
        break;
    }
  }

  // Small facilitator gestures: release a held wall, take an open seat, name a spotlight.
  if (moved()) return { refused, accepted, moved: true };
  for (const artifact of step.artifacts) {
    if (moved()) return { refused, accepted, moved: true };
    if (artifact.held === true && rng.chance(0.5)) {
      tryCommand(facilitator, build.release(artifact.id, step.id));
    }
  }
  if (step.roles?.pick === 'open' && rng.chance(0.7)) {
    tryCommand(rng.pick(actors), build.takeSeat());
  }
  if (
    step.roles?.pick === 'chosen' &&
    step.roles.round === 0 &&
    rng.chance(0.5) &&
    actors.length > 0
  ) {
    const client = rng.pick(actors);
    const consultants = rng
      .shuffle(actors.filter((peer) => peer !== client))
      .slice(0, rng.int(0, Math.max(0, actors.length - 1)));
    tryCommand(facilitator, build.spotlight(rng.int(1, 2), { client, consultants }));
  }
  const promptTargets = [
    'step',
    ...host.state.artifacts.flatMap((value) =>
      value.noteId !== undefined ? [`note:${value.noteId}`] : [],
    ),
  ];
  if (rng.chance(0.4)) {
    tryCommand(
      rng.pick(actors),
      build.answerPrompt(
        rng.pick(promptTargets),
        rng.pick(['agree', 'unsure', 'disagree', 'heart', null]),
      ),
    );
  }

  // Mutations on cards this person already wrote: edit, recolour, move, mark or tear off.
  if (moved()) return { refused, accepted, moved: true };
  for (const by of rng.shuffle(actors)) {
    if (moved()) return { refused, accepted, moved: true };
    const own = host.state.artifacts.filter(
      (value) =>
        value.stepId === step.id &&
        value.owner === by &&
        value.noteId !== undefined &&
        value.deleted !== true,
    );
    if (own.length === 0 || !rng.chance(0.8)) continue;
    const card = rng.pick(own);
    if (card.noteId === undefined) continue;
    const artifact = step.artifacts.find((candidate) => candidate.id === card.artifactId);
    switch (
      rng.weighted([
        ['edit', 3],
        ['color', 2],
        ['move', 2],
        ['mark', artifact?.statuses !== undefined ? 2 : 0],
        ['topic', artifact?.topic === true ? 2 : 0],
        ['delete', 1],
      ])
    ) {
      case 'edit': {
        const text = noteText();
        tryCommand(by, build.editNote(card.artifactId, card.noteId, text));
        break;
      }
      case 'color':
        tryCommand(
          by,
          build.colorNote(card.artifactId, card.noteId, rng.pick([0, 1, 2, 3, 4, 5, null])),
        );
        break;
      case 'move': {
        const zone =
          artifact?.zones !== undefined && artifact.zones.length > 0 && rng.chance(0.5)
            ? rng.pick(artifact.zones).id
            : undefined;
        tryCommand(by, build.moveNote(card.artifactId, card.noteId, rng.next(), rng.next(), zone));
        break;
      }
      case 'mark': {
        const statuses = artifact?.statuses ?? [];
        if (statuses.length === 0) break;
        tryCommand(
          by,
          build.markNote(card.artifactId, card.noteId, rng.chance(0.2) ? null : rng.pick(statuses)),
        );
        break;
      }
      case 'topic': {
        if (rng.chance(0.5)) {
          tryCommand(
            by,
            build.setTopicOutcome(
              card.artifactId,
              card.noteId,
              rng.chance(0.2) ? null : rng.pick(['report', 'explore', 'decide'] as const),
            ),
          );
        } else {
          tryCommand(
            by,
            build.setTopicTimeBox(
              card.artifactId,
              card.noteId,
              rng.chance(0.2) ? null : rng.int(1, 30),
            ),
          );
        }
        break;
      }
      case 'delete':
        tryCommand(by, build.deleteNote(card.artifactId, card.noteId));
        break;
    }
  }
  // A side-board note now and then: side boards live outside the step's artifacts.
  if (!moved() && rng.chance(0.15)) {
    const board = rng.pick(['parking-lot', 'agreements', 'decisions']);
    tryCommand(rng.pick(actors), build.postBoardNote(board, noteText(100)));
  }
  return { refused, accepted, moved: moved() };
}

interface SeedResult {
  readonly refused: number;
  readonly accepted: number;
  readonly states: number;
  readonly structures: readonly string[];
}

function runSeed(seed: number): SeedResult {
  const rng = new Rng(seed);
  const maxStructures = rng.int(1, 2);
  const script = randomStringScript(rng, { maxStructures });
  const plan = stringPlanFromScript(script);
  const ignoreText: string[] = script.ops.flatMap((op) =>
    op.kind === 'invitation' || op.kind === 'title' ? [op.text] : [],
  );
  const facilitator = 'p0';
  const size = rng.int(1, 4);
  const host = new SessionHost({
    sessionId: `prop-${seed}`,
    stateHost: facilitator,
    clock: fixedClock(NOW),
    rateLimit: { burst: 1_000_000, perSecond: 1_000_000 },
  });
  host.addMember({
    peer: facilitator,
    name: randomName(rng).trim().slice(0, 64),
    capabilities: [...new Set<string>([...HOST_CAPABILITIES, ...DEFAULT_MEMBER_CAPABILITIES])],
    agent: false,
    joinedAt: 0,
  });
  const actors: string[] = [facilitator];
  for (let index = 1; index < size; index += 1) {
    const peer = `p${index}`;
    const name = randomName(rng).trim().slice(0, 64);
    host.knock({ peer, name });
    const admitted = host.run(facilitator, { type: 'admit', peer });
    if (!admitted.accepted)
      fail(seed, `could not admit ${peer}: ${admitted.reason} ${admitted.detail}`);
    actors.push(peer);
  }
  const started = host.run(facilitator, build.startString(plan));
  if (!started.accepted) {
    fail(seed, `could not start string: ${started.reason} ${started.detail}`);
  }
  let accepted = 0;
  let refused = 0;
  let states = 1;
  for (let guard = 0; guard < 200 && host.state.frame?.status === 'open'; guard += 1) {
    const next = consentEligiblePeers(host.state).find(
      (peer) =>
        host.state.frame?.answers.find((answer) => answer.peer === peer)?.option !== 'agree',
    );
    if (next === undefined) break;
    const result = host.run(next, { type: 'answerFrame', option: 'agree' });
    if (!result.accepted) {
      fail(seed, `could not agree the frame as ${next}: ${result.reason} ${result.detail}`);
    }
    accepted += 1;
    states += 1;
  }
  if (host.state.frame?.status !== 'agreed') fail(seed, 'the frame was not agreed');
  checkState(seed, host.state, ignoreText);

  const advance = (): void => {
    const before = host.state;
    if (before.stopped) return;
    const command = nextAdvanceCommand(before, facilitator, NOW);
    if (command === undefined) fail(seed, `no command can move on from ${positionKey(before)}`);
    const result = host.run(facilitator, command);
    if (!result.accepted) {
      fail(seed, `facilitator could not move on: ${result.reason} ${result.detail}`);
    }
    accepted += 1;
    const after = host.state;
    if (positionKey(after) !== positionKey(before)) {
      const broken = transitionViolation(before, after);
      if (broken !== undefined) fail(seed, `bad transition: ${broken}`);
    }
    states += 1;
    checkState(seed, after, ignoreText);
  };

  // The first expansion proposal of an agenda entry gets random answers, so objecting (which
  // reopens the agenda, ADR 0053) is walked too; later ones are agreed so the string can end.
  const answeredEntries = new Set<number>();
  const answerExpansion = (): void => {
    const summary = host.state.summary;
    if (summary === null) return;
    const open = host.state.proposals.find(
      (proposal) =>
        proposal.kind === 'agenda-expansion' && proposal.entryIndex === summary.stringIndex,
    );
    if (open === undefined) return;
    const first = !answeredEntries.has(summary.stringIndex);
    answeredEntries.add(summary.stringIndex);
    for (const peer of actors) {
      const option = first ? rng.pick(EXPANSION_OPTIONS) : 'agree';
      const result = host.run(peer, build.answerExpansion(open.id, option));
      if (!result.accepted) {
        refused += 1;
        continue;
      }
      accepted += 1;
      states += 1;
      checkState(seed, host.state, ignoreText);
    }
  };

  for (let guard = 0; guard < 2000 && !host.state.stopped; guard += 1) {
    if (host.state.current !== null) {
      const run = runStepCommands(seed, host, rng, facilitator, actors, ignoreText);
      refused += run.refused;
      accepted += run.accepted;
      states += 1;
      if (run.moved) continue;
    }
    answerExpansion();
    advance();
  }
  if (!host.state.stopped || host.state.summary?.last !== true) {
    fail(
      seed,
      `the string never reached its closing summary (stopped ${String(host.state.stopped)})`,
    );
  }
  checkState(seed, host.state, ignoreText);
  return {
    refused,
    accepted,
    states,
    structures: plan.steps.map((entry) => entry.structureId),
  };
}

describe('random LS strings satisfy the data invariants', () => {
  it(
    'walks arbitrary strings, rosters and commands to the closing summary',
    { timeout: Math.max(5_000, RUNS * 500) },
    () => {
      if (FIXED_SEED !== undefined) {
        const seed = Number(FIXED_SEED);
        expect(Number.isInteger(seed), 'INVARIANT_SEED must be an integer').toBe(true);
        runSeed(seed >>> 0);
        return;
      }
      fc.assert(
        fc.property(fc.integer({ min: 0, max: 4_294_967_295 }), (seed) => {
          runSeed(seed);
        }),
        { numRuns: RUNS },
      );
    },
  );
});
