/**
 * Run a `StructureExample` through the real engine: seat the personas, start the structure's
 * string, apply every command as the persona who issues it, and capture the state after each
 * step and round. The same data also yields a `stress` variant with twelve people and long
 * text, so the screens can be rendered against a fuller room and the engine is exercised on
 * material that is not perfectly short.
 */
import {
  BOARD_STEP_ID,
  DEFAULT_MEMBER_CAPABILITIES,
  HOST_CAPABILITIES,
  cloneState,
  closedSeatsOf,
  consentEligiblePeers,
  currentStep,
  fixedClock,
  roleHoldersOf,
  routedTo,
  routingOrder,
  runningRound,
  seatsOf,
  stringFor,
  type Artifact,
  type Command,
  type LsStringPlan,
  type RoutedCard,
  type SessionMember,
  type SessionState,
  type StepPlan,
  type StructurePlan as EngineStructurePlan,
} from '@libcon/engine';
import { SHIPPED_BOARDS, findStructure, summarizeStructure } from '@libcon/structures';
import { ROOM_CAPACITY } from '@libcon/protocol';

import { EXTRA_CAST, FULL_ROOM_CAST } from './build.js';
import { hostForExample } from './host.js';
import type {
  ExampleCommand,
  ExampleCondition,
  ExamplePersona,
  ExampleVariant,
  Frame,
  RunExampleOptions,
  StructureExample,
} from './types.js';

const SESSION_CLOCK = 0;
const CLONE_SKIP: Partial<Record<Command['type'], true>> = {
  link: true,
  editNote: true,
  confirmProposal: true,
  deleteNote: true,
  colorNote: true,
  moveNote: true,
};
const LONG_TAILS = [
  ' We should also check how this holds up over a full week, with the people closest to the work, and adjust if the first try feels heavier than it needs to.',
  ' The test is whether a busy Tuesday still feels manageable: if not, we learn where the gap is and change the next iteration before it spreads.',
  ' What matters most is that someone can point to a concrete moment next week when this made a decision faster, a handover cleaner, or a worry easier to raise.',
  ' If we can keep the first step small enough to reverse, we get real evidence quickly and still leave room for the people doing the work to shape it.',
  ' I would pair it with a short check-in after the next handover so we notice what is working while it is still easy to keep, not only when it breaks.',
] as const;

const COMMITMENT_TAILS = [
  ' I will check with the team next Friday and adjust if it is not working.',
  ' I will bring back what I learn before we commit to anything larger.',
  ' I will test it with one handover and note what changed.',
] as const;

const CELL_TAILS = [
  ' Check with the wider team next week.',
  ' Agreed at the Tuesday huddle.',
  ' Still needs a clear owner.',
] as const;

interface RunContext {
  readonly structureId: string;
  readonly stepIndex: number;
  readonly round: number;
  readonly persona: string;
  readonly command: Command;
}

function exampleError(context: RunContext, message: string): Error {
  return new Error(
    `${context.structureId} step ${context.stepIndex} round ${context.round} ` +
      `(${context.persona}): ${message} — command ${JSON.stringify(context.command)}`,
  );
}

/** Run an example, capturing the screen after each step and round. */
export function runExample(
  example: StructureExample,
  options: RunExampleOptions = {},
): readonly Frame[] {
  return runBase(variantExample(example, options.variant ?? 'base'));
}

/** The example a variant runs: the authored one, or one derived from it. */
export function variantExample(base: StructureExample, variant: ExampleVariant): StructureExample {
  switch (variant) {
    case 'base':
      return base;
    case 'stress':
      return stressExample(base);
    case 'full':
      return fullRoomExample(base);
  }
}

function runBase(example: StructureExample): readonly Frame[] {
  const facilitator = example.personas.find((persona) => persona.role === 'facilitator');
  if (!facilitator) throw new Error(`${example.structureId}: example has no facilitator`);
  if (!example.personas.some((persona) => persona.role === 'participant')) {
    throw new Error(`${example.structureId}: example has no participants`);
  }

  const structure = findStructure(example.structureId);
  if (!structure) throw new Error(`${example.structureId}: no such structure`);

  const host = hostForExample({
    sessionId: `example-${example.structureId}`,
    stateHost: facilitator.id,
    clock: fixedClock(SESSION_CLOCK),
  });

  const hostMember: SessionMember = {
    peer: facilitator.id,
    name: facilitator.name,
    capabilities: [...new Set<string>([...HOST_CAPABILITIES, ...DEFAULT_MEMBER_CAPABILITIES])],
    agent: false,
    joinedAt: 0,
  };
  host.addMember(hostMember);
  for (const persona of example.personas) {
    if (persona.role !== 'participant') continue;
    host.knock({ peer: persona.id, name: persona.name });
    const admitted = host.run(facilitator.id, { type: 'admit', peer: persona.id });
    if (!admitted.accepted) {
      throw new Error(
        `${example.structureId}: could not admit ${persona.id}: ${admitted.reason} — ${admitted.detail}`,
      );
    }
  }

  const plan = summarizeStructure(structure);
  const string: LsStringPlan = {
    ...stringFor(plan as unknown as EngineStructurePlan),
    boards: SHIPPED_BOARDS.map((board) => ({
      ...board,
      ...(board.zones !== undefined ? { zones: board.zones.map((zone) => ({ ...zone })) } : {}),
    })),
  };
  const started = host.run(facilitator.id, { type: 'start', string });
  if (!started.accepted) {
    throw new Error(
      `${example.structureId}: could not start: ${started.reason} — ${started.detail}`,
    );
  }

  // The frame opens before entry 0 (ADR 0058): the scripted room agrees it as every
  // eligible member so the first entry can start.
  for (let guard = 0; guard < 200; guard += 1) {
    if (host.state.frame?.status !== 'open') break;
    const next = consentEligiblePeers(host.state).find(
      (peer) =>
        host.state.frame?.answers.find((answer) => answer.peer === peer)?.option !== 'agree',
    );
    if (next === undefined) break;
    const answered = host.run(next, { type: 'answerFrame', option: 'agree' });
    if (!answered.accepted) {
      throw new Error(
        `${example.structureId}: could not agree the frame for ${next}: ${answered.reason} — ${answered.detail}`,
      );
    }
  }
  if (host.state.frame?.status !== 'agreed') {
    throw new Error(`${example.structureId}: the frame was not agreed after every answer`);
  }

  const frames: Frame[] = [];
  for (const step of example.steps) {
    const atStart = host.state;
    if (
      atStart.current !== null &&
      (atStart.current.stepIndex > step.stepIndex ||
        (atStart.current.stepIndex === step.stepIndex && runningRound(atStart) > step.round))
    ) {
      // The engine skipped this step or round for the room (a Troika round no group has a
      // client for, a station round past the walk's seats): no frame is produced for it.
      continue;
    }
    const alreadyHere =
      atStart.current !== null &&
      atStart.current.structureId === example.structureId &&
      atStart.current.stepIndex === step.stepIndex &&
      runningRound(atStart) === step.round;
    const entries =
      alreadyHere && step.commands[0]?.command.type === 'advanceStep'
        ? step.commands.slice(1)
        : step.commands;
    let skipped = false;
    for (const entry of entries) {
      if (entry.when !== undefined && !conditionHolds(entry.when, host.state, entry.by)) {
        continue;
      }
      let command: Command;
      try {
        command = resolveCommand(entry.command, host.state, entry.by);
      } catch (cause) {
        const message = cause instanceof Error ? cause.message : String(cause);
        throw exampleError(
          {
            structureId: example.structureId,
            stepIndex: step.stepIndex,
            round: step.round,
            persona: entry.by,
            command: entry.command,
          },
          message,
        );
      }
      const result = host.run(entry.by, command);
      if (!result.accepted) {
        throw exampleError(
          {
            structureId: example.structureId,
            stepIndex: step.stepIndex,
            round: step.round,
            persona: entry.by,
            command,
          },
          `refused (${result.reason ?? 'invalid'}): ${result.detail}`,
        );
      }
      if (entry.command.type === 'advanceStep') {
        const after = host.state;
        if (
          after.current !== null &&
          (after.current.stepIndex > step.stepIndex ||
            (after.current.stepIndex === step.stepIndex && runningRound(after) > step.round))
        ) {
          // The advance landed past this slice: the rest of this entry belongs to a slice the
          // engine skipped, so it is not applied at all.
          skipped = true;
          break;
        }
      }
    }
    if (skipped) continue;

    const state = host.state;
    if (
      state.summary !== null ||
      state.current === null ||
      state.current.structureId !== example.structureId ||
      state.current.stepIndex !== step.stepIndex ||
      runningRound(state) !== step.round
    ) {
      const actual = state.current
        ? `step ${state.current.stepIndex} round ${runningRound(state)}`
        : state.summary
          ? 'a summary'
          : 'no step';
      throw new Error(
        `${example.structureId}: expected step ${step.stepIndex} round ${step.round} ` +
          `after its commands, but the room is on ${actual}`,
      );
    }

    frames.push({
      id: `${example.structureId}/${step.stepIndex}.${step.round}`,
      stepIndex: step.stepIndex,
      round: step.round,
      state: cloneState(state),
    });
  }
  return frames;
}

// --- conditions ----------------------------------------------------------------------------

function conditionHolds(condition: ExampleCondition, state: SessionState, by: string): boolean {
  const step = currentStep(state);
  if (!step) return false;
  if (condition === 'role') return roleHoldersOf(state, step).includes(by);
  if (condition === 'not-role') return !roleHoldersOf(state, step).includes(by);
  if (step.roles?.pick !== 'open') return false;
  const stringIndex = state.stringIndex ?? 0;
  const sameAs = step.roles.sameAs;
  if (sameAs !== undefined && !closedSeatsOf(state, stringIndex, sameAs).includes(by)) {
    return false;
  }
  const seated = seatsOf(state, stringIndex, step.id);
  if (seated.includes(by)) return false;
  const total = step.roles.seats ?? 0;
  return total > 0 && seated.length < total;
}

// --- card references -----------------------------------------------------------------------

const CARD_TOKEN = /^@(own|last-own|card|any|group|station|slot|routed)(?::|$)/;

function resolveCommand(command: Command, state: SessionState, by: string): Command {
  const step = currentStep(state);
  if (!step) throw new Error('the session has not started');
  const resolve = (value: unknown): unknown => {
    if (typeof value === 'string') return resolveString(value, state, step, by);
    if (Array.isArray(value)) return value.map(resolve);
    if (value !== null && typeof value === 'object') {
      const out: Record<string, unknown> = {};
      for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
        out[key] = resolve(inner);
      }
      return out;
    }
    return value;
  };
  return resolve(command) as Command;
}

function resolveString(value: string, state: SessionState, step: StepPlan, by: string): string {
  if (value === '@self') return by;
  if (!CARD_TOKEN.test(value)) return value;
  const [head = '', indexPart] = value.split('#');
  const parts = head.split(':');
  const kind = parts[0] ?? '';
  const index = indexPart === undefined ? 0 : Number(indexPart);
  if (!Number.isInteger(index) || index < 0) throw new Error(`bad card index in ${value}`);

  if (kind === '@routed') {
    const artifact = parts[1];
    if (!artifact) throw new Error(`bad routed card reference ${value}`);
    return resolveRouted(artifact, state, step, by, value);
  }

  const artifact = kind === '@card' || kind === '@slot' ? parts[1] : parts.slice(1).join(':');
  if (!artifact) throw new Error(`bad card reference ${value}`);
  let owner: string | undefined;
  let slot: string | undefined;
  if (kind === '@card') owner = parts[2];
  if (kind === '@slot') slot = parts[2];

  const cards = cardsFor(state, step, artifact, by);
  let matches: Artifact[];
  switch (kind) {
    case '@own':
      matches = cards.filter((card) => card.owner === by);
      break;
    case '@last-own':
      matches = cards.filter((card) => card.owner === by).slice(-1);
      break;
    case '@card':
      if (!owner) throw new Error(`bad persona card reference ${value}`);
      matches = cards.filter(
        (card) => card.owner === owner && (owner === by || card.held !== true),
      );
      break;
    case '@slot':
      if (!slot) throw new Error(`bad slot card reference ${value}`);
      matches = cards.filter((card) => card.slot === slot);
      break;
    case '@any':
      matches = cards;
      break;
    case '@group': {
      const group = state.groups.find((candidate) => candidate.members.includes(by));
      const inGroup = group
        ? cards.filter((card) => group.members.includes(card.owner) || card.owner === group.id)
        : [];
      matches = inGroup.length > 0 ? inGroup : cards;
      break;
    }
    case '@station': {
      const group = state.groups.find((candidate) => candidate.members.includes(by));
      const inGroup = group ? cards.filter((card) => group.members.includes(card.owner)) : [];
      const preferred = inGroup.filter((card) => card.owner !== by);
      matches = preferred.length > 0 ? preferred : inGroup.length > 0 ? inGroup : cards;
      break;
    }
    default:
      throw new Error(`bad card reference ${value}`);
  }
  matches = matches.filter((card) => card.noteId !== undefined);
  const picked = matches[index];
  if (!picked?.noteId) {
    throw new Error(
      `card reference ${value} matched ${matches.length} card(s) on ${artifact}` +
        ` (needed index ${index})`,
    );
  }
  return picked.noteId;
}

function cardsFor(state: SessionState, step: StepPlan, artifactId: string, by: string): Artifact[] {
  const isBoard = state.string.boards?.some((board) => board.id === artifactId) ?? false;
  return state.artifacts.filter(
    (artifact) =>
      artifact.artifactId === artifactId &&
      artifact.deleted !== true &&
      artifact.noteId !== undefined &&
      (artifact.stepId === step.id || (isBoard && artifact.stepId === BOARD_STEP_ID)) &&
      (artifact.held !== true || artifact.owner === by),
  );
}

function resolveRouted(
  artifactId: string,
  state: SessionState,
  step: StepPlan,
  by: string,
  token: string,
): string {
  const routing = step.routing;
  if (!routing || routing.of !== artifactId) {
    throw new Error(`step ${step.id} routes no ${artifactId} cards for ${token}`);
  }
  const cards = state.artifacts.filter(
    (artifact) =>
      artifact.artifactId === artifactId &&
      artifact.stepId === step.id &&
      artifact.deleted !== true &&
      artifact.held !== true &&
      artifact.noteId !== undefined,
  );
  const routed: RoutedCard[] = cards.map((card) => ({
    noteId: card.noteId as string,
    owner: card.owner,
  }));
  const order = routingOrder(routed);
  const assigned = routedTo(order, routing.round, by, routing.deal ?? 'rotate');
  if (!assigned) throw new Error(`no card of ${artifactId} is routed to ${by} for ${token}`);
  return assigned.noteId;
}

// --- stress variant ------------------------------------------------------------------------

/** A deterministic 32-bit hash for choosing a stress tail. */
function seedOf(value: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash = Math.imul(hash ^ value.charCodeAt(index), 0x01000193) >>> 0;
  }
  return hash;
}

function expandText(
  text: string,
  personaName: string,
  seed: string,
  tails: readonly string[],
  cap: number,
  minimum: number,
): string {
  if (text.length >= cap) return text;
  const start = seedOf(`${seed}\u0000${personaName}`) % tails.length;
  const target = Math.min(cap, Math.max(minimum, text.length + 140));
  let out = text;
  for (let at = 0; out.length < target && at < 3; at += 1) {
    const tail = tails[(start + at) % tails.length] as string;
    if (out.length + 1 + tail.length > cap) break;
    out = `${out} ${tail}`;
  }
  return out.length > cap ? out.slice(0, cap) : out;
}

/**
 * Derive the stress variant from a base example: add extra people (to twelve in the room),
 * lengthen the text each person writes, and repeat the first participant's actions for every
 * newcomer. Commands that cannot safely be repeated for a newcomer (the same link twice) and
 * station cards (the walk has a fixed number of rounds and needs listeners) are skipped.
 */
export function stressExample(base: StructureExample): StructureExample {
  return grownExample(base, 12, true);
}

/**
 * Derive the full-room variant: as many people as a room holds (`ROOM_CAPACITY`), each
 * newcomer repeating the first participant's actions as in {@link stressExample}, with the
 * authored text left as it is, so the frame shows the roster's size rather than long cards.
 */
export function fullRoomExample(base: StructureExample): StructureExample {
  return grownExample(base, ROOM_CAPACITY, false);
}

function grownExample(base: StructureExample, size: number, lengthen: boolean): StructureExample {
  const structure = findStructure(base.structureId);
  if (!structure) throw new Error(`${base.structureId}: no such structure`);

  const personas: ExamplePersona[] = [...base.personas];
  const existing = new Set(personas.map((persona) => persona.id));
  for (const extra of [...EXTRA_CAST, ...FULL_ROOM_CAST]) {
    if (personas.length >= size) break;
    if (!existing.has(extra.id)) personas.push(extra);
  }

  const representative = base.personas.find((persona) => persona.role === 'participant');
  const added = personas.filter((persona) => !existing.has(persona.id));
  const nameOf = (id: string): string => personas.find((persona) => persona.id === id)?.name ?? id;

  const steps = base.steps.map((step) => {
    const definitionStep = structure.steps[step.stepIndex];
    const reword = (command: Command, personaName: string): Command =>
      lengthen
        ? stressCommand(command, personaName, step.stepIndex, structure.id, definitionStep)
        : command;
    const expandedBase = step.commands.map((entry) => ({
      ...entry,
      command: reword(entry.command, nameOf(entry.by)),
    }));
    if (!representative || added.length === 0) {
      return { ...step, commands: expandedBase };
    }
    const cloneSources = step.commands.filter(
      (entry) =>
        entry.by === representative.id &&
        CLONE_SKIP[entry.command.type] !== true &&
        !(entry.command.type === 'postNote' && entry.command.artifactId === 'stations'),
    );
    const clones: ExampleCommand[] = [];
    for (const persona of added) {
      for (const source of cloneSources) {
        clones.push({
          by: persona.id,
          ...(source.when !== undefined ? { when: source.when } : {}),
          command: reword(source.command, persona.name),
        });
      }
    }
    return { ...step, commands: [...expandedBase, ...clones] };
  });

  return { structureId: base.structureId, personas, steps };
}

interface StageArtifact {
  readonly id: string;
  readonly kind: {
    readonly kind: string;
    readonly columns?: readonly { readonly id: string; readonly cell: string }[];
  };
}

function stressCommand(
  command: Command,
  personaName: string,
  stepIndex: number,
  structureId: string,
  step: { readonly artifacts: readonly StageArtifact[] } | undefined,
): Command {
  const artifactOf = (artifactId: string): StageArtifact | undefined =>
    step?.artifacts.find((artifact) => artifact.id === artifactId);

  switch (command.type) {
    case 'postNote': {
      const declared = artifactOf(command.artifactId);
      const kind = declared?.kind.kind;
      const seed = `${structureId}:${stepIndex}:${command.artifactId}`;
      if (kind === 'commitment') {
        const text = command.text;
        return {
          ...command,
          ...(text !== undefined
            ? { text: expandText(text, personaName, seed, COMMITMENT_TAILS, 230, 160) }
            : {}),
        };
      }
      const text = command.text;
      const list = command.list;
      return {
        ...command,
        ...(text !== undefined
          ? { text: expandText(text, personaName, seed, LONG_TAILS, 1200, 420) }
          : {}),
        ...(list !== undefined
          ? {
              list: list.map((entry) => expandText(entry, personaName, seed, LONG_TAILS, 900, 300)),
            }
          : {}),
        ...(command.driver !== undefined
          ? { driver: expandText(command.driver, personaName, seed, LONG_TAILS, 270, 180) }
          : {}),
      };
    }
    case 'editNote':
      return {
        ...command,
        text: expandText(
          command.text,
          personaName,
          `${structureId}:${stepIndex}:${command.artifactId}`,
          LONG_TAILS,
          1200,
          420,
        ),
      };
    case 'postBoardNote':
    case 'editBoardNote':
      return {
        ...command,
        text: expandText(
          command.text,
          personaName,
          `${structureId}:${stepIndex}:${command.boardId}`,
          LONG_TAILS,
          900,
          420,
        ),
      };
    case 'setCell': {
      if (typeof command.value !== 'string') return command;
      const declared = artifactOf(command.artifactId);
      const column = declared?.kind.columns?.find((candidate) => candidate.id === command.column);
      if (column?.cell !== 'text') return command;
      return {
        ...command,
        value: expandText(
          command.value,
          personaName,
          `${structureId}:${stepIndex}:${command.artifactId}:${command.column}`,
          CELL_TAILS,
          132,
          100,
        ),
      };
    }
    default:
      return command;
  }
}
