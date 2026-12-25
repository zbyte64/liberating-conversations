/**
 * The room page's flow state: what the facilitator console, the participant view and the
 * shared All view render, kept independent of Svelte and of the browser.
 *
 * The store wraps an engine `FlowHost` (when this browser is the state host) or a `FlowPeer`
 * (everyone else) and exposes one observable object: the session state plus the derived
 * views. The transport is injected, so the same code is driven by a fake in
 * `apps/web/test/flow-session.test.ts` and by the sealed `app` channel in the page.
 *
 * The tests assert the views a person actually sees: the facilitator's step and timer
 * controls, "my group", "my notes", "time left", and the shared harvest — for every role,
 * before and after the session starts.
 */
import {
  COMMAND_CAPABILITY,
  FlowHost,
  FlowPeer,
  isCapability,
  currentStep,
  currentStructure,
  type CarryOver,
  build,
  type Command,
  type FlowTransport,
  type Gate,
  type Ledger,
  type LsStringPlan,
  type NoteOrigin,
  type ProcessChangeKind,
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
  structurePlanSchema,
  type LsString,
  type StructureDefinition,
} from '@libcon/structures';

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

/** Check one plan: schema-valid, and a library id must match the library up to overrides. */
function checkStructurePlan(
  input: unknown,
  string?: LsStringPlan,
  entry?: LsStringPlan['steps'][number],
): string | undefined {
  const parsed = structurePlanSchema.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue?.path.length ? `${issue.path.join('.')}: ` : '';
    return `invalid structure plan: ${where}${issue?.message ?? 'malformed'}`;
  }
  const plan = parsed.data;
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

/** Validate every plan a command carries (`start`, `proposeString`, `changeNext`). */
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

/** The flow session behind one room page. */
export class FlowSession {
  readonly #ownPeerId: string;
  /** The engine host, when this browser is the state host (Phase 4 may make it one). */
  #host: FlowHost | null;
  /** The replica, for participants (Phase 4 may hand over the role from it). */
  #peer: FlowPeer | null;
  readonly #transport: FlowTransport;
  readonly #sessionId: string;
  readonly #ownName: string;
  readonly #now: () => number;
  readonly #hostOffset: () => number;
  readonly #listeners = new Set<(view: FlowView) => void>();
  #refusal = '';
  /** Counts refusals as they arrive; the view's `refusalId` tells a new refusal from an old one. */
  #refusalId = 0;
  /** The command the latest refusal answered, kept with `refusalId` for surfaces to match. */
  #refusedCommand: RefusedCommand | null = null;
  /** The step the latest refusal belongs to: a step change clears the refusal. */
  #refusalStep = '';
  /** The last refusal object the peer handed over, so one refusal is counted once. */
  #seenRefusal: object | null = null;
  #unsubscribe: (() => void) | null = null;
  /** Where a host's commands go when the resilience layer owns the command path. */
  #commandHost: ((command: Command) => void) | null = null;
  /** The ink new notes take (0–5), or null to leave them in the author's own ink. */
  #preferredInk: number | null = null;
  /**
   * The events this participant applied, for the activity view. The host reads its own log;
   * a participant has no log of its own, so it keeps the applied stream bounded here (the
   * activity view only ever shows the newest handful). A promoted deputy keeps what it
   * replicated, and the host log takes over.
   */
  #log: SequencedEvent[] = [];

  constructor(options: FlowSessionOptions) {
    this.#ownPeerId = options.ownPeerId;
    this.#now = options.now ?? Date.now;
    this.#hostOffset = options.hostOffset ?? (() => 0);
    this.#transport = options.transport;
    this.#sessionId = options.sessionId;
    this.#ownName = options.ownName ?? options.ownPeerId;
    if (options.role === 'state-host') {
      this.#host = new FlowHost({
        sessionId: options.sessionId,
        stateHost: options.ownPeerId,
        transport: options.transport,
        clock: { now: options.hostNow ?? options.now ?? Date.now },
        stateHostName: options.ownName ?? options.ownPeerId,
        // The state host is the room's host unless the page names the person the duties were
        // delegated from (a guest running the engine on the elected host's behalf).
        roomHost: options.roomHostPeer ?? options.ownPeerId,
        stateHostAgent: options.stateHostAgent ?? false,
        // The socket this host speaks from, and how it addresses peers: by their own socket
        // id. A host that left these at their symbolic defaults would send every reply to
        // `'host'`, an address the app channel cannot resolve — the election, the snapshot
        // answers and every refusal would be dropped after the first round.
        selfPeerId: options.ownPeerId,
        addressTo: (peer) => peer,
        checkCommand: checkCommandPlans,
      });
      this.#peer = null;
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
    } else {
      this.#host = null;
      this.#peer = new FlowPeer({
        sessionId: options.sessionId,
        // The host's own socket when the page knows it; the label is only a placeholder for a
        // replica that has not heard a heartbeat yet (a heartbeat or snapshot names the host).
        stateHost: options.hostPeerId ?? 'host',
        transport: options.transport,
        // A participant addresses its own socket id and sends to whoever is the host now
        // (`followHost`), which the resilience layer keeps current across a migration.
        selfPeerId: options.ownPeerId,
        addressHost: () => this.#peer?.peerId ?? 'host',
      });
      this.#unsubscribe = this.#peer.onChange(() => this.#announce());
    }
  }

  /** Every view change, including those caused by inbound events. */
  onChange(listener: (view: FlowView) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #state(): SessionState {
    return this.#host ? this.#host.state : (this.#peer?.state as SessionState);
  }

  #announce(): void {
    this.refreshRefusal();
    const view = this.view();
    for (const listener of this.#listeners) listener(view);
  }

  /**
   * Drop a refusal once this peer has moved to another step (a refusal answers one step).
   * Every state change calls this; the projection itself never clears it.
   */
  refreshRefusal(): void {
    if (
      this.#refusal !== '' &&
      stepIdentityOf(this.#state(), this.#ownPeerId) !== this.#refusalStep
    ) {
      this.#refusal = '';
      this.#refusedCommand = null;
      this.#refusalStep = '';
    }
  }

  /** Handle a raw flow body from the transport. */
  receive(from: string, body: Record<string, unknown>): void {
    if (this.#host) {
      this.#host.receive({ from, body });
    } else if (this.#peer) {
      this.#peer.receive({ from, body });
      // A refusal the host sent back (a capability this browser did not know it lacked, an
      // excluded step) is the sender's own business: show it like a local one.
      const refusal = this.#peer.lastRefusal;
      if (refusal && refusal !== this.#seenRefusal) {
        this.#seenRefusal = refusal;
        this.#refuse(refusal.reason, {
          type: refusal.command,
          ...(refusal.artifactId !== undefined ? { artifactId: refusal.artifactId } : {}),
          ...(refusal.noteId !== undefined ? { noteId: refusal.noteId } : {}),
        });
      }
    }
    const applied = this.#peer?.lastApplied ?? [];
    if (applied.length > 0) {
      this.#log.push(...applied);
      if (this.#log.length > 500) this.#log = this.#log.slice(-500);
    }
    this.#announce();
  }

  /** The events this session holds, for the activity view and for tests. */
  get log(): readonly SequencedEvent[] {
    return this.#host ? this.#host.log : this.#log;
  }

  /** Tell the host this person is waiting, with a scope request (participants only). */
  knock(
    requested: readonly string[] = [],
    options: {
      readonly kind?: string;
      readonly agent?: boolean;
      readonly name?: string;
      readonly seat?: string;
    } = {},
  ): void {
    this.#peer?.knock(
      requested,
      options.kind,
      options.agent ?? false,
      options.name ?? this.#ownName,
      options.seat,
    );
  }

  /**
   * Ask the state host for its state now. A participant calls this after admission (its
   * replica missed everything that happened before it joined) and whenever it detects a gap.
   */
  resync(): void {
    this.#peer?.resync();
  }

  /** The state host admits a peer (the room's own admission; state host only). */
  admitPeer(
    peer: string,
    name: string,
    capabilities?: readonly string[],
    options: { readonly agent?: boolean; readonly seat?: string } = {},
  ): void {
    // `capabilities` undefined lets the engine apply the knock-based defaults (an agent's
    // scopes differ from a person's); an explicit list, even empty, is used verbatim.
    this.#host?.admitPeer(peer, name, {
      ...(capabilities !== undefined ? { capabilities: [...capabilities] } : {}),
      ...(options.agent !== undefined ? { agent: options.agent } : {}),
      ...(options.seat !== undefined ? { seat: options.seat } : {}),
    });
    this.#announce();
  }

  /** The state host drops a knock its door already answered (state host only). */
  dropKnock(peer: string): void {
    this.#host?.dropKnock(peer);
    this.#announce();
  }

  /**
   * Every peer reads the events the host broadcasts, once the host's local commit rule has
   * let them through (ADR 0026). A page — or a resilience layer standing in for one — calls
   * this after the replicated events were committed, so the room's view moves at the same
   * moment the events reach the wire.
   */
  applyBroadcast(from: string, events: readonly unknown[]): void {
    this.receive(from, { type: 'flow-event', events: [...events] });
  }

  /** Send a command; a refusal is remembered for the view. */
  command(command: Command): void {
    this.#refusal = '';
    if (this.#host) {
      // The resilience layer owns the host's command path (a promoted deputy, the commit
      // rule, the election): it runs the command on exactly this host through
      // `ResilientFlow.command`. A second `FlowHost.run` here would number events the
      // resilience layer never saw.
      if (this.#commandHost) {
        this.#commandHost(command);
        return;
      }
      const result = this.#host.run(this.#ownPeerId, command);
      if (!result.accepted) this.#refuse(result.reason ?? 'invalid', command);
    } else {
      if (!this.#peer) return;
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
    }
    this.#announce();
  }

  /**
   * Run this host's commands through the resilience layer instead of the engine directly.
   * `ResilientFlow` installs it before it wraps the session, so there is one command path for
   * every host — the page's own browser and a browser that promoted itself alike.
   */
  setCommandHost(run: ((command: Command) => void) | null): void {
    this.#commandHost = run;
  }

  /** Show a refusal in the view; each one is a new arrival, so `refusalId` moves on. */
  #refuse(reason: string, command?: Command | RefusedCommand): void {
    this.#refusal = reason;
    this.#refusalId += 1;
    this.#refusedCommand = command === undefined ? null : refusedCommandOf(command);
    this.#refusalStep = stepIdentityOf(this.#state(), this.#ownPeerId);
  }

  /** Record a refusal the resilience path received (it owns the host's command path). */
  noteRefusal(reason: string, command?: Command | RefusedCommand): void {
    this.#refuse(reason, command);
    this.#announce();
  }

  /** Forget the previous refusal: the resilience path resets before each host command. */
  resetRefusal(): void {
    this.#refusal = '';
  }

  // ------------------------------------------------------------ commands

  /** Start a session on one structure (a string of one entry), optionally seeded from a ledger. */
  start(structureId: string, ledger?: Ledger): void {
    this.command(build.startString(planForStructure(structureId), ledger));
  }

  /** On a summary screen, run `structureId` next instead (facilitator, `changeNext`). */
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
      readonly rule?: 'lazy-consent';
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
      ...(options.rule !== undefined ? { rule: options.rule } : {}),
      ...(options.relayFor !== undefined ? { relayFor: options.relayFor } : {}),
      ...(options.replyTo !== undefined ? { replyTo: options.replyTo } : {}),
      ...(ink !== undefined ? { ink } : {}),
    });
  }

  // -------------------------------------------------------------- view

  /** Everything the page renders, derived from the current state. */
  view(): FlowView {
    return projectView(this.#state(), {
      peer: this.#ownPeerId,
      now: this.#now(),
      hostOffset: this.#hostOffset(),
      refusal: {
        reason: this.#refusal,
        id: this.#refusalId,
        command: this.#refusedCommand,
      },
      log: this.log,
    });
  }

  /** Release the peer's listeners (page teardown). */
  close(): void {
    this.#unsubscribe?.();
    this.#unsubscribe = null;
    this.#listeners.clear();
  }

  // ------------------------------------------------- host handover (Phase 4)

  /**
   * The `FlowHost` this session runs, when it is the state host. The resilience layer
   * attaches its commit rule and its replication to exactly this object: one engine host, so
   * a command is numbered once.
   */
  get hostForShare(): FlowHost | null {
    return this.#host;
  }

  /** The state this browser holds (for the replication stream's seed). */
  get state(): SessionState {
    return this.#state();
  }

  /** The replica this participant keeps (null for the state host). */
  get peerForShare(): FlowPeer | null {
    return this.#peer;
  }

  /**
   * Address another host from now on (a participant). The replica's own sends — a command, a
   * knock, a snapshot request — go to whoever is the host, so a migration must move this
   * address as well as the view's.
   */
  followHost(peer: string): void {
    if (this.#peer) this.#peer.setHost(peer);
  }

  /**
   * Take the state host role over: a promoted deputy becomes the host on its own socket with
   * the state it replicated, seq and all (ADR 0026). The views this session renders do not
   * change shape — only who they are computed from.
   */
  promoteToHost(
    peer: string,
    state: SessionState,
    term: number,
    log?: readonly SequencedEvent[],
    options: { readonly ownerReclaim?: boolean } = {},
  ): void {
    this.#unsubscribe?.();
    this.#unsubscribe = null;
    void term;
    const host = new FlowHost({
      sessionId: this.#sessionId,
      stateHost: peer,
      transport: this.#transport,
      clock: { now: this.#now },
      stateHostName: this.#ownName,
      selfPeerId: peer,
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
        ...(options.ownerReclaim === true ? { ownerReclaim: true } : {}),
      });
    }
    this.#log = [...(log ?? this.#log)].slice(-500);
    this.#host = host;
    this.#peer = null;
    this.#announce();
  }
}

/** The capability a command needs, exposed for the UI's disabled states. */
export function capabilityFor(type: Command['type']): string | null {
  return COMMAND_CAPABILITY[type] ?? null;
}

/** True when `value` is a capability the engine knows (for knock requests). */
export { isCapability };
