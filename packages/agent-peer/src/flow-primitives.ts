/**
 * Derived views for the ADR 0035 democratic primitives: card placement, categorical and
 * consent choices, sealed ballots, per-slot budget votes, side boards and open seats.
 *
 * The helpers are pure read-side projections of one session state. The caller supplies the
 * visibility predicate that already governs the rest of `FlowView`, so a held value or a
 * group-only card never leaks through a tally or a spread before it is visible.
 */
import {
  boardNotesOf,
  choicesOf,
  placementsOf,
  seatsOf,
  votesOf,
  type Artifact,
  type ArtifactPlan,
  type SessionState,
  type StepPlan,
} from '@libcon/engine';

/** One owner's visible placement on a card: the peer or group id and its axis fractions. */
export interface PlacementEntry {
  readonly owner: string;
  readonly ownerName: string;
  readonly values: Readonly<Record<string, number>>;
}

/** One axis's spread over the visible placements of a card. */
export interface PlacementSpread {
  readonly count: number;
  /** Null when nobody visible has placed this card on the axis yet. */
  readonly min: number | null;
  readonly max: number | null;
  /** The owner ids at each extreme, in visit order. */
  readonly minOwners: readonly string[];
  readonly maxOwners: readonly string[];
}

/** A card of the placement's target artifact, with its visible placements and spread. */
export interface PlacementCardView {
  readonly noteId: string;
  readonly text: string;
  readonly owner: string;
  readonly ownerName: string;
  readonly placements: readonly PlacementEntry[];
  readonly spread: Readonly<Record<string, PlacementSpread>>;
  /** My (or my group's) placement of this card, absent until we have placed it. */
  readonly mine: Readonly<Record<string, number>> | null;
}

/** One `placement` artifact of the current step, as surfaces need it. */
export interface PlacementView {
  readonly artifactId: string;
  readonly of: string;
  readonly axes: readonly string[];
  /** True once the ballot is open to the room (a held placement stays sealed until released). */
  readonly revealed: boolean;
  readonly cards: readonly PlacementCardView[];
  /** My (or my group's) whole placement map, `noteId -> axis values`. */
  readonly mine: Readonly<Record<string, Readonly<Record<string, number>>>>;
}

/** One option's visible tally for a card. */
export interface ChoiceOptionTally {
  readonly option: string;
  readonly label: string;
  readonly count: number;
  /** The owner ids that chose this option, in visit order. */
  readonly voters: readonly string[];
}

/** The outcome of a per-card consent round (ADR 0035 §7). */
export type ConsentOutcome = 'agreed' | 'objected' | 'unanswered' | 'pending';

/** The outcome tallies imply once a ballot is open: no answers is `unanswered`, never agreed. */
export function consentOutcomeFromTallies(
  tallies: readonly { readonly option: string; readonly count: number }[],
): ConsentOutcome {
  if (!tallies.some((tally) => tally.count > 0)) return 'unanswered';
  const objected = tallies.some((tally) => tally.option === 'object' && tally.count > 0);
  return objected ? 'objected' : 'agreed';
}

/** A card of the choice's target artifact, with its visible tallies and my choice. */
export interface ChoiceCardView {
  readonly noteId: string;
  readonly text: string;
  readonly owner: string;
  readonly ownerName: string;
  readonly tallies: readonly ChoiceOptionTally[];
  /** The option I picked for this card, or null before I choose one. */
  readonly mine: string | null;
  /**
   * Set for a consent choice: agreed, objected, unanswered when nobody responded, or pending
   * while the ballot is still held.
   */
  readonly outcome?: ConsentOutcome;
}

/** One `choice` artifact of the current step, as surfaces need it. */
export interface ChoiceView {
  readonly artifactId: string;
  readonly of: string;
  readonly options: readonly { readonly id: string; readonly label: string }[];
  readonly consent: boolean;
  readonly revealed: boolean;
  readonly cards: readonly ChoiceCardView[];
}

/** A held ballot's sealed status: how many people cast something, never what they cast. */
export interface SealedView {
  readonly artifactId: string;
  readonly kind: string;
  /** How many distinct owners have submitted a value, including empty clears as no submission. */
  readonly cast: number;
  readonly reveal: 'release' | 'step-end' | 'gate';
}

/** The visible dots and points of one slot in a per-slot vote (ADR 0035 §8). */
export interface SlotTally {
  readonly artifactId: string;
  readonly slot: string;
  readonly label: string;
  readonly dots: number;
  readonly points: number;
  readonly voters: readonly string[];
}

/** One note on a string-level side board (ADR 0035 §5). */
export interface BoardNoteView {
  readonly boardId: string;
  readonly noteId: string;
  readonly owner: string;
  readonly ownerName: string;
  readonly text: string;
  readonly status?: string;
  readonly statusBy?: string;
}

/** One declared side board with its live notes, in write order. */
export interface BoardView {
  readonly id: string;
  readonly label: string;
  readonly prompt?: string;
  readonly notes: readonly BoardNoteView[];
}

/** An open-seat step's circle (ADR 0035 §13). */
export interface OpenSeatsView {
  readonly seats: number;
  readonly seated: readonly string[];
  readonly mine: boolean;
}

/** What the primitive helpers need from the surrounding view computation. */
export interface PrimitiveContext {
  readonly state: SessionState;
  readonly step: StepPlan;
  readonly ownPeerId: string;
  readonly ownGroupId: string | undefined;
  readonly nameOfOwner: (owner: string) => string;
  readonly visible: (value: Artifact) => boolean;
  readonly agent: boolean;
  readonly visibilityOf: (
    stepId: string,
    artifactId: string,
  ) => 'all' | 'group' | 'agents-excluded';
}

/** True when an artifact declaration is a ballot kind (ADR 0035 §3). */
export function isBallotPlan(artifact: Pick<ArtifactPlan, 'kind' | 'scope'>): boolean {
  return (
    artifact.kind === 'votes' ||
    artifact.kind === 'choice' ||
    (artifact.kind === 'placement' && artifact.scope === 'participant')
  );
}

/** The reveal timing a held artifact resolves to when the plan leaves it implicit. */
export function resolvedRevealOf(
  artifact: Pick<ArtifactPlan, 'kind' | 'scope' | 'reveal'>,
): 'release' | 'step-end' | 'gate' | 'never' {
  return artifact.reveal ?? (isBallotPlan(artifact) ? 'step-end' : 'release');
}

/** When a sealed ballot opens, as people are told: a `'gate'` reveal in a sync step is step end. */
function sealedRevealOf(
  step: Pick<StepPlan, 'tempo'>,
  reveal: 'release' | 'step-end' | 'gate' | 'never',
): 'release' | 'step-end' | 'gate' {
  if (reveal === 'release') return 'release';
  if (reveal === 'gate' && (step.tempo?.kind === 'async' || step.tempo?.kind === 'cohort')) {
    return 'gate';
  }
  return 'step-end';
}

/** The live values of one artifact in the current step (deleted cards excluded). */
function stepValues(ctx: PrimitiveContext, artifactId: string): Artifact[] {
  return ctx.state.artifacts.filter(
    (value) =>
      value.stepId === ctx.step.id && value.artifactId === artifactId && value.deleted !== true,
  );
}

/** The live, visible note cards of one artifact in the current step, in board order. */
function visibleCards(ctx: PrimitiveContext, artifactId: string): Artifact[] {
  return ctx.state.artifacts.filter(
    (value) =>
      value.stepId === ctx.step.id &&
      value.artifactId === artifactId &&
      value.noteId !== undefined &&
      value.deleted !== true &&
      ctx.visible(value),
  );
}

/** Whether a value belongs to me (my peer, or my group for a group-scoped artifact). */
function isMine(ctx: PrimitiveContext, value: Artifact, groupScoped: boolean): boolean {
  if (value.owner === ctx.ownPeerId) return true;
  return groupScoped && ctx.ownGroupId !== undefined && value.owner === ctx.ownGroupId;
}

/** Whether a held artifact has been released for this view. */
function revealedOf(artifact: ArtifactPlan, values: readonly Artifact[]): boolean {
  if (artifact.held !== true) return true;
  if (artifact.reveal === 'never') return false;
  // A release flips every held copy of the artifact; any unheld copy means the gate is open.
  return values.some((value) => value.held !== true);
}

/** The visible placement views of the current step. */
export function placementViews(ctx: PrimitiveContext): PlacementView[] {
  return ctx.step.artifacts
    .filter((artifact) => artifact.kind === 'placement')
    .map((artifact) => {
      const axes = artifact.axes ?? [];
      const values = stepValues(ctx, artifact.id);
      const visibleValues = values.filter(ctx.visible);
      const cards = visibleCards(ctx, artifact.of ?? '');
      const ownValues = visibleValues.filter((value) =>
        isMine(ctx, value, artifact.scope === 'group'),
      );
      const mine: Record<string, Record<string, number>> = {};
      for (const value of ownValues) {
        for (const [noteId, axesValues] of Object.entries(placementsOf(value))) {
          mine[noteId] = { ...axesValues };
        }
      }
      return {
        artifactId: artifact.id,
        of: artifact.of ?? '',
        axes: [...axes],
        revealed: revealedOf(artifact, values),
        mine,
        cards: cards.map((card) => {
          const noteId = card.noteId as string;
          const placements: PlacementEntry[] = [];
          for (const value of visibleValues) {
            const placed = placementsOf(value)[noteId];
            if (placed === undefined || Object.keys(placed).length === 0) continue;
            placements.push({
              owner: value.owner,
              ownerName: ctx.nameOfOwner(value.owner),
              values: { ...placed },
            });
          }
          const spread: Record<string, PlacementSpread> = {};
          for (const axis of axes) {
            const entries = placements.filter((entry) => typeof entry.values[axis] === 'number');
            if (entries.length === 0) {
              spread[axis] = {
                count: 0,
                min: null,
                max: null,
                minOwners: [],
                maxOwners: [],
              };
              continue;
            }
            const numbers = entries.map((entry) => entry.values[axis] as number);
            const min = Math.min(...numbers);
            const max = Math.max(...numbers);
            spread[axis] = {
              count: entries.length,
              min,
              max,
              minOwners: entries
                .filter((entry) => entry.values[axis] === min)
                .map((entry) => entry.owner),
              maxOwners: entries
                .filter((entry) => entry.values[axis] === max)
                .map((entry) => entry.owner),
            };
          }
          const own = ownValues.find((value) => placementsOf(value)[noteId] !== undefined);
          const placed = own === undefined ? undefined : placementsOf(own)[noteId];
          return {
            noteId,
            text: card.text,
            owner: card.owner,
            ownerName: ctx.nameOfOwner(card.owner),
            placements,
            spread,
            mine: placed === undefined ? null : { ...placed },
          };
        }),
      };
    });
}

/** The visible choice views of the current step. */
export function choiceViews(ctx: PrimitiveContext): ChoiceView[] {
  return ctx.step.artifacts
    .filter((artifact) => artifact.kind === 'choice')
    .map((artifact) => {
      const options = (artifact.options ?? []).map((option) => ({
        id: option.id,
        label: option.label,
      }));
      const values = stepValues(ctx, artifact.id);
      const visibleValues = values.filter(ctx.visible);
      const revealed = revealedOf(artifact, values);
      const consent = artifact.consent === true;
      const cards = visibleCards(ctx, artifact.of ?? '').map((card) => {
        const noteId = card.noteId as string;
        const tallies: ChoiceOptionTally[] = options.map((option) => {
          const voters = visibleValues
            .filter((value) => choicesOf(value)[noteId] === option.id)
            .map((value) => value.owner);
          return {
            option: option.id,
            label: option.label,
            count: voters.length,
            voters,
          };
        });
        const ownValue = visibleValues.find((value) =>
          isMine(ctx, value, artifact.scope === 'group'),
        );
        const mine = ownValue === undefined ? null : (choicesOf(ownValue)[noteId] ?? null);
        let outcome: ConsentOutcome | undefined;
        if (consent) {
          outcome = revealed ? consentOutcomeFromTallies(tallies) : 'pending';
        }
        return {
          noteId,
          text: card.text,
          owner: card.owner,
          ownerName: ctx.nameOfOwner(card.owner),
          tallies,
          mine,
          ...(outcome !== undefined ? { outcome } : {}),
        };
      });
      return {
        artifactId: artifact.id,
        of: artifact.of ?? '',
        options,
        consent,
        revealed,
        cards,
      };
    });
}

/** True when a submitted value carries something the sealed count should count. */
function hasSubmission(kind: string, value: Artifact): boolean {
  switch (kind) {
    case 'votes':
      return votesOf(value).length > 0;
    case 'choice':
      return Object.keys(choicesOf(value)).length > 0;
    case 'placement':
      return Object.keys(placementsOf(value)).length > 0;
    default:
      return value.text.trim() !== '';
  }
}

/** The held ballots of the current step that have not been revealed yet, with cast counts. */
export function sealedViews(ctx: PrimitiveContext): SealedView[] {
  return ctx.step.artifacts
    .filter(
      (artifact) =>
        artifact.held === true && isBallotPlan(artifact) && resolvedRevealOf(artifact) !== 'never',
    )
    .flatMap((artifact) => {
      const values = stepValues(ctx, artifact.id);
      if (revealedOf(artifact, values)) return [];
      // An agent excluded from the step's content must not learn who submitted something,
      // so only a room-shared ballot gives an agent the cast count at all.
      if (ctx.agent && ctx.visibilityOf(ctx.step.id, artifact.id) !== 'all') return [];
      const owners = new Set(
        values.filter((value) => hasSubmission(artifact.kind, value)).map((value) => value.owner),
      );
      return [
        {
          artifactId: artifact.id,
          kind: artifact.kind,
          cast: owners.size,
          reveal: sealedRevealOf(ctx.step, resolvedRevealOf(artifact)),
        },
      ];
    });
}

/**
 * Content-free held counts per declared held artifact of the current step: how many live held
 * values are waiting for a release, never who wrote them or what they say. A facilitator's
 * console reads "Release N …" and disables the button at 0.
 */
export function heldCountsOf(ctx: PrimitiveContext): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const artifact of ctx.step.artifacts) {
    if (artifact.held !== true) continue;
    counts[artifact.id] = stepValues(ctx, artifact.id).filter(
      (value) => value.held === true && hasSubmission(artifact.kind, value),
    ).length;
  }
  return counts;
}

/** Per-slot dot and point tallies for per-slot votes in the current step. */
export function slotTallies(ctx: PrimitiveContext): SlotTally[] {
  const result: SlotTally[] = [];
  const slottedNotes = ctx.step.artifacts.filter(
    (artifact) => artifact.kind === 'notes' && artifact.slots !== undefined,
  );
  for (const artifact of ctx.step.artifacts) {
    if (artifact.kind !== 'votes' || artifact.perSlot !== true) continue;
    const stepPoints = artifact.step ?? 1;
    const slots = new Map<
      string,
      { label: string; dots: number; points: number; voters: string[] }
    >();
    const ensure = (slot: string, label?: string) => {
      let entry = slots.get(slot);
      if (entry === undefined) {
        entry = { label: label ?? slot, dots: 0, points: 0, voters: [] };
        slots.set(slot, entry);
      } else if (label !== undefined) {
        entry.label = label;
      }
      return entry;
    };
    for (const notes of slottedNotes) {
      for (const slot of notes.slots ?? []) ensure(slot.id, slot.label);
    }
    const values = stepValues(ctx, artifact.id).filter(ctx.visible);
    for (const value of values) {
      for (const dot of votesOf(value)) {
        if (dot.side !== 'yes') continue;
        const card = ctx.state.artifacts.find(
          (candidate) =>
            candidate.stepId === ctx.step.id &&
            candidate.artifactId === dot.entry &&
            candidate.owner === dot.for &&
            (dot.note === undefined
              ? candidate.noteId === undefined
              : candidate.noteId === dot.note) &&
            candidate.deleted !== true &&
            ctx.visible(candidate),
        );
        if (card === undefined || card.slot === undefined) continue;
        const entry = ensure(card.slot);
        entry.dots += 1;
        entry.points += stepPoints;
        if (!entry.voters.includes(value.owner)) entry.voters.push(value.owner);
      }
    }
    for (const [slot, entry] of slots) {
      result.push({
        artifactId: artifact.id,
        slot,
        label: entry.label,
        dots: entry.dots,
        points: entry.points,
        voters: [...entry.voters],
      });
    }
  }
  return result;
}

/** The string's declared side boards and their live notes, visible to everyone. */
export function boardViews(
  state: SessionState,
  nameOfOwner: (owner: string) => string,
): BoardView[] {
  return (state.string.boards ?? []).map((board) => ({
    id: board.id,
    label: board.label,
    ...(board.prompt !== undefined ? { prompt: board.prompt } : {}),
    notes: boardNotesOf(state, board.id).map((card) => ({
      boardId: board.id,
      noteId: card.noteId as string,
      owner: card.owner,
      ownerName: nameOfOwner(card.owner),
      text: card.text,
      ...(card.status !== undefined ? { status: card.status } : {}),
      ...(card.statusBy !== undefined ? { statusBy: card.statusBy } : {}),
    })),
  }));
}

/** The open-seat circle of the current step, when the step declares `roles.pick: 'open'`. */
export function openSeatsView(
  state: SessionState,
  step: StepPlan,
  ownPeerId: string,
): OpenSeatsView | undefined {
  if (step.roles?.pick !== 'open') return undefined;
  const seated = seatsOf(state, state.stringIndex ?? 0, step.id);
  return {
    seats: step.roles.seats ?? 0,
    seated: [...seated],
    mine: seated.includes(ownPeerId),
  };
}
