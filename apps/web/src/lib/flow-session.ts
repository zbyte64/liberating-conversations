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
  formatRemaining,
  isCapability,
  remainingForClient,
  rolesOf,
  type Command,
  type FlowTransport,
  type LsStringPlan,
  type SequencedEvent,
  type SessionState,
} from '@libcon/engine';
import {
  findStructure,
  lsStringSchema,
  plansFor,
  type LsString,
  type StructureDefinition,
} from '@libcon/structures';

import type { RoomTransport } from './room-session.js';

/** The topic flow bodies travel on. */
export const FLOW_TOPIC = 'flow';

/** The engine's transport contract, re-exported so a page can type a flow link without it. */
export type { FlowTransport };

/**
 * The structure the Phase 2 UI runs when nothing else is chosen: a string of one entry. A
 * facilitator can pass another string (the builder's, or a template's) to `startString`.
 */
export const DEFAULT_STRUCTURE = '1-2-4-all';

/** The library the app ships, as a resolver for `plansFor`. */
function resolve(id: string): StructureDefinition | undefined {
  return findStructure(id);
}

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
  const plans = plansFor(string, resolve);
  const structures = plans.map((plan) => {
    const entry = string.steps.find((step) => step.structureId === plan.id);
    const scale = entry?.durationMs ?? 1000;
    const steps = plan.steps.map((step) => ({
      ...step,
      durationMs: Math.max(5_000, Math.round((step.durationMs * scale) / 1000)),
    }));
    return {
      id: plan.id,
      title: plan.title,
      summary: plan.summary,
      invitation: entry?.invitation ?? plan.invitation,
      attribution: plan.attribution,
      steps,
    };
  });
  return {
    id: string.id,
    title: string.title,
    summary: string.summary,
    invitation: string.invitation,
    steps: string.steps.map((step) => ({
      structureId: step.structureId,
      ...(step.invitation !== undefined ? { invitation: step.invitation } : {}),
      ...(step.prompt !== undefined ? { prompt: step.prompt } : {}),
      run: step.run,
      carryOver: step.carryOver.map((carry) => ({ ...carry })),
    })),
    structures,
  };
}

/** The plan for running one structure on its own: a string of one full entry. */
export function planForStructure(id: string): LsStringPlan {
  const definition = resolve(id);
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
export { findStructure };

/**
 * Bridge the room transport's generic `app` channel to the engine's `FlowTransport`.
 *
 * The page's `RoomSession` owns the real `Hub`/`Participant`; this adapter turns
 * `send`/`broadcast` into sealed `app` bodies. A host addresses one peer through `appTo` and
 * everyone through `app`; a participant has only the hub to address, so both go to `app`.
 */
export function flowTransportFor(transport: RoomTransport): FlowTransport {
  const sendOne = (to: string, body: Record<string, unknown>): void => {
    if (transport.appTo) {
      void transport.appTo(to, FLOW_TOPIC, body);
    } else {
      void transport.app?.(FLOW_TOPIC, body);
    }
  };
  return {
    send: sendOne,
    broadcast: (body) => {
      void transport.app?.(FLOW_TOPIC, body);
    },
  };
}

/** How this browser participates in the session. */
export type FlowRole = 'state-host' | 'participant';

/** One person shown in the session. */
export interface RosterView {
  readonly peer: string;
  readonly name: string;
  readonly roles: readonly string[];
}

/** One group of the current step, by name. */
export interface GroupView {
  readonly id: string;
  readonly names: readonly string[];
}

/** A note in the shared harvest. */
export interface HarvestEntry {
  readonly name: string;
  readonly text: string;
}

/** One value a step collects, as the view shows it. */
export interface ArtifactView {
  /** The declaration in the current step: `notes`, `list`, `votes`, `commitment`. */
  readonly artifactId: string;
  readonly kind: string;
  readonly scope: 'participant' | 'group';
  /** The label the structure gives it ("My 15%", "What we saw"). */
  readonly label: string;
  /** The id to send back with `postNote`/`vote`: the same declaration id. */
  readonly owner: string;
  /** A person's or group's value: text for a note, entries for a list, dots for votes. */
  readonly text: string;
  readonly entries: readonly string[];
  /** The writer's display name (a person, or "Group g1-1"). */
  readonly ownerName: string;
}

/** A dot count on one entry in a voting step. */
export interface DotCount {
  readonly forOwner: string;
  readonly forId: string;
  readonly dots: number;
}

/** A timer button the step allows (the structure's own policy, enforced by the engine). */
export interface TimerPolicyView {
  readonly pausable: boolean;
  readonly extendable: boolean;
  readonly skippable: boolean;
}

/** The summary screen between two structures. */
export interface SummaryView {
  readonly title: string;
  readonly prompt: string;
  readonly structureTitle: string;
  readonly last: boolean;
  /** Artifacts the structure left behind, named for the screen. */
  readonly artifacts: readonly {
    readonly label: string;
    readonly ownerName: string;
    readonly text: string;
  }[];
}

/** What the page binds to. */
export interface FlowView {
  /** True once the state host has started the structure. */
  readonly started: boolean;
  /** True once the whole string is over (the closing summary is up). */
  readonly stopped: boolean;
  readonly stepId: string;
  readonly stepTitle: string;
  readonly prompt: string;
  readonly stepIndex: number;
  readonly stepCount: number;
  /** The structure running, and its place in the string. */
  readonly structureId: string;
  readonly structureTitle: string;
  readonly structureIndex: number;
  readonly structureCount: number;
  /** The round of the step (1-based) and how many the step runs. */
  readonly round: number;
  readonly rounds: number;
  readonly roster: readonly RosterView[];
  readonly groups: readonly GroupView[];
  readonly myGroup: GroupView | null;
  readonly myNotes: string;
  readonly harvest: readonly HarvestEntry[];
  /** What the current step collects, as this person sees it. */
  readonly artifacts: readonly ArtifactView[];
  /** Dot counts for a `votes` artifact of this step. */
  readonly dots: readonly DotCount[];
  /** Timer actions the current step allows. */
  readonly timerPolicy: TimerPolicyView;
  /** The summary screen, when one is showing. */
  readonly summary: SummaryView | null;
  readonly timeLeft: string;
  readonly remainingMs: number;
  readonly timerRunning: boolean;
  readonly timerPaused: boolean;
  readonly canFacilitate: boolean;
  readonly canHost: boolean;
  readonly refusal: string;
}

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
  #unsubscribe: (() => void) | null = null;
  /** Where a host's commands go when the resilience layer owns the command path. */
  #commandHost: ((command: Command) => void) | null = null;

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
        // The socket this host speaks from, and how it addresses peers: by their own socket
        // id. A host that left these at their symbolic defaults would send every reply to
        // `'host'`, an address the app channel cannot resolve — the election, the snapshot
        // answers and every refusal would be dropped after the first round.
        selfPeerId: options.ownPeerId,
        addressTo: (peer) => peer,
      });
      this.#peer = null;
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
    const view = this.view();
    for (const listener of this.#listeners) listener(view);
  }

  /** Handle a raw flow body from the transport. */
  receive(from: string, body: Record<string, unknown>): void {
    if (this.#host) this.#host.receive({ from, body });
    else this.#peer?.receive({ from, body });
    this.#announce();
  }

  /** Tell the host this person is waiting with a capability request (participants only). */
  knock(requested: readonly string[] = []): void {
    this.#peer?.knock(requested);
  }

  /**
   * Ask the state host for its state now. A participant calls this after admission (its
   * replica missed everything that happened before it joined) and whenever it detects a gap.
   */
  resync(): void {
    this.#peer?.resync();
  }

  /** The state host admits a peer (the room's own admission; state host only). */
  admitPeer(peer: string, name: string, capabilities: readonly string[] = []): void {
    this.#host?.admitPeer(peer, name, { capabilities: [...capabilities] });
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
      if (!result.accepted) this.#refusal = result.reason ?? 'invalid';
    } else {
      if (!this.#peer) return;
      // A participant knows what its own capabilities allow: it can refuse locally, before
      // asking the host. The host still checks (a peer can lie about its own capabilities).
      const me = this.#state().roster.find((member) => member.peer === this.#ownPeerId);
      const needed = COMMAND_CAPABILITY[command.type];
      if (needed && !(me?.capabilities.includes(needed) ?? false)) {
        this.#refusal = 'missing-capability';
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

  // ------------------------------------------------------------ commands

  /** Start a session on one structure (a string of one entry). */
  start(structureId: string): void {
    this.startString(planForStructure(structureId));
  }

  /**
   * Start a session on an LS string: the builder's plan, or a template's. The host sends the
   * plans with the command, so every peer can run a structure it has never heard of.
   */
  startString(plan: LsStringPlan): void {
    this.command({ type: 'start', string: plan });
  }

  /** Finish the running structure: its summary screen appears (facilitator, `finishStructure`). */
  finishStructure(): void {
    this.command({ type: 'finishStructure' });
  }

  /** Leave a summary screen: start the next structure, or the next step of this one. */
  nextStructure(): void {
    this.command({ type: 'nextStructure' });
  }

  /** One dot for somebody's entry (`vote`), or the same command to take it back. */
  vote(options: {
    readonly artifactId: string;
    readonly forOwner: string;
    readonly forId: string;
    readonly side?: 'yes' | 'no';
    readonly allocation?: number;
  }): void {
    this.command({ type: 'vote', side: 'yes', ...options });
  }

  advance(): void {
    this.command({ type: 'advanceStep' });
  }

  startTimer(): void {
    this.command({ type: 'startTimer' });
  }

  pauseTimer(): void {
    this.command({ type: 'pauseTimer' });
  }

  resumeTimer(): void {
    this.command({ type: 'resumeTimer' });
  }

  extendTimer(byMs = 60_000): void {
    this.command({ type: 'extendTimer', byMs });
  }

  skipTimer(): void {
    this.command({ type: 'skipTimer' });
  }

  /** Save this person's own notes for the current step. */
  saveNote(artifactId: string, text: string): void {
    this.command({ type: 'postNote', artifactId, text });
  }

  // -------------------------------------------------------------- view

  /** Everything the page renders, derived from the current state. */
  view(): FlowView {
    const state = this.#state();
    const me = state.roster.find((member) => member.peer === this.#ownPeerId);
    const structure = state.current
      ? state.string.structures.find((candidate) => candidate.id === state.current?.structureId)
      : undefined;
    const step = state.current ? structure?.steps[state.current.stepIndex] : undefined;
    const nameOf = (peer: string): string =>
      state.roster.find((member) => member.peer === peer)?.name ?? peer;

    const groups: GroupView[] = state.groups.map((group) => ({
      id: group.id,
      names: group.members.map(nameOf),
    }));
    const myGroup = groups.find((group) =>
      state.groups
        .find((candidate) => candidate.id === group.id)
        ?.members.includes(this.#ownPeerId),
    );

    // A note's owner is a peer for participant-scoped artifacts and a group id for
    // group-scoped ones; the view resolves both to a display name.
    const nameOfOwner = (owner: string): string => {
      if (state.roster.some((member) => member.peer === owner)) return nameOf(owner);
      const group = state.groups.find((candidate) => candidate.id === owner);
      return group ? `Group ${group.id}` : owner;
    };

    const ownNotes = state.artifacts
      .filter(
        (artifact) =>
          artifact.owner === this.#ownPeerId &&
          artifact.scope === 'participant' &&
          (step ? artifact.stepId === step.id : true),
      )
      .map((artifact) => artifact.text);
    const harvest = state.artifacts
      .filter((artifact) => artifact.scope === 'participant')
      .map((artifact) => ({ name: nameOfOwner(artifact.owner), text: artifact.text }));

    const remainingMs = remainingForClient(state.timer, this.#hostOffset(), this.#now());
    const entry = state.stringIndex === null ? undefined : state.string.steps[state.stringIndex];
    const structureIndex = state.stringIndex ?? 0;
    const summary = state.summary
      ? {
          title: state.summary.title,
          prompt: state.summary.prompt,
          structureTitle:
            state.string.structures.find((candidate) => candidate.id === state.summary?.structureId)
              ?.title ?? state.summary.structureId,
          last: state.summary.last,
          artifacts: state.summary.artifacts.map((artifact) => ({
            label: artifact.artifactId,
            ownerName: nameOfOwner(artifact.owner),
            text: artifact.text,
          })),
        }
      : null;
    // What this step collects, as this person sees it: the whole step's values when the step
    // is shared, otherwise their own (and their group's) values.
    const declared = step?.artifacts ?? [];
    const artifacts: ArtifactView[] = [];
    for (const artifact of declared) {
      if (artifact.kind === 'none') continue;
      const mine = state.artifacts.filter(
        (value) => value.artifactId === artifact.id && value.stepId === step?.id,
      );
      const shown = mine.length > 0 ? mine : [undefined];
      for (const value of shown) {
        const owner = value?.owner ?? (artifact.scope === 'group' ? '' : this.#ownPeerId);
        artifacts.push({
          artifactId: artifact.id,
          kind: artifact.kind,
          scope: artifact.scope,
          // The plan carries no label: the artifact id is what a person reads in the plan
          // view, and the structure's own wording lives in the definition.
          label: artifact.id,
          owner,
          text: value?.text ?? '',
          entries: kindIsList(artifact.kind) ? listOf(value) : [],
          ownerName: owner === '' ? '' : nameOfOwner(owner),
        });
      }
    }
    const votes = declared.find((artifact) => artifact.kind === 'votes');
    const dots: DotCount[] = votes
      ? countDots(
          state.artifacts.filter(
            (value) => value.artifactId === votes.id && value.stepId === step?.id,
          ),
        )
      : [];
    const timer = step?.timer;
    return {
      started: state.current !== null,
      stopped: state.stopped,
      stepId: step?.id ?? '',
      stepTitle: step?.title ?? '',
      prompt: entry?.invitation ?? entry?.prompt ?? step?.prompt ?? '',
      stepIndex: state.current?.stepIndex ?? 0,
      stepCount: structure?.steps.length ?? 0,
      structureId: structure?.id ?? '',
      structureTitle: structure?.title ?? '',
      structureIndex,
      structureCount: state.string.steps.length,
      round: state.timer?.round ?? 1,
      rounds: state.timer?.rounds ?? step?.rounds ?? 1,
      roster: state.roster.map((member) => ({
        peer: member.peer,
        name: member.name,
        roles: rolesOf(member),
      })),
      groups,
      myGroup: myGroup ?? null,
      myNotes: ownNotes.join('\n\n'),
      harvest,
      artifacts,
      dots,
      timerPolicy: {
        pausable: timer?.pausable ?? true,
        extendable: timer?.extendable ?? true,
        skippable: timer?.skippable ?? true,
      },
      summary,
      timeLeft: formatRemaining(remainingMs),
      remainingMs,
      timerRunning: state.timer?.endsAt !== undefined,
      timerPaused: state.timer !== null && state.timer.remainingMs !== undefined,
      canFacilitate: me?.capabilities.includes('facilitate') ?? false,
      canHost: me?.capabilities.includes('host:settings') ?? false,
      refusal: this.#refusal,
    };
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
    });
    // The events this node replicated are its history: handing them over lets the promoted
    // host keep replicating it to its own deputy (ADR 0026), rather than starting a log that
    // skips everything the room already saw.
    host.adopt(state, log);
    this.#host = host;
    this.#peer = null;
    this.#announce();
  }
}

/** True when an artifact kind holds a list of entries. */
function kindIsList(kind: string): boolean {
  return kind === 'list';
}

/** The entries of a list artifact ("a short list"), or none for an empty value. */
function listOf(value: { readonly text: string } | undefined): string[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value.text) as unknown;
    if (Array.isArray(parsed))
      return parsed.filter((entry): entry is string => typeof entry === 'string');
  } catch {
    // Not JSON: the text is its own single entry.
  }
  return value.text === '' ? [] : [value.text];
}

/** How many dots each entry of a voting step has drawn. */
function countDots(artifacts: readonly { readonly text: string }[]): DotCount[] {
  const counts = new Map<string, DotCount & { dots: number }>();
  for (const artifact of artifacts) {
    let dots: unknown;
    try {
      dots = JSON.parse(artifact.text) as unknown;
    } catch {
      continue;
    }
    if (!Array.isArray(dots)) continue;
    for (const dot of dots) {
      if (typeof dot !== 'object' || dot === null) continue;
      const record = dot as Record<string, unknown>;
      if (typeof record['entry'] !== 'string' || typeof record['for'] !== 'string') continue;
      const key = `${record['for']}\u0000${record['entry']}`;
      const current = counts.get(key);
      counts.set(key, {
        forOwner: record['for'],
        forId: record['entry'],
        dots: (current?.dots ?? 0) + 1,
      });
    }
  }
  return [...counts.values()];
}

/** The capability a command needs, exposed for the UI's disabled states. */
export function capabilityFor(type: Command['type']): string | null {
  return COMMAND_CAPABILITY[type] ?? null;
}

/** True when `value` is a capability the engine knows (for knock requests). */
export { isCapability };
