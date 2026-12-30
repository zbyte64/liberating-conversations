/**
 * The room page's flow state: what the facilitator console, the participant view and the
 * shared All view render, kept independent of Svelte and of the browser.
 *
 * The session owns an engine `FlowHost` (when this browser is the state host) or a `FlowPeer`
 * (everyone else), composes a {@link HostFailover} for deputy replication, promotion and the
 * degradation state, and exposes one observable object: the session state plus the derived
 * views. The transport is injected, so the same code is driven by a fake in
 * `packages/agent-peer/test/flow-session.test.ts` and by the sealed `app` channel in the page.
 *
 * The tests assert the views a person actually sees: the facilitator's step and timer
 * controls, "my group", "my notes", "time left", and the shared harvest — for every role,
 * before and after the session starts.
 */
import {
  COMMAND_CAPABILITY,
  charterOf,
  FlowHost,
  FlowPeer,
  isCapability,
  currentStep,
  currentStructure,
  seatHash,
  seatSecretFromBytes,
  snapshotOf,
  type CapabilityName,
  type CarryOver,
  build,
  type CardSource,
  type Charter,
  type Command,
  type FlagNeed,
  type FlowTransport,
  type Gate,
  type Ledger,
  type LsStringPlan,
  type NoteOrigin,
  type ProcessChangeKind,
  type PromotionInfo,
  type RoomRule,
  type SequencedEvent,
  type SessionState,
  type Tempo,
} from '@libcon/engine';
import {
  MAX_STRING_BOARD_BYTES,
  boardsBytes,
  defaultCarryOver,
  isCustomStructureId,
  lsStringSchema,
  migrateLegacyTempoOverrides,
  plansFor,
  resolveStructure,
  type LsString,
  type StructureDefinition,
} from '@libcon/structures';
import { structurePlanSchema, type StructurePlan } from '@libcon/protocol';

import { trace } from './diagnostics.js';
import {
  HostFailover,
  type DegradationView,
  type OwnerAwayView,
  type PresenceView,
} from './failover.js';
import { copyBoardPlan } from './view/boards.js';
import { stepIdentityOf } from './view/helpers.js';
import { projectView } from './view/project-view.js';
import type { FlowView, RefusedCommand } from './view/types.js';

/** The topic flow bodies travel on. */
export const FLOW_TOPIC = 'flow';

/** The engine's transport contract, re-exported so a page can type a flow link without it. */
export type { FlowTransport };

/**
 * The structure the Phase 2 UI runs when nothing else is chosen: a string of one entry. A
 * facilitator can pass another string (the builder's, or a template's) through the `start`
 * command (`build.startString`).
 */
export const DEFAULT_STRUCTURE = '1-2-4-all';

/**
 * The plan the engine runs for an LS string: the string's own text, its entries, and the
 * summary of every structure it names. The engine holds no library, so this is how a session
 * learns them — the app does the lookup, the engine stays structure-agnostic.
 *
 * Two builder fields are applied here rather than in the engine: an entry's `durationMs` is a
 * per-use scale of that structure's step durations (in tenths of a percent: 1000 is the
 * definition unchanged, 1500 is half again as long), and an entry's `prompt`/`invitation`
 * override the structure's own for this use.
 */
export function planForString(string: LsString): LsStringPlan {
  const migrated = migrateLegacyTempoOverrides(string);
  const plans = plansFor(migrated, (id) => resolveStructure(id, migrated));
  const byId = new Map(plans.map((plan) => [plan.id, plan]));
  for (const entry of migrated.steps) {
    const plan = byId.get(entry.structureId);
    if (!plan) continue;
    for (const stepId of Object.keys(entry.tempo ?? {})) {
      if (!plan.steps.some((step) => step.id === stepId)) {
        throw new Error(`unknown step ${stepId} in ${entry.structureId}`);
      }
    }
  }
  const structures = plans.map((plan) => {
    const entry = migrated.steps.find((step) => step.structureId === plan.id);
    const scale = entry?.durationMs ?? 1000;
    const overrides = entry?.tempo ?? {};
    const steps = plan.steps.map((step) => {
      const tempo = overrides[step.id] ?? step.tempo;
      const resolved = {
        ...step,
        durationMs: Math.max(5_000, Math.round((step.durationMs * scale) / 1000)),
        ...(tempo !== undefined ? { tempo: copyTempo(tempo) } : {}),
      };
      const hasConsent = resolved.artifacts.some(
        (artifact) => artifact.kind === 'choice' && artifact.consent === true,
      );
      if (
        hasConsent &&
        (resolved.tempo?.kind === 'async' || resolved.tempo?.kind === 'cohort') &&
        resolved.tempo.gate.silence !== 'not-yet'
      ) {
        throw new Error(
          `${plan.id} step ${step.id}: a consent choice step with async or cohort tempo must use gate silence not-yet`,
        );
      }
      return resolved;
    });
    return {
      id: plan.id,
      title: plan.title,
      summary: plan.summary,
      ...(plan.promise !== undefined ? { promise: plan.promise } : {}),
      ...(plan.tips !== undefined ? { tips: [...plan.tips] } : {}),
      ...(plan.tends !== undefined ? { tends: [...plan.tends] } : {}),
      invitation: entry?.invitation ?? plan.invitation,
      attribution: plan.attribution,
      ...(plan.expands
        ? {
            expands: {
              ...plan.expands,
              routes: { ...plan.expands.routes },
              ...(plan.expands.minMinutes !== undefined
                ? { minMinutes: { ...plan.expands.minMinutes } }
                : {}),
            },
          }
        : {}),
      ...(plan.boards ? { boards: plan.boards.map((board) => copyBoardPlan(board)) } : {}),
      steps,
    };
  });
  return {
    id: string.id,
    title: string.title,
    summary: string.summary,
    invitation: string.invitation,
    ...(string.cadence
      ? {
          cadence: {
            every: string.cadence.every,
            start: string.cadence.start,
            ...(string.cadence.asker === 'rotate' ? { asker: 'rotate' as const } : {}),
          },
        }
      : {}),
    ...(string.boards
      ? {
          boards: string.boards.map((board) => ({
            ...board,
            ...(board.zones !== undefined
              ? { zones: board.zones.map((zone) => ({ ...zone })) }
              : {}),
          })),
        }
      : {}),
    steps: migrated.steps.map((step) => ({
      structureId: step.structureId,
      ...(step.invitation !== undefined ? { invitation: step.invitation } : {}),
      ...(step.prompt !== undefined ? { prompt: step.prompt } : {}),
      ...(step.timeBoxMinutes !== undefined ? { timeBoxMinutes: step.timeBoxMinutes } : {}),
      ...(step.tempo !== undefined
        ? {
            tempo: Object.fromEntries(
              Object.entries(step.tempo).map(([id, tempo]) => [id, copyTempo(tempo)]),
            ),
          }
        : {}),
      run: step.run,
      carryOver: step.carryOver.map((carry) => ({ ...carry })),
      ...(step.starterCards !== undefined
        ? {
            starterCards: step.starterCards.map((card) => ({
              ...card,
              ...(card.roomRule !== undefined ? { roomRule: { ...card.roomRule } } : {}),
              ...(card.charter !== undefined ? { charter: { ...card.charter } } : {}),
            })),
          }
        : {}),
    })),
    structures,
  };
}

/**
 * The `changeNext` command that makes `structureId` the structure a summary screen leads into,
 * wired the way the builder wires a string: the finished structure's harvest carries into it
 * when the library suggests a mapping, and the entry after it keeps the carry-overs the new
 * structure can still feed, or takes the library's suggestion when none survive. Undefined
 * when no summary with a structure after it is showing, or the library has no such structure.
 */
export function changeNextCommand(state: SessionState, structureId: string): Command | undefined {
  const summary = state.summary;
  if (!summary || summary.last) return undefined;
  const carried = state.string.structures.find((plan) => plan.id === structureId);
  if (!carried && resolveStructure(structureId) === undefined) return undefined;
  const structure = carried ?? planForStructure(structureId).structures[0];
  if (!structure) return undefined;
  const into = defaultCarryOver(summary.structureId, structureId);
  const after = state.string.steps[summary.stringIndex + 2];
  let following: CarryOver[] | undefined;
  if (after !== undefined) {
    following = after.carryOver.filter((carry) =>
      structure.steps.some((step) =>
        step.artifacts.some((artifact) => artifact.id === carry.fromArtifact),
      ),
    );
    const suggested = defaultCarryOver(structureId, after.structureId);
    if (following.length === 0 && suggested) following = [suggested];
  }
  return {
    type: 'changeNext',
    entry: { structureId, run: 'full', carryOver: into ? [into] : [] },
    ...(carried ? {} : { structure }),
    ...(following ? { following } : {}),
  };
}

/** A tempo with its own gate and quorum objects, so a plan shares nothing with its string. */
function copyTempo(tempo: Tempo): Tempo {
  if (tempo.kind === 'sync') return { kind: 'sync' };
  const { gate } = tempo;
  const copiedGate: Gate = {
    ...(gate.deadline !== undefined ? { deadline: gate.deadline } : {}),
    ...(gate.afterMs !== undefined ? { afterMs: gate.afterMs } : {}),
    ...(gate.quorum !== undefined
      ? { quorum: typeof gate.quorum === 'object' ? { allBut: gate.quorum.allBut } : gate.quorum }
      : {}),
    ...(gate.whenAllDone !== undefined ? { whenAllDone: gate.whenAllDone } : {}),
    ...(gate.hand !== undefined ? { hand: gate.hand } : {}),
    silence: gate.silence ?? 'abstain',
  };
  if (tempo.kind === 'cohort') return { kind: 'cohort', gate: copiedGate };
  return {
    kind: 'async',
    gate: copiedGate,
    ...(tempo.personalTimerMs !== undefined ? { personalTimerMs: tempo.personalTimerMs } : {}),
  };
}

/** The plan for running one structure on its own: a string of one full entry. */
export function planForStructure(id: string): LsStringPlan {
  const definition = resolveStructure(id);
  if (!definition) throw new Error(`no structure ${id}`);
  return planForString(
    lsStringSchema.parse({
      id,
      title: definition.title,
      summary: definition.summary,
      invitation: definition.invitation,
      steps: [{ structureId: id }],
    }),
  );
}

/** The library the app ships, exposed so the UI can list structures without importing twice. */
export { findStructure } from '@libcon/structures';

/** Key-order-independent JSON, so two equal plans compare equal. */
function stablePlanJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stablePlanJson).join(',')}]`;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stablePlanJson(record[key])}`).join(',')}}`;
}

/** The duration scale a library plan's step lengths encode, or undefined when none fits. */
function durationScaleOf(
  definition: StructureDefinition,
  steps: ReadonlyArray<{ readonly durationMs: number }>,
): number | undefined {
  if (definition.steps.length === 0 || definition.steps.length !== steps.length) return undefined;
  const candidates = new Set<number>([250, 1000, 3000]);
  for (const [index, step] of definition.steps.entries()) {
    const wanted = steps[index]?.durationMs;
    if (wanted === undefined) return undefined;
    if (wanted === 5_000) {
      const floor = Math.floor((5_000 * 1_000) / step.durationMs);
      for (const scale of [250, floor, floor - 1, floor + 1]) {
        if (scale > 0) candidates.add(scale);
      }
    } else {
      const approximate = Math.round((wanted * 1_000) / step.durationMs);
      for (const delta of [-2, -1, 0, 1, 2]) candidates.add(approximate + delta);
    }
  }
  const matches = (scale: number): boolean =>
    definition.steps.every(
      (step, index) =>
        Math.max(5_000, Math.round((step.durationMs * scale) / 1_000)) === steps[index]?.durationMs,
    );
  for (const scale of candidates) {
    if (scale >= 250 && scale <= 3_600_000 && matches(scale)) return scale;
  }
  return undefined;
}

/** Check one plan's semantics: a library id must match the library up to overrides. */
function checkStructurePlan(
  plan: StructurePlan,
  string?: LsStringPlan,
  entry?: LsStringPlan['steps'][number],
): string | undefined {
  const planBytes = boardsBytes(plan.boards ?? []);
  if (planBytes > MAX_STRING_BOARD_BYTES) {
    return `the plan's boards total ${planBytes} bytes, over the ${MAX_STRING_BOARD_BYTES}-byte limit`;
  }
  const definition = resolveStructure(plan.id);
  if (definition === undefined) {
    if (!isCustomStructureId(plan.id)) return `no structure ${plan.id}`;
    return undefined;
  }
  const used = entry ?? string?.steps.find((step) => step.structureId === plan.id);
  const scale = durationScaleOf(definition, plan.steps);
  if (scale === undefined) {
    return `the plan for ${plan.id} does not match the library structure`;
  }
  const synthetic: LsString = {
    id: 'plan-check',
    title: definition.title,
    summary: definition.summary,
    invitation: definition.invitation,
    steps: [
      {
        structureId: plan.id,
        ...(used?.invitation !== undefined ? { invitation: used.invitation } : {}),
        ...(used?.prompt !== undefined ? { prompt: used.prompt } : {}),
        ...(used?.tempo !== undefined ? { tempo: used.tempo } : {}),
        durationMs: scale,
        run: used?.run ?? 'full',
        carryOver: used?.carryOver.map((carry) => ({ ...carry })) ?? [],
      },
    ],
  };
  let expected: unknown;
  try {
    expected = planForString(synthetic).structures.find((candidate) => candidate.id === plan.id);
  } catch (error) {
    return `the plan for ${plan.id} could not be built: ${(error as Error).message}`;
  }
  if (expected === undefined) return `the library has no plan for ${plan.id}`;
  const expectedParsed = structurePlanSchema.safeParse(expected);
  if (!expectedParsed.success) {
    return `the library plan for ${plan.id} is invalid`;
  }
  if (stablePlanJson(plan) !== stablePlanJson(expectedParsed.data)) {
    return `the plan for ${plan.id} differs from the library structure`;
  }
  return undefined;
}

/** The whole-string board budget (ADR 0040 §8), or undefined when the string fits. */
function boardBudgetIssue(
  structures: readonly {
    readonly id: string;
    readonly boards?: readonly { readonly svg: string }[];
  }[],
): string | undefined {
  const unique = new Map(structures.map((structure) => [structure.id, structure]));
  const total = boardsBytes([...unique.values()].flatMap((structure) => structure.boards ?? []));
  return total > MAX_STRING_BOARD_BYTES
    ? `the string's boards total ${total} bytes, over the ${MAX_STRING_BOARD_BYTES}-byte limit`
    : undefined;
}

/** Check the semantic plan rules a command carries (`start`, `proposeString`, `changeNext`). */
export function checkCommandPlans(state: SessionState, command: Command): string | undefined {
  if (command.type === 'start') {
    if (command.string === undefined) return undefined;
    for (const structure of command.string.structures) {
      const issue = checkStructurePlan(structure, command.string);
      if (issue !== undefined) return issue;
    }
    return boardBudgetIssue(command.string.structures);
  }
  if (command.type === 'proposeString') {
    for (const structure of command.string.structures) {
      const issue = checkStructurePlan(structure, command.string);
      if (issue !== undefined) return issue;
    }
    return boardBudgetIssue(command.string.structures);
  }
  if (command.type === 'changeNext') {
    const issue =
      command.structure === undefined
        ? undefined
        : checkStructurePlan(command.structure, undefined, command.entry);
    if (issue !== undefined) return issue;
    const structures = new Map(
      state.string.structures.map((structure) => [structure.id, structure]),
    );
    if (command.structure !== undefined) structures.set(command.structure.id, command.structure);
    return boardBudgetIssue([...structures.values()]);
  }
  if (command.type === 'proposeProcessChange' && command.kind === 'next-structure') {
    const issue =
      command.structure === undefined
        ? undefined
        : checkStructurePlan(command.structure, undefined, command.entry);
    if (issue !== undefined) return issue;
    const structures = new Map(
      state.string.structures.map((structure) => [structure.id, structure]),
    );
    if (command.structure !== undefined) structures.set(command.structure.id, command.structure);
    return boardBudgetIssue([...structures.values()]);
  }
  return undefined;
}

/** How this browser participates in the session. */
export type FlowRole = 'state-host' | 'participant';

/** Options for one room's flow session. */
export interface FlowSessionOptions {
  readonly role: FlowRole;
  readonly ownPeerId: string;
  readonly sessionId: string;
  readonly transport: FlowTransport;
  /**
   * The state host's socket id (a participant). Without it a replica starts out addressing the
   * symbolic label and may never accept the host's stream: the room's flow bodies arrive from
   * the host's own socket, which is the id its events and snapshot answers carry.
   */
  readonly hostPeerId?: string;
  /** This browser's clock (default `Date.now`). */
  readonly now?: () => number;
  /**
   * The state host's clock, when this browser runs the engine (default: the same as `now`).
   * Timer end timestamps are stamped with it, so a test can pin time by setting both.
   */
  readonly hostNow?: () => number;
  /** This browser's estimate of (host clock − my clock); default 0. */
  readonly hostOffset?: () => number;
  /** The display name of the state host, when this browser is the state host. */
  readonly ownName?: string;
  /** True when this browser is an agent state host (an agent-run room). */
  readonly stateHostAgent?: boolean;
  /** The state host's own scopes (absent: host duties plus member scopes; see FlowHost). */
  readonly stateHostCapabilities?: readonly CapabilityName[];
  /** The state host's declared model when it is an assembly member (ADR 0073 §4). */
  readonly stateHostModel?: string;
  /** The state host's declared operator when it is an assembly member (ADR 0073 §4). */
  readonly stateHostOperator?: string;
  /** The room kind fixed at creation (ADR 0073 §1): `'agents'` for an agent assembly. */
  readonly assembly?: 'agents';
  /** The person the room belongs to, when a participant knows the elected host's socket. */
  readonly roomHostPeer?: string;
  /**
   * Continue a saved state as the state host (a restarted agent bridge, or the same host on a
   * new relay socket): adopt the snapshot with the owner's host duties and, when the socket
   * changed, move the previous member identity to this one.
   */
  readonly resume?: {
    readonly state: SessionState;
    readonly log?: readonly SequencedEvent[];
    readonly previousPeerId?: string;
  };
  /**
   * The people the transport currently knows, for ranking a deputy. Omitted when the transport
   * has no presence view (a headless bridge): the host then beats at the live cadence.
   */
  readonly presence?: () => readonly PresenceView[];
  /**
   * The per-group key this peer answers host challenges with (ADR 0069). Present in a key
   * group: the bridge keeps a device key per group in its state file; a browser resolves one
   * from a passkey or IndexedDB. Challenge signatures never leave the room.
   */
  readonly groupIdentity?: {
    readonly key: string;
    readonly signChallenge: (challenge: {
      readonly nonce: string;
      readonly roomId: string;
      readonly peerId: string;
    }) => Promise<string>;
  };
  /** True when the peer is on the relay now (default: everybody is). */
  readonly present?: (peer: string) => boolean;
  /** The socket this person had before a refresh or reconnect (the rejoin claim names it). */
  readonly previousPeerId?: string;
  /**
   * The seat secret this person already holds (kept by the browser across reloads). Absent
   * means a new one is minted: a rejoin can only prove an identity with the secret the knock
   * was made with.
   */
  readonly seatSecret?: string;
  /**
   * True when this tab is the room's owner coming back (a reload, a reopened link: it holds the
   * owner's seat). A returning owner rejoins as a participant, but when nobody holds the state
   * host role for longer than a deputy needs to take over (the owner was alone, or the browser
   * the session moved to has gone too), it takes the role back from the state it holds rather
   * than leaving the room without anyone to run it.
   */
  readonly reclaim?: boolean;
}

/** The card ids a command named, when it named any. */
function refusedCommandOf(command: Command | RefusedCommand): RefusedCommand {
  const artifactId =
    'artifactId' in command && typeof command.artifactId === 'string'
      ? command.artifactId
      : undefined;
  const noteId =
    'noteId' in command && typeof command.noteId === 'string' ? command.noteId : undefined;
  return {
    type: command.type,
    ...(artifactId !== undefined ? { artifactId } : {}),
    ...(noteId !== undefined ? { noteId } : {}),
  };
}

/** The room's flow session: engine state, derived views, commands and host failover. */
export class FlowSession {
  readonly #sessionId: string;
  readonly #transport: FlowTransport;
  readonly #ownName: string;
  readonly #now: () => number;
  readonly #hostNow: () => number;
  readonly #hostOffset: () => number;
  readonly #stateHostAgent: boolean;
  readonly #stateHostCapabilities: readonly CapabilityName[] | undefined;
  readonly #stateHostModel: string | undefined;
  readonly #stateHostOperator: string | undefined;
  readonly #assembly: 'agents' | undefined;
  readonly #roomHostPeer: string | undefined;
  readonly #presence: (() => readonly PresenceView[]) | undefined;
  readonly #present: (peer: string) => boolean;
  readonly #previousPeerId: string | undefined;
  readonly #initialHostPeerId: string | undefined;
  readonly #role: FlowRole;
  readonly #reclaim: boolean;
  readonly #seat: string;
  #groupIdentity:
    | {
        readonly key: string;
        readonly signChallenge: (challenge: {
          readonly nonce: string;
          readonly roomId: string;
          readonly peerId: string;
        }) => Promise<string>;
      }
    | undefined;
  /** The pending key-signed actions, one per outstanding challenge request (ADR 0069). */
  #pendingKeyActions: Array<{
    readonly action: 'knock' | 'identity' | 'bind';
    readonly previous?: string;
    readonly requested?: readonly string[];
    readonly knockOptions?: {
      readonly kind?: string;
      readonly agent?: boolean;
      readonly name?: string;
      readonly model?: string;
      readonly operator?: string;
    };
  }> = [];
  /** True once this session knows the room wants per-group keys (charter or refusal). */
  #keyGroupKnown = false;
  #ownPeerId: string;
  /** The engine host, when this browser is the state host (or was promoted to one). */
  #host: FlowHost | null = null;
  /** The replica, for participants (failover may promote it to the host role). */
  #peer: FlowPeer | null = null;
  #failover: HostFailover;
  readonly #listeners = new Set<(view: FlowView) => void>();
  /** Listeners told when the knock-only link epoch changes (ADR 0070); a catalogue republishes. */
  readonly #knockLinkListeners = new Set<(epoch: number) => void>();
  #knockEpochSeen = 0;
  #refusal = '';
  /** Counts refusals as they arrive; the view's `refusalId` tells a new refusal from an old one. */
  #refusalId = 0;
  /** The command the latest refusal answered, kept with `refusalId` for surfaces to match. */
  #refusedCommand: RefusedCommand | null = null;
  /** The engine's sentence for the latest refusal, when it gave one. */
  #refusalDetail = '';
  /** The step the latest refusal belongs to: a step change clears the refusal. */
  #refusalStep = '';
  /** The last refusal object the peer handed over, so one refusal is counted once. */
  #seenRefusal: object | null = null;
  /** The ink new notes take (0–5), or null to leave them in the author's own ink. */
  #preferredInk: number | null = null;
  /**
   * The events this participant applied, for the activity view and for tests. The host reads
   * its own log; a participant keeps the applied stream here.
   */
  #log: SequencedEvent[] = [];
  #stopped = false;

  /** How many snapshot requests this session sent (diagnostics and tests). */
  snapshotRequests = 0;

  constructor(options: FlowSessionOptions) {
    this.#ownPeerId = options.ownPeerId;
    this.#sessionId = options.sessionId;
    this.#transport = options.transport;
    this.#ownName = options.ownName ?? options.ownPeerId;
    this.#now = options.now ?? Date.now;
    this.#hostNow = options.hostNow ?? options.now ?? Date.now;
    this.#hostOffset = options.hostOffset ?? (() => 0);
    this.#stateHostAgent = options.stateHostAgent ?? false;
    this.#stateHostCapabilities = options.stateHostCapabilities;
    this.#stateHostModel = options.stateHostModel;
    this.#stateHostOperator = options.stateHostOperator;
    this.#assembly = options.assembly;
    this.#roomHostPeer = options.roomHostPeer;
    this.#presence = options.presence;
    this.#present = options.present ?? (() => true);
    this.#previousPeerId = options.previousPeerId;
    this.#initialHostPeerId = options.hostPeerId;
    this.#role = options.role;
    this.#reclaim = options.reclaim === true && options.role !== 'state-host';
    this.#seat =
      options.seatSecret ?? seatSecretFromBytes(crypto.getRandomValues(new Uint8Array(32)));
    this.#groupIdentity = options.groupIdentity;
    if (options.role === 'state-host') {
      this.#host = this.#createEngineHost(options.ownPeerId);
      if (options.groupIdentity !== undefined) {
        // A key group's state host holds a seat too, so it can bind its per-group key.
        this.#host.admitPeer(options.ownPeerId, this.#ownName, { seat: seatHash(this.#seat) });
      }
      if (options.resume !== undefined) {
        this.#host.adopt(options.resume.state, options.resume.log ?? [], {
          name: this.#ownName,
          ownerReclaim: true,
        });
        const previous = options.resume.previousPeerId ?? '';
        if (previous !== '' && previous !== this.#ownPeerId) {
          this.#host.rekey(previous, this.#ownPeerId, this.#ownName);
        }
      }
      if (this.#groupIdentity !== undefined) void this.bindKey();
    } else {
      this.#peer = this.#createEnginePeer(options.ownPeerId, options.hostPeerId);
    }
    this.#knockEpochSeen = this.#state().knockEpoch ?? 0;
    this.#failover = this.#createFailover(options.role, options.hostPeerId);
    if (options.role === 'state-host') {
      const host = this.#host;
      if (host !== null) {
        if (options.resume !== undefined) this.#failover.resumeHost(host);
        else this.#failover.startHost(host);
        if (options.resume !== undefined) this.#announce();
      }
    } else {
      this.#failover.watch();
    }
  }

  #createEngineHost(stateHost: string): FlowHost {
    return new FlowHost({
      sessionId: this.#sessionId,
      stateHost,
      transport: this.#transport,
      clock: { now: this.#hostNow },
      stateHostName: this.#ownName,
      // The state host is the room's host unless the page names the person the duties were
      // delegated from (a guest running the engine on the elected host's behalf).
      roomHost: this.#roomHostPeer ?? stateHost,
      stateHostAgent: this.#stateHostAgent,
      ...(this.#stateHostCapabilities !== undefined
        ? { stateHostCapabilities: this.#stateHostCapabilities }
        : {}),
      ...(this.#stateHostModel !== undefined ? { stateHostModel: this.#stateHostModel } : {}),
      ...(this.#stateHostOperator !== undefined
        ? { stateHostOperator: this.#stateHostOperator }
        : {}),
      ...(this.#assembly !== undefined ? { assembly: this.#assembly } : {}),
      selfPeerId: stateHost,
      addressTo: (peer) => peer,
      checkCommand: checkCommandPlans,
    });
  }

  #createEnginePeer(ownPeerId: string, hostPeerId: string | undefined): FlowPeer {
    return new FlowPeer({
      sessionId: this.#sessionId,
      // The host's own socket when the page knows it; the label is only a placeholder for a
      // replica that has not heard a heartbeat yet (a heartbeat or snapshot names the host).
      stateHost: hostPeerId ?? 'host',
      transport: this.#transport,
      selfPeerId: ownPeerId,
      ...(this.#assembly !== undefined ? { assembly: this.#assembly } : {}),
      addressHost: () => this.#peer?.peerId ?? 'host',
    });
  }

  #createFailover(role: FlowRole, hostPeerId: string | undefined): HostFailover {
    return new HostFailover({
      role,
      ownPeerId: this.#ownPeerId,
      ...(hostPeerId !== undefined ? { hostPeerId } : {}),
      ownName: this.#ownName,
      seatSecret: this.#seat,
      now: this.#now,
      ...(this.#presence !== undefined ? { presence: this.#presence } : {}),
      present: this.#present,
      ...(this.#previousPeerId !== undefined ? { previousPeerId: this.#previousPeerId } : {}),
      reclaim: this.#reclaim,
      link: {
        send: (peer, body) => this.#send(peer, body),
        broadcast: (body) => this.#broadcast(body),
      },
      state: () => this.#state(),
      host: () => this.#host,
      participantLog: () => this.#log,
      followHost: (peer) => this.#peer?.setHost(peer),
      resync: () => this.resync(),
      announce: () => this.#announce(),
      electDeputy: () => this.electDeputy(),
      becomeHost: (state, log, ownerReclaim) => this.#becomeHost(state, log, ownerReclaim),
      admitSelf: (seat) => this.admitPeer(this.#ownPeerId, this.#ownName, undefined, { seat }),
    });
  }

  /** Every view change, including those caused by inbound events. */
  onChange(listener: (view: FlowView) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  onPromotion(listener: (info: PromotionInfo) => void): () => void {
    return this.#failover.onPromotion(listener);
  }

  /**
   * Subscribe to knock-only link changes (ADR 0070 §4): fires with the new knock epoch when
   * the room rotates its `#n=` link or a promoted host adopts a newer one. The catalogue
   * (ADR 0072) republishes the knock key on this; the page rebuilds its copy link too.
   */
  onKnockLinkChanged(listener: (epoch: number) => void): () => void {
    this.#knockLinkListeners.add(listener);
    return () => this.#knockLinkListeners.delete(listener);
  }

  /** The room's current knock-only link epoch (ADR 0070). */
  get knockEpoch(): number {
    return this.#state().knockEpoch ?? 0;
  }

  /** Rotate the knock-only link (`host:admit`, ADR 0070 §4): increments the knock epoch. */
  rotateKnockLink(): void {
    this.command({ type: 'rotateKnockLink' });
  }

  get promotions(): Array<PromotionInfo & { readonly at: number }> {
    return this.#failover.promotions;
  }

  get ownPeerId(): string {
    return this.#ownPeerId;
  }

  /** The opaque socket this session speaks from (the room's id for this browser). */
  get ownSocket(): string {
    return this.#ownPeerId;
  }

  /** The host this browser addresses (itself when it is the host). */
  get hostPeerId(): string {
    return this.#failover.hostPeerId;
  }

  /** True when this browser carries the state host role now (it may have been promoted). */
  get isHost(): boolean {
    return this.#host !== null;
  }

  /** True when this peer is on the relay now (false for others in headless mode). */
  present(peer: string): boolean {
    return this.#failover.present(peer);
  }

  get term(): number {
    return this.#failover.term;
  }

  /** The deputy the current host announced, if any. */
  get deputy(): string | null {
    return this.#failover.deputy;
  }

  /** Commands this host has not yet had acknowledged by the deputy. */
  get pending(): readonly SequencedEvent[] {
    return this.#failover.pending;
  }

  /** True when this browser has not heard from its host past the silence window. */
  get degraded(): boolean {
    return this.#failover.degraded;
  }

  /** The session state this browser holds. */
  get state(): SessionState {
    return this.#state();
  }

  /**
   * The events this browser holds: the host's full log, or a participant's collected stream
   * (from its join). A participant that adopted a snapshot starts after that seq — the export
   * stays complete because the snapshot's `outputs` carries the whole record.
   */
  get log(): readonly SequencedEvent[] {
    return this.#host ? this.#host.log : this.#log;
  }

  /** The seat secret this session holds; the page keeps it so a reload can prove the seat. */
  get seatSecret(): string {
    return this.#seat;
  }

  #state(): SessionState {
    return this.#host ? this.#host.state : (this.#peer?.state as SessionState);
  }

  /** Send one body to `peer`, unless it is this session's own socket (a host is the room). */
  #send(peer: string, body: Record<string, unknown>): void {
    if (peer === '' || peer === this.#ownPeerId) return;
    this.#transport.send(peer, body);
  }

  /** One body leaving this session for the whole room. */
  #broadcast(body: Record<string, unknown>): void {
    this.#transport.broadcast(body);
  }

  /** The room host's absence, or null while the room host is in the room. */
  ownerAway(): OwnerAwayView | null {
    return this.#failover.ownerAway();
  }

  /** The degradation line the page shows. */
  degradation(): DegradationView {
    return this.#failover.degradation();
  }

  /**
   * The latest refusal without projecting a view: `id` moves on with every arrival, so a caller
   * that noted it before sending a command can tell whether this command was refused.
   */
  get latestRefusal(): { readonly id: number; readonly reason: string; readonly detail: string } {
    return { id: this.#refusalId, reason: this.#refusal, detail: this.#refusalDetail };
  }

  /** The current view (the same object `onChange` delivers). */
  view(): FlowView {
    return projectView(this.#state(), {
      peer: this.#ownPeerId,
      now: this.#now(),
      hostOffset: this.#hostOffset(),
      refusal: {
        reason: this.#refusal,
        ...(this.#refusalDetail !== '' ? { detail: this.#refusalDetail } : {}),
        id: this.#refusalId,
        command: this.#refusedCommand,
      },
      log: this.log,
    });
  }

  // ------------------------------------------------------------------ failover

  /** Choose (or keep) a deputy from the people the transport knows about. */
  electDeputy(): void {
    this.#failover.electDeputy();
  }

  /**
   * The question the watchdog asks: has the host been silent past the window, and does this
   * node take over? Carrying no timer of its own is what lets a test move a fake clock and ask
   * exactly what the watchdog asks.
   */
  checkHostLoss(): void {
    this.#failover.checkHostLoss();
  }

  /** Follow another peer's promotion: address it, and ask for the state this node missed. */
  follow(host: string): void {
    this.#failover.follow(host);
  }

  /**
   * Learn the host's address when the room learns it (a guest that was created before anyone
   * was admitted). A participant that was told at construction keeps that host until a
   * heartbeat or a migration moves it: a late hint must not make it drop the stream it is
   * following.
   */
  setHostHint(peer: string): void {
    this.#failover.setHostHint(peer);
  }

  /** Ask the host for a snapshot (a rejoin, a gap, a new host). */
  resync(): void {
    this.snapshotRequests += 1;
    this.#peer?.resync();
  }

  /** Answer a host challenge with the group key: knock, claim the seat, or bind the key. */
  async #answerChallenge(nonce: string, purpose?: 'knock' | 'identity' | 'bind'): Promise<void> {
    const identity = this.#groupIdentity;
    if (identity === undefined || this.#peer === null) return;
    const index =
      purpose === undefined
        ? 0
        : this.#pendingKeyActions.findIndex((candidate) => candidate.action === purpose);
    if (index < 0) return;
    const pending = this.#pendingKeyActions.splice(index, 1)[0];
    if (pending === undefined) return;
    const sig = await identity.signChallenge({
      nonce,
      roomId: this.#sessionId,
      peerId: this.#ownPeerId,
    });
    if (pending.action === 'knock') {
      const options = pending.knockOptions ?? {};
      this.#peer.knock(
        pending.requested ?? [],
        options.kind,
        options.agent ?? false,
        options.name ?? this.#ownName,
        seatHash(this.#seat),
        options.model,
        options.operator,
        identity.key,
        sig,
      );
      return;
    }
    if (pending.action === 'identity') {
      this.#peer.identityKey(pending.previous ?? '', identity.key, sig, undefined, this.#seat);
      return;
    }
    this.#peer.command({ type: 'bindKey', key: identity.key, sig });
  }

  /**
   * Bind this member's per-group key while holding a seat (ADR 0069 §2). The host challenge is
   * signed on this device; the state host verifies it before the engine records the binding.
   */
  bindKey(): void {
    const identity = this.#groupIdentity;
    if (identity === undefined) return;
    if (this.#host !== null) {
      void this.#host
        .bindOwnKey(this.#ownPeerId, identity.key, identity.signChallenge)
        .then((outcome) => {
          if (!outcome.accepted)
            this.#refuse(outcome.reason ?? 'key-required', {
              type: 'bindKey',
              key: identity.key,
              sig: '',
            });
          this.#announce();
        });
      return;
    }
    if (this.#peer === null) return;
    this.#pendingKeyActions.push({ action: 'bind' });
    this.#peer.requestChallenge('bind');
  }

  /**
   * A rejoin: this browser is back on a new socket after a refresh or a network change. It
   * asks the host to move the person the room knew (`previous`) to this socket and then asks
   * for the state it missed — the same group, the same notes, the same seat.
   */
  rejoin(previous: string = this.#previousPeerId ?? ''): void {
    const keyGroup = charterOf(this.#state())?.identity === 'keys' || this.#keyGroupKnown;
    if (this.#groupIdentity !== undefined && this.#host === null && previous !== '' && keyGroup) {
      this.#pendingKeyActions.push({ action: 'identity', previous });
      this.#peer?.requestChallenge('identity');
      return;
    }
    this.#failover.rejoin(previous);
  }

  /**
   * Seed this returning tab with the owner's last committed state from this device's encrypted
   * store (ADR 0033 amendment). It is only a base for reclaiming an empty room when alone (or
   * with agents only): a live host's newer snapshot replaces it, and once this browser is the
   * state host the saved copy is no longer used.
   */
  restoreSaved(saved: {
    readonly state: SessionState;
    readonly log?: readonly SequencedEvent[];
  }): void {
    if (this.#host !== null || saved.state.stopped) return;
    if (saved.state.seq <= 0 || saved.state.seq <= this.#state().seq) return;
    const snapshot = snapshotOf(saved.state, saved.state.updatedAt);
    const log = [...(saved.log ?? [])]
      .filter((event) => event.seq >= 1 && event.seq <= saved.state.seq)
      .sort((first, second) => first.seq - second.seq);
    this.#log = log;
    this.#failover.noteSavedSeq(saved.state.seq);
    this.#peer?.receive({ from: '', body: { type: 'flow-snapshot', snapshot } });
    this.#failover.receiveReplica('', { type: 'flow-replicate', snapshot });
    this.#announce();
  }

  /**
   * Rebuild this session under a new relay socket (a reconnect replaces the socket, not the
   * person). A guest starts a fresh replica under the new socket and claims its identity; a
   * state host resumes the state it carries, moving its own member to the new socket and
   * announcing this host to the room. Listeners, options and the seat secret stay.
   */
  rebind(ownPeerId: string): void {
    if (this.#stopped) return;
    if (this.#role === 'participant') {
      this.#keyGroupKnown = this.#keyGroupKnown || charterOf(this.#state())?.identity === 'keys';
      this.#failover.close();
      this.#ownPeerId = ownPeerId;
      this.#host = null;
      this.#log = [];
      this.#resetViewState();
      this.#peer = this.#createEnginePeer(ownPeerId, this.#initialHostPeerId);
      this.#failover = this.#createFailover('participant', this.#initialHostPeerId);
      this.#failover.watch();
      this.#announce();
      return;
    }
    const state = this.#state();
    const log = [...this.log];
    const previousPeerId = this.#ownPeerId;
    this.#failover.close();
    this.#ownPeerId = ownPeerId;
    this.#peer = null;
    this.#log = [];
    this.#resetViewState();
    const host = this.#createEngineHost(ownPeerId);
    host.adopt(state, log, { name: this.#ownName, ownerReclaim: true });
    if (previousPeerId !== '' && previousPeerId !== ownPeerId) {
      host.rekey(previousPeerId, ownPeerId, this.#ownName);
    }
    this.#host = host;
    this.#failover = this.#createFailover('state-host', ownPeerId);
    this.#failover.resumeHost(host);
    this.#announce();
  }

  #resetViewState(): void {
    this.snapshotRequests = 0;
    this.#refusal = '';
    this.#refusalId = 0;
    this.#refusedCommand = null;
    this.#refusalStep = '';
    this.#seenRefusal = null;
    this.#preferredInk = null;
  }

  /** This deputy becomes the state host, on its own socket, with the state it replicated. */
  #becomeHost(
    state: SessionState,
    log: readonly SequencedEvent[],
    ownerReclaim: boolean,
  ): FlowHost | null {
    const host = new FlowHost({
      sessionId: this.#sessionId,
      stateHost: this.#ownPeerId,
      transport: this.#transport,
      clock: { now: this.#now },
      stateHostName: this.#ownName,
      selfPeerId: this.#ownPeerId,
      ...(this.#assembly !== undefined ? { assembly: this.#assembly } : {}),
      addressTo: (candidate) => candidate,
      checkCommand: checkCommandPlans,
    });
    // The events this node replicated are its history: handing them over lets the promoted
    // host keep replicating it to its own deputy (ADR 0026), rather than starting a log that
    // skips everything the room already saw.
    // A state at seq 0 is nothing the room said (a returning owner that reclaims a room nobody
    // had run yet): the new host's own bootstrap — itself, named, as the room's host — is the
    // room. Anything else is adopted, and a node with no roster entry of its own yet is
    // admitted under its display name, never its socket id.
    if (state.seq > 0) {
      host.adopt(state, log, {
        name: this.#ownName,
        ...(ownerReclaim ? { ownerReclaim: true } : {}),
      });
    }
    this.#log = [...(log ?? this.#log)].slice(-500);
    this.#host = host;
    this.#peer = null;
    return host;
  }

  // ------------------------------------------------------------ commands

  /** Handle one inbound flow body from `from` (the page's `onApp`). */
  receive(from: string, body: Record<string, unknown>): void | Promise<void> {
    if (this.#stopped) return;
    if (body['type'] === 'flow-challenge' && typeof body['nonce'] === 'string') {
      const host = this.#failover.hostPeerId;
      if (host === '') {
        // Before a snapshot or election beat names the host, the first challenge names it;
        // once known, every later challenge must come from that same socket.
        this.setHostHint(from);
      } else if (from !== host) {
        return;
      }
      const purpose = body['purpose'];
      void this.#answerChallenge(
        body['nonce'],
        purpose === 'knock' || purpose === 'identity' || purpose === 'bind' ? purpose : undefined,
      );
      return;
    }
    this.#failover.onInbound(from);
    if (this.#failover.receiveControl(from, body)) return;
    // A replica's own traffic first, whoever this node is: an acknowledgement comes back from
    // the deputy to the host, and it is not the view layer's business.
    if (this.#failover.receiveReplica(from, body)) {
      this.#failover.noteReplicaTraffic();
      this.#announce();
      return;
    }
    if (this.#host) {
      // The state host's own engine: failover first (an acknowledgement, a gap report, a
      // deputy's snapshot), then the engine — commands go through the commit rule, everything
      // else (a knock, a snapshot request, an identity claim) is applied here.
      if (this.#failover.receiveHostResilience(from, body)) return;
      const pending = this.#host.receive({ from, body });
      if (pending !== undefined) {
        return Promise.resolve(pending).then(() => this.#announce());
      }
      this.#announce();
      return;
    }
    if (this.#peer) {
      const type = String(body['type'] ?? '');
      // A snapshot answer says whose it is: this session's own `from` when it was sent, and —
      // for a host that stamps nothing — the socket it arrived from. A browser that never
      // learned which socket the host speaks from learns it here, and anything the host sent
      // before this frame is answered by the snapshot itself.
      if (type === 'flow-snapshot') {
        const stamped = typeof body['host'] === 'string' ? body['host'] : '';
        const owner = stamped !== '' ? stamped : from;
        if (owner !== '' && owner !== this.#failover.hostPeerId) {
          this.#failover.learnHost(owner);
        }
      }
      this.#peer.receive({ from, body });
      // A refusal the host sent back (a capability this browser did not know it lacked, an
      // excluded step) is the sender's own business: show it like a local one.
      const refusal = this.#peer.lastRefusal;
      if (refusal && refusal !== this.#seenRefusal) {
        this.#seenRefusal = refusal;
        this.#refuse(
          refusal.reason,
          {
            type: refusal.command,
            ...(refusal.artifactId !== undefined ? { artifactId: refusal.artifactId } : {}),
            ...(refusal.noteId !== undefined ? { noteId: refusal.noteId } : {}),
          },
          refusal.detail,
        );
      }
      for (const event of this.#peer.lastApplied) this.#log.push(event);
      if (from === this.#failover.hostPeerId || type === 'flow-snapshot') {
        this.#failover.noteTraffic();
      }
      // A nomination that arrived before this stream left the deputy holding less than the
      // room: keep its replica at least as current as the view, so a promotion resumes here.
      this.#failover.adoptRoomState(type === 'flow-snapshot');
      this.#announce();
      return;
    }
    if (from === this.#failover.hostPeerId) this.#failover.noteTraffic();
  }

  /**
   * Start a session: a structure's plan (a string of one entry), an explicit string plan, or
   * the ledger-seeded fallback.
   */
  start(structureId: string, plan?: LsStringPlan, ledger?: Ledger): void {
    if (plan !== undefined) this.command(build.startString(plan, ledger));
    else this.command(build.startString(planForStructure(structureId), ledger));
  }

  /** Send a command; a refusal is remembered for the view. */
  command(command: Command): void {
    if (this.#host) {
      // One refusal speaks for one command: the host path owns the view's answer, and it must
      // not keep the previous one when this command succeeds.
      this.#refusal = '';
      // Recording a listed charter decision generates an Ed25519 catalogue keypair first
      // (ADR 0072 §2), so that one command path is asynchronous; normal commands stay sync.
      if (this.#host.needsCatalogueKey(this.#ownPeerId, command)) {
        void this.#host.runAsync(this.#ownPeerId, command).then((result) => {
          trace('host-command', {
            command: command.type,
            accepted: result.accepted,
            reason: result.accepted ? '' : result.reason,
          });
          if (!result.accepted) this.#refuse(result.reason ?? 'invalid', command, result.detail);
          this.#announce();
        });
        return;
      }
      const result = this.#host.run(this.#ownPeerId, command);
      trace('host-command', {
        command: command.type,
        accepted: result.accepted,
        reason: result.accepted ? '' : result.reason,
      });
      if (!result.accepted) this.#refuse(result.reason ?? 'invalid', command, result.detail);
      this.#announce();
      return;
    }
    if (!this.#peer) return;
    this.#refusal = '';
    // A participant knows what its own capabilities allow: it can refuse locally, before
    // asking the host. The host still checks (a peer can lie about its own capabilities).
    const me = this.#state().roster.find((member) => member.peer === this.#ownPeerId);
    // A relayed write is evaluated by the engine as the target author: the sender needs
    // `relay`, not the command's own capability (which the target must hold).
    const relayFor = 'relayFor' in command ? command.relayFor : undefined;
    const needed = relayFor !== undefined ? 'relay' : COMMAND_CAPABILITY[command.type];
    if (needed && !(me?.capabilities.includes(needed) ?? false)) {
      this.#refuse('missing-capability', command);
    } else {
      this.#peer.command(command);
    }
    this.#announce();
  }

  /**
   * Use this per-group key for future challenges (ADR 0069): a browser that only learned
   * the group needs keys from a `key-required` refusal resolves its passkey or device key and
   * attaches it here before knocking again.
   */
  setGroupIdentity(identity: {
    readonly key: string;
    readonly signChallenge: (challenge: {
      readonly nonce: string;
      readonly roomId: string;
      readonly peerId: string;
    }) => Promise<string>;
  }): void {
    this.#groupIdentity = identity;
    this.#keyGroupKnown = true;
  }

  /** Tell the host this person is waiting, with a scope request (participants only). */
  knock(
    requested: readonly string[] = [],
    options: {
      readonly kind?: string;
      readonly agent?: boolean;
      readonly name?: string;
      readonly model?: string;
      readonly operator?: string;
    } = {},
  ): void {
    if (this.#host) return;
    if (this.#groupIdentity !== undefined) {
      this.#pendingKeyActions.push({ action: 'knock', requested, knockOptions: options });
      this.#peer?.requestChallenge('knock');
      return;
    }
    this.#peer?.knock(
      requested,
      options.kind,
      options.agent ?? false,
      options.name ?? this.#ownName,
      seatHash(this.#seat),
      options.model,
      options.operator,
    );
  }

  /** The state host admits a peer (the room's own admission); failover follows. */
  admitPeer(
    peer: string,
    name: string,
    capabilities?: readonly string[],
    options: {
      readonly agent?: boolean;
      readonly seat?: string;
      readonly model?: string;
      readonly operator?: string;
    } = {},
  ): void {
    // `capabilities` undefined lets the engine apply the knock-based defaults (an agent's
    // scopes differ from a person's); an explicit list, even empty, is used verbatim.
    this.#host?.admitPeer(peer, name, {
      ...(capabilities !== undefined ? { capabilities: [...capabilities] } : {}),
      ...(options.agent !== undefined ? { agent: options.agent } : {}),
      ...(options.seat !== undefined ? { seat: options.seat } : {}),
      ...(options.model !== undefined ? { model: options.model } : {}),
      ...(options.operator !== undefined ? { operator: options.operator } : {}),
    });
    this.#announce();
    this.#failover.electDeputy();
  }

  /** The state host drops a knock its door already answered (the room's own authority). */
  dropKnock(peer: string): void {
    this.#host?.dropKnock(peer);
    this.#announce();
  }

  /** On a summary screen, run `structureId` next instead (`changeNext`). */
  changeNext(structureId: string): void {
    const command = changeNextCommand(this.#state(), structureId);
    if (command) this.command(command);
  }

  /** Ask the room to change the process by consent (ADR 0054). */
  proposeProcessChange(options: {
    readonly kind: ProcessChangeKind;
    readonly minutes?: number;
    readonly text?: string;
    /** `next-structure`: the structure to run next instead (on a summary screen). */
    readonly structureId?: string;
    /** `return-note`: the withheld card the room is asked to return (ADR 0064 §1). */
    readonly noteId?: string;
    /** Removal kinds (ADR 0065): the member concerned, repair account and review date. */
    readonly member?: string;
    readonly repair?: 'declined' | 'held' | 'not-offered';
    readonly review?: string;
    readonly relayFor?: string;
  }): void {
    if (options.kind === 'next-structure') {
      const next =
        options.structureId === undefined
          ? undefined
          : changeNextCommand(this.#state(), options.structureId);
      if (next === undefined || next.type !== 'changeNext') {
        this.#refuse('invalid', {
          type: 'proposeProcessChange',
          kind: 'next-structure',
        });
        this.#announce();
        return;
      }
      this.command({
        type: 'proposeProcessChange',
        kind: 'next-structure',
        entry: next.entry,
        ...(next.structure !== undefined ? { structure: next.structure } : {}),
        ...(next.following !== undefined ? { following: next.following } : {}),
      });
      return;
    }
    this.command({
      type: 'proposeProcessChange',
      kind: options.kind,
      ...(options.minutes !== undefined ? { minutes: options.minutes } : {}),
      ...(options.text !== undefined ? { text: options.text } : {}),
      ...(options.noteId !== undefined ? { noteId: options.noteId } : {}),
      ...(options.member !== undefined ? { member: options.member } : {}),
      ...(options.repair !== undefined ? { repair: options.repair } : {}),
      ...(options.review !== undefined ? { review: options.review } : {}),
      ...(options.relayFor !== undefined ? { relayFor: options.relayFor } : {}),
    });
  }

  /** Answer a removal change in the person concerned's own words (ADR 0065 §1). */
  respondToRemoval(changeId: string, text: string): void {
    this.command({ type: 'respondToRemoval', changeId, text });
  }

  /** Raise, change or withdraw a need flag on another author's card (ADR 0064 §2). */
  flagNote(artifactId: string, noteId: string, need: FlagNeed | null, relayFor?: string): void {
    this.command({
      type: 'flagNote',
      artifactId,
      noteId,
      need,
      ...(relayFor !== undefined ? { relayFor } : {}),
    });
  }

  /** The ink new notes take (0–5), or null when new notes keep their author's own ink. */
  get preferredInk(): number | null {
    return this.#preferredInk;
  }

  /** Choose the ink new notes take (0–5), or clear the choice with null. */
  setPreferredInk(ink: number | null): void {
    if (ink !== null && (!Number.isInteger(ink) || ink < 0 || ink > 5)) {
      throw new RangeError('preferred ink is a whole number from 0 to 5');
    }
    this.#preferredInk = ink;
  }

  /** The kind of a current-step artifact, so `preferredInk` applies only to notes artifacts. */
  #artifactKind(artifactId: string): string | undefined {
    const state = this.#state();
    const here = currentStep(state)?.artifacts.find((artifact) => artifact.id === artifactId);
    if (here !== undefined) return here.kind;
    return currentStructure(state)
      ?.steps.flatMap((step) => step.artifacts)
      .find((artifact) => artifact.id === artifactId)?.kind;
  }

  /**
   * Add one note card to the current step's board; `attachedTo` hangs it on an `attachTo` card.
   * The optional trailing options carry a slotted card's `slot` (ADR 0035 §8), a commitment's
   * `due` date (ADR 0035 §11), a reply target `replyTo` and an explicit `ink` (ADR 0041),
   * leaving existing call sites unchanged. Without an explicit `ink`, a notes artifact takes
   * this person's `preferredInk` when one is set.
   */
  saveNote(
    artifactId: string,
    text: string,
    attachedTo?: string,
    broughtFrom?: NoteOrigin,
    options: {
      readonly slot?: string;
      readonly due?: string;
      readonly review?: string;
      readonly driver?: string;
      /** Who follows the proposal up, or `none yet` (ADR 0079). */
      readonly followUp?: string;
      readonly source?: CardSource;
      readonly rule?: 'lazy-consent';
      readonly roomRule?: RoomRule;
      readonly charter?: Charter;
      readonly relayFor?: string;
      readonly ink?: number;
      readonly replyTo?: string;
    } = {},
  ): void {
    const ink =
      options.ink ??
      (this.#preferredInk !== null && this.#artifactKind(artifactId) === 'notes'
        ? this.#preferredInk
        : undefined);
    this.command({
      type: 'postNote',
      artifactId,
      text,
      ...(attachedTo !== undefined ? { attachedTo } : {}),
      ...(broughtFrom !== undefined ? { broughtFrom } : {}),
      ...(options.slot !== undefined ? { slot: options.slot } : {}),
      ...(options.due !== undefined && options.due !== '' ? { due: options.due } : {}),
      ...(options.review !== undefined && options.review !== '' ? { review: options.review } : {}),
      ...(options.driver !== undefined && options.driver !== '' ? { driver: options.driver } : {}),
      ...(options.followUp !== undefined && options.followUp !== ''
        ? { followUp: options.followUp }
        : {}),
      ...(options.source !== undefined ? { source: options.source } : {}),
      ...(options.rule !== undefined ? { rule: options.rule } : {}),
      ...(options.roomRule !== undefined ? { roomRule: options.roomRule } : {}),
      ...(options.charter !== undefined ? { charter: options.charter } : {}),
      ...(options.relayFor !== undefined ? { relayFor: options.relayFor } : {}),
      ...(options.replyTo !== undefined ? { replyTo: options.replyTo } : {}),
      ...(ink !== undefined ? { ink } : {}),
    });
  }

  // -------------------------------------------------------------- view

  /**
   * Drop a refusal once this peer has moved to another step (a refusal answers one step).
   * Every state change calls this; the projection itself never clears it.
   */
  #refreshRefusal(): void {
    if (
      this.#refusal !== '' &&
      stepIdentityOf(this.#state(), this.#ownPeerId) !== this.#refusalStep
    ) {
      this.#refusal = '';
      this.#refusedCommand = null;
      this.#refusalStep = '';
    }
  }

  /** Show a refusal in the view; each one is a new arrival, so `refusalId` moves on. */
  #refuse(reason: string, command?: Command | RefusedCommand, detail?: string): void {
    this.#refusal = reason;
    this.#refusalDetail = detail ?? '';
    this.#refusalId += 1;
    this.#refusedCommand = command === undefined ? null : refusedCommandOf(command);
    this.#refusalStep = stepIdentityOf(this.#state(), this.#ownPeerId);
  }

  /** The view the page renders: the host's own engine view, or the participant replica's. */
  #announce(): void {
    this.#refreshRefusal();
    this.#failover.captureStep(this.#state());
    const knockEpoch = this.#state().knockEpoch ?? 0;
    if (knockEpoch !== this.#knockEpochSeen) {
      this.#knockEpochSeen = knockEpoch;
      for (const listener of this.#knockLinkListeners) listener(knockEpoch);
    }
    const view = this.view();
    for (const listener of this.#listeners) listener(view);
  }

  /** Leave the room: stop the watchdog and forget the listeners. */
  close(): void {
    this.#stopped = true;
    this.#failover.close();
    this.#listeners.clear();
  }
}

/** The capability a command needs, exposed for the UI's disabled states. */
export function capabilityFor(type: Command['type']): string | null {
  return COMMAND_CAPABILITY[type] ?? null;
}

/** True when `value` is a capability the engine knows (for knock requests). */
export { isCapability };
