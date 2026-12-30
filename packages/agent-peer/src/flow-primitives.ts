/**
 * Derived views for the ADR 0035 democratic primitives: card placement, categorical and
 * consent choices, sealed ballots, per-slot budget votes, side boards and open seats.
 *
 * The helpers are pure read-side projections of one session state. The caller supplies the
 * visibility predicate that already governs the rest of `FlowView`, so a held value or a
 * group-only card never leaks through a tally or a spread before it is visible.
 */
import {
  agreementPhrase,
  ANONYMOUS_SURVEY_MIN_RESPONSES,
  artifactHeldIn,
  BOARD_STEP_ID,
  boardNotesOf,
  cellsOf,
  choicesOf,
  closedSeatsOf,
  consentStateOf,
  isAssemblyMember,
  isGuestMember,
  isProtectedRecordCard,
  lazyConsentRuleOf,
  roomRulesOf,
  parseChoiceValue,
  parseScoreText,
  placementsOf,
  proposalVersionOf,
  roleHoldersOf,
  seatsOf,
  summarizeScores,
  votesOf,
  type Artifact,
  type ArtifactPlan,
  type CardSource,
  type Charter,
  type DecisionPresence,
  type FlagNeed,
  type GridCellValue,
  type RoomRule,
  type ScoreScale,
  type ScoreTotal,
  type ScoreValue,
  type SessionState,
  type StepPlan,
  type StructurePlan,
} from '@libcon/engine';

/** How a withheld card (ADR 0064 §1) appears: reason to the author, a placeholder to the rest. */
export interface WithheldView {
  readonly rule?: string;
  readonly need?: FlagNeed;
  readonly at: number;
  /** The rule’s own words (or the need line), only in the author’s view. */
  readonly reason?: string;
  /** True for everybody else: a placeholder with no text, name or ink. */
  readonly placeholder?: true;
}

/** Whether `value` is withheld from this viewer: author sees the card, others a placeholder. */
export function isWithheldPlaceholder(value: Artifact, viewerPeer: string): boolean {
  return value.withheld !== undefined && value.owner !== viewerPeer;
}

/** The withheld view: reason to its author, a bare placeholder to everyone else (ADR 0064 §1). */
export function withheldViewFor(
  state: SessionState,
  value: Artifact,
  viewerPeer: string,
): WithheldView | undefined {
  if (value.withheld === undefined) return undefined;
  if (value.owner !== viewerPeer) return { at: value.withheld.at, placeholder: true };
  const ruleId = value.withheld.rule;
  const ruleText =
    ruleId === undefined
      ? undefined
      : (roomRulesOf(state).find((rule) => rule.id === ruleId)?.text ??
        [...state.outputs, ...state.artifacts].find((card) => card.roomRule?.id === ruleId)
          ?.roomRule?.text);
  const need = value.withheld.need;
  const needCount =
    need === undefined
      ? 0
      : (state.flags ?? []).filter(
          (flag) =>
            flag.artifactId === value.artifactId &&
            flag.noteId === value.noteId &&
            flag.need === need,
        ).length;
  const needReason =
    need === undefined
      ? undefined
      : needCount === 0
        ? `people asked for: ${need}`
        : `${needCount} ${needCount === 1 ? 'person' : 'people'} asked for: ${need}`;
  const reason = ruleText ?? needReason;
  return {
    ...value.withheld,
    ...(reason !== undefined ? { reason } : {}),
  };
}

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

/** A card folded into another (ADR 0080), as the card shows it. */
export interface FoldedCardView {
  readonly owner: string;
  readonly ownerName: string;
  readonly noteId: string;
  readonly text: string;
}

/** A card of the placement's target artifact, with its visible placements and spread. */
export interface PlacementCardView {
  readonly noteId: string;
  readonly text: string;
  /** Cards their authors folded into this one (ADR 0080). */
  readonly folded?: readonly FoldedCardView[];
  /** The card's source as stored (ADR 0074 §1); never fetched, only linked. */
  readonly source?: CardSource;
  readonly owner: string;
  readonly ownerName: string;
  /** The ink the author chose for this card (0–5); absent means their own roster ink. */
  readonly ink?: number;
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

/** The outcome of a per-card consent round (ADR 0035 §7, ADR 0049). */
export type ConsentOutcome =
  | 'agreed'
  | 'objected'
  | 'clarify'
  | 'awaiting'
  | 'deferred'
  | 'waiting'
  | 'unanswered'
  | 'pending';

/**
 * The outcome tallies imply once a ballot is open: an objection is `objected`, a not-yet asks
 * to be heard (`clarify`), no answers is `unanswered` and is never agreed. The engine's
 * consent state additionally knows every eligible person, so an unanswered person keeps the
 * outcome `waiting` there.
 */
export function consentOutcomeFromTallies(
  tallies: readonly { readonly option: string; readonly count: number }[],
): ConsentOutcome {
  if (!tallies.some((tally) => tally.count > 0)) return 'unanswered';
  if (tallies.some((tally) => tally.option === 'object' && tally.count > 0)) return 'objected';
  if (tallies.some((tally) => tally.option === 'not-yet' && tally.count > 0)) return 'clarify';
  return 'agreed';
}

/** A card of the choice's target artifact, with its visible tallies and my choice. */
export interface ChoiceCardView {
  readonly noteId: string;
  readonly text: string;
  /** The card's source as stored (ADR 0074 §1); never fetched, only linked. */
  readonly source?: CardSource;
  readonly owner: string;
  readonly ownerName: string;
  /** The ink the author chose for this card (0–5); absent means their own roster ink. */
  readonly ink?: number;
  readonly tallies: readonly ChoiceOptionTally[];
  /** The option I picked for this card, or null before I choose one. */
  readonly mine: string | null;
  /**
   * Set for a consent choice: agreed, objected, clarify (an asked-to-be-heard), awaiting (a
   * two-sided resolution is incomplete), deferred, waiting (no answer yet from someone),
   * unanswered (no one responded), or pending while the ballot is still held.
   */
  readonly outcome?: ConsentOutcome;
  /** A group-consented rule this card states (`lazy-consent`, ADR 0049). */
  readonly rule?: 'lazy-consent';
  /** A consented room rule this card carries (ADR 0063 §2). */
  readonly roomRule?: RoomRule;
  /** A consented charter field this card carries (ADR 0071 §1). */
  readonly charter?: Charter;
  /** Set while the card is withheld from the group (ADR 0064 §1). */
  readonly withheld?: WithheldView;
  /** A proposal card's version (1 when absent; ADR 0049). */
  readonly version?: number;
  /** Consent only, once open: eligible people who have not answered this version. */
  readonly noAnswer?: readonly string[];
  /** Consent only, once open: eligible people counted as consent by the room's lazy rule. */
  readonly lazyConsent?: readonly string[];
  /** Consent only, once open: the reasons given with this version's not yet and object. */
  readonly reasons?: readonly {
    readonly peer: string;
    readonly option: 'not-yet' | 'object';
    readonly reason: string;
  }[];
  /** Consent only, once open: earlier versions' tallies kept in the trail (D5). */
  readonly superseded?: readonly {
    readonly version: number;
    readonly tallies: readonly ChoiceOptionTally[];
  }[];
  /** Consent only: the proposer confirmed this version. */
  readonly confirmed?: boolean;
  /** Consent only, in an assembly: the agreed phrase ("agreed by 3 agents", ADR 0073 §6). */
  readonly agreedLabel?: string;
}

/** One `choice` artifact of the current step, as surfaces need it. */
export interface ChoiceView {
  readonly artifactId: string;
  readonly of: string;
  readonly options: readonly { readonly id: string; readonly label: string }[];
  readonly consent: boolean;
  readonly revealed: boolean;
  readonly cards: readonly ChoiceCardView[];
  /** The room's agreed lazy-consent rule, when this async/cohort consent step applies it (ADR 0049). */
  readonly lazyConsentRule?: { readonly text: string; readonly by?: string };
  /** Who writes the choice: absent for everyone, or a facilitator / the step's role holders. */
  readonly writer?: 'facilitator' | 'role';
  /** True when this viewer may not write it (writer rule, or the artifact is hidden from them). */
  readonly readOnly?: true;
  /** True when the artifact is hidden from this viewer (a role holder stepped aside). */
  readonly hidden?: true;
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
  /** The card's source as stored (ADR 0074 §1); never fetched, only linked. */
  readonly source?: CardSource;
  readonly status?: string;
  readonly statusBy?: string;
  /** The display name of whoever set `status` (ADR 0051). */
  readonly statusByName?: string;
  /** The note's review date when it has one (`YYYY-MM-DD`, ADR 0051). */
  readonly review?: string;
  /** The peer who set `review`, like `statusBy` (ADR 0051). */
  readonly reviewBy?: string;
  /** The display name of whoever set `review` (ADR 0051). */
  readonly reviewByName?: string;
  /** Who follows the entry up, or `none yet` (ADR 0079). */
  readonly followUp?: string;
  /** The display name of whoever last set `followUp` on the board (ADR 0079 §2). */
  readonly followUpByName?: string;
  /** Who was there when this decision was recorded (ADR 0081). */
  readonly presence?: DecisionPresence;
  /** This viewer's own need flag on the note, if they raised one (ADR 0064 §2). */
  readonly myFlag?: FlagNeed;
  /** True for a recorded decision or carried rule/charter card, which cannot be flagged. */
  readonly flagBlocked?: true;
  /** The zone the note sits in on its board, when the board declares zones (ADR 0051). */
  readonly zone?: string;
  /** A group-consented rule this note states (`lazy-consent`, ADR 0049). */
  readonly rule?: 'lazy-consent';
  /** A consented room rule this note carries (ADR 0063 §2). */
  readonly roomRule?: RoomRule;
  /** A consented charter field this note carries (ADR 0071 §1). */
  readonly charter?: Charter;
  /** Set while the note is withheld from the group (ADR 0064 §1). */
  readonly withheld?: WithheldView;
  /** True once its author marked it Keep for the ledger (ADR 0046). */
  readonly kept?: boolean;
  /** True when the entry was brought in from a ledger; its text is read-only. */
  readonly imported?: boolean;
}

/** One zone column a side board declares (ADR 0051). */
export interface BoardZoneView {
  readonly id: string;
  readonly label: string;
  readonly prompt?: string;
  /** Most active cards the zone holds (1–50); absent means no limit. */
  readonly capacity?: number;
}

/** One declared side board with its live notes, in write order. */
export interface BoardView {
  readonly id: string;
  readonly label: string;
  readonly prompt?: string;
  /** True for a ledger board (ADR 0046): entries their author marks Keep outlive the run. */
  readonly keep?: boolean;
  /** The board's zone columns in declaration order (ADR 0051). */
  readonly zones?: readonly BoardZoneView[];
  readonly notes: readonly BoardNoteView[];
}

/** One kept entry whose review date has come (ADR 0051). */
export interface DueReviewView {
  readonly boardId: string;
  readonly boardLabel: string;
  readonly noteId: string;
  readonly owner: string;
  readonly ownerName: string;
  readonly text: string;
  /** The card's source as stored (ADR 0074 §1); never fetched, only linked. */
  readonly source?: CardSource;
  readonly review: string;
  readonly reviewBy?: string;
  readonly reviewByName?: string;
  readonly imported?: boolean;
  /** Set for a removal coming up for review (ADR 0065); board identity fields are empty. */
  readonly removal?: { readonly member: string; readonly name: string };
}

/** One commitment carried into this run from a ledger (ADR 0046). */
export interface OpenCommitmentView {
  readonly stepId: string;
  readonly artifactId: string;
  readonly owner: string;
  readonly ownerName: string;
  readonly text: string;
  /** The card's source as stored (ADR 0074 §1); never fetched, only linked. */
  readonly source?: CardSource;
  readonly due?: string;
  readonly helpers: readonly string[];
  readonly status?: 'done' | 'dropped';
  readonly at: number;
}

/** An open-seat step's circle (ADR 0035 §13). */
export interface OpenSeatsView {
  readonly seats: number;
  readonly seated: readonly string[];
  readonly mine: boolean;
  /** On a `sameAs` step, the closed holders of the bound step who may sit here (ADR 0055). */
  readonly only?: readonly string[];
}

/** What the primitive helpers need from the surrounding view computation. */
export interface PrimitiveContext {
  readonly state: SessionState;
  readonly step: StepPlan;
  /** The structure plan running, so consent state reads the whole structure instance (ADR 0049). */
  readonly structure?: StructurePlan;
  /** The string entry index of the running structure instance (default 0). */
  readonly entryIndex?: number;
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
    artifact.kind === 'score' ||
    (artifact.kind === 'placement' && artifact.scope === 'participant')
  );
}

/** The reveal timing a held artifact resolves to when the plan leaves it implicit. */
export function resolvedRevealOf(
  artifact: Pick<ArtifactPlan, 'kind' | 'scope' | 'reveal'>,
  assembly?: 'agents',
): 'release' | 'step-end' | 'gate' | 'never' {
  if (artifact.reveal !== undefined) return artifact.reveal;
  // ADR 0073 §5: an assembly's choice steps default to held answers revealed at the gate.
  if (assembly === 'agents' && artifact.kind === 'choice') return 'gate';
  return isBallotPlan(artifact) ? 'step-end' : 'release';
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
function revealedOf(
  ctx: PrimitiveContext,
  artifact: ArtifactPlan,
  values: readonly Artifact[],
): boolean {
  if (!artifactHeldIn(ctx.state, artifact)) return true;
  if (resolvedRevealOf(artifact, ctx.state.assembly) === 'never') return false;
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
        revealed: revealedOf(ctx, artifact, values),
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
            ...(card.source !== undefined ? { source: { ...card.source } } : {}),
            owner: card.owner,
            ownerName: ctx.nameOfOwner(card.owner),
            ...(card.folded !== undefined
              ? {
                  folded: card.folded.map((entry) => ({
                    owner: entry.owner,
                    ownerName: ctx.nameOfOwner(entry.owner),
                    noteId: entry.noteId,
                    text: entry.text,
                  })),
                }
              : {}),
            ...(card.ink !== undefined ? { ink: card.ink } : {}),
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
  const ownMember = ctx.state.roster.find((member) => member.peer === ctx.ownPeerId);
  const canFacilitate = ownMember?.capabilities.includes('facilitate') ?? false;
  const roleHolders = roleHoldersOf(ctx.state, ctx.step);
  return ctx.step.artifacts
    .filter((artifact) => artifact.kind === 'choice')
    .map((artifact) => {
      const hidden =
        (artifact.hiddenFrom === 'role' && roleHolders.includes(ctx.ownPeerId)) ||
        (ctx.agent && ctx.visibilityOf(ctx.step.id, artifact.id) === 'agents-excluded');
      const readOnly =
        hidden ||
        artifact.readOnly === true ||
        (artifact.writer === 'facilitator' && !canFacilitate) ||
        (artifact.writer === 'role' && !roleHolders.includes(ctx.ownPeerId));
      const options = (artifact.options ?? []).map((option) => ({
        id: option.id,
        label: option.label,
      }));
      const values = stepValues(ctx, artifact.id);
      const visibleValues = values.filter(ctx.visible);
      const revealed = revealedOf(ctx, artifact, values);
      const consent = artifact.consent === true;
      const structure = ctx.structure;
      const consentState =
        consent && artifact.of !== undefined && structure !== undefined
          ? consentStateOf(ctx.state, structure, ctx.entryIndex ?? 0, artifact.of)
          : undefined;
      const stateByNote = new Map(
        (consentState?.cards ?? []).map((card) => [card.noteId, card] as const),
      );
      const optionFor = (
        value: Artifact,
        noteId: string,
        version: number | undefined,
      ): string | null => {
        if (version === undefined) return choicesOf(value)[noteId] ?? null;
        const records = parseChoiceValue(value.text).history.filter(
          (record) => record.noteId === noteId && record.version === version,
        );
        const last = records[records.length - 1];
        return last === undefined || last.option === null ? null : last.option;
      };
      const cards = visibleCards(ctx, artifact.of ?? '').map((card) => {
        const noteId = card.noteId as string;
        const version = consent ? proposalVersionOf(card) : undefined;
        const cardState = stateByNote.get(noteId);
        const fromState = consent && revealed && cardState !== undefined;
        const tallies: ChoiceOptionTally[] = options.map((option) => {
          const stateVoters =
            option.id === 'agree'
              ? cardState?.agree
              : option.id === 'not-yet'
                ? cardState?.notYet
                : option.id === 'object'
                  ? cardState?.objects
                  : undefined;
          const voters =
            fromState && stateVoters !== undefined
              ? [...stateVoters]
              : visibleValues
                  .filter((value) => optionFor(value, noteId, version) === option.id)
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
        const mine =
          consent && revealed && cardState !== undefined
            ? cardState.agree.includes(ctx.ownPeerId)
              ? 'agree'
              : cardState.notYet.includes(ctx.ownPeerId)
                ? 'not-yet'
                : cardState.objects.includes(ctx.ownPeerId)
                  ? 'object'
                  : null
            : ownValue === undefined
              ? null
              : optionFor(ownValue, noteId, version);
        let outcome: ConsentOutcome | undefined;
        let noAnswer: readonly string[] | undefined;
        let lazyConsent: readonly string[] | undefined;
        let reasons: ChoiceCardView['reasons'];
        let superseded: ChoiceCardView['superseded'];
        let confirmed: boolean | undefined;
        let agreedLabel: string | undefined;
        if (consent) {
          const base =
            cardState === undefined
              ? consentOutcomeFromTallies(tallies)
              : (cardState.status as ConsentOutcome);
          if (!revealed) {
            outcome = 'pending';
          } else {
            outcome = base;
            if (cardState !== undefined) {
              noAnswer = [...cardState.noAnswer];
              lazyConsent = [...cardState.lazyConsent];
              const given = Object.entries(cardState.reasons).map(([peer, reason]) => ({
                peer,
                option: cardState.objects.includes(peer)
                  ? ('object' as const)
                  : ('not-yet' as const),
                reason,
              }));
              if (given.length > 0) reasons = given;
              superseded = cardState.superseded.map((old) => ({
                version: old.version,
                tallies: options.map((option) => {
                  const owners =
                    option.id === 'agree'
                      ? old.agree
                      : option.id === 'not-yet'
                        ? old.notYet
                        : option.id === 'object'
                          ? old.objects
                          : [];
                  return {
                    option: option.id,
                    label: option.label,
                    count: owners.length,
                    voters: [...owners],
                  };
                }),
              }));
              confirmed = cardState.confirmed;
            }
            if (outcome === 'agreed' && ctx.state.assembly === 'agents') {
              const agreeCount = tallies.find((tally) => tally.option === 'agree')?.count ?? 0;
              const lazyCount = lazyConsent?.length ?? 0;
              agreedLabel = agreementPhrase(ctx.state, agreeCount + lazyCount);
            }
          }
        }
        const placeholder = isWithheldPlaceholder(card, ctx.ownPeerId);
        const withheld = withheldViewFor(ctx.state, card, ctx.ownPeerId);
        return {
          noteId,
          text: placeholder ? '' : card.text,
          ...(!placeholder && card.source !== undefined ? { source: { ...card.source } } : {}),
          owner: placeholder ? '' : card.owner,
          ownerName: placeholder ? '' : ctx.nameOfOwner(card.owner),
          ...(!placeholder && card.ink !== undefined ? { ink: card.ink } : {}),
          ...(card.rule !== undefined && !placeholder ? { rule: card.rule } : {}),
          ...(card.roomRule !== undefined && !placeholder ? { roomRule: card.roomRule } : {}),
          ...(card.charter !== undefined && !placeholder ? { charter: card.charter } : {}),
          ...(withheld !== undefined ? { withheld } : {}),
          tallies,
          mine,
          ...(outcome !== undefined ? { outcome } : {}),
          ...(version !== undefined ? { version } : {}),
          ...(noAnswer !== undefined ? { noAnswer } : {}),
          ...(lazyConsent !== undefined ? { lazyConsent } : {}),
          ...(reasons !== undefined ? { reasons } : {}),
          ...(superseded !== undefined ? { superseded } : {}),
          ...(confirmed !== undefined ? { confirmed } : {}),
          ...(agreedLabel !== undefined ? { agreedLabel } : {}),
        };
      });
      const rule = consent ? lazyConsentRuleOf(ctx.state) : undefined;
      const applies =
        consent && (ctx.step.tempo?.kind === 'async' || ctx.step.tempo?.kind === 'cohort');
      return {
        artifactId: artifact.id,
        of: artifact.of ?? '',
        options,
        consent,
        revealed,
        cards,
        ...(rule !== undefined && applies
          ? {
              lazyConsentRule: {
                text: rule.text,
                ...(rule.by !== undefined ? { by: rule.by } : {}),
              },
            }
          : {}),
        ...(artifact.writer !== undefined ? { writer: artifact.writer } : {}),
        ...(readOnly ? { readOnly: true as const } : {}),
        ...(hidden ? { hidden: true as const } : {}),
      };
    });
}

/** One criterion (or survey question) spread on a score item: counts per level, no mean. */
export interface ScoreSpreadView {
  readonly id: string;
  readonly label: string;
  readonly count: number;
  readonly min: number | null;
  readonly max: number | null;
  readonly distribution: readonly {
    readonly value: ScoreValue;
    readonly label: string;
    readonly count: number;
  }[];
  /** True when an anonymous survey hides this question's totals for too few answers. */
  readonly suppressed?: boolean;
}

/** One scored card or one survey question, with my level and the visible spread. */
export interface ScoreItemView {
  /** The card's noteId (scoring) or the question id (survey). */
  readonly key: string;
  /** The card text or the question label. */
  readonly text: string;
  /** The card's source as stored (ADR 0074 §1); absent on a survey item. */
  readonly source?: CardSource;
  /** Scoring form: the card's author. Absent on a survey item. */
  readonly owner?: string;
  readonly ownerName?: string;
  /** My levels for this item (criterion → level, or question → level); empty before I answer. */
  readonly mine: Readonly<Record<string, ScoreValue>>;
  /** The spread per criterion (scoring) or the one spread for the question (survey). */
  readonly spreads: readonly ScoreSpreadView[];
  /** Derived sort key per card, present once totals are declared and the values are open. */
  readonly total?: number;
  readonly rank?: number;
}

/** One `score` artifact of the current step: card scores or a fixed-question survey. */
export interface ScoreView {
  readonly artifactId: string;
  readonly label: string;
  readonly form: 'cards' | 'questions';
  readonly scale: ScoreScale;
  readonly criteria: readonly {
    readonly id: string;
    readonly label: string;
    readonly low?: string;
    readonly high?: string;
  }[];
  readonly questions: readonly { readonly id: string; readonly label: string }[];
  readonly of?: string;
  readonly anonymous: boolean;
  readonly revealed: boolean;
  readonly total?: ScoreTotal;
  readonly items: readonly ScoreItemView[];
}

/** The visible score views of the current step (aggregate spreads only, never rater names). */
export function scoreViews(ctx: PrimitiveContext): ScoreView[] {
  return ctx.step.artifacts.flatMap((artifact): ScoreView[] => {
    if (artifact.kind !== 'score' || artifact.scale === undefined) return [];
    const scale = artifact.scale;
    const declared = { ...artifact, scale };
    const values = stepValues(ctx, artifact.id);
    const visibleValues = values.filter(ctx.visible);
    const revealed = revealedOf(ctx, artifact, values);
    const summary = summarizeScores(declared, visibleValues);
    const ownValue = visibleValues.find((value) => isMine(ctx, value, artifact.scope === 'group'));
    const parsedOwn = ownValue === undefined ? null : parseScoreText(ownValue.text);
    const anonymous = artifact.anonymous === true;
    const mineFor = (key: string): Record<string, ScoreValue> => {
      if (revealed && anonymous) return {};
      if (parsedOwn === null || parsedOwn.aggregate !== null) return {};
      if (artifact.questions !== undefined) {
        const value = parsedOwn.answers[key];
        return value === undefined ? {} : { [key]: value };
      }
      const byCriterion = parsedOwn.scores[key];
      return byCriterion === undefined ? {} : { ...byCriterion };
    };
    const emptySpread = (id: string, label: string): ScoreSpreadView => ({
      id,
      label,
      count: 0,
      min: null,
      max: null,
      distribution: [],
    });
    const criteria = (artifact.criteria ?? []).map((criterion) => ({
      id: criterion.id,
      label: criterion.label,
      ...(criterion.low !== undefined ? { low: criterion.low } : {}),
      ...(criterion.high !== undefined ? { high: criterion.high } : {}),
    }));
    const questions = (artifact.questions ?? []).map((question) => ({
      id: question.id,
      label: question.label,
    }));
    if (artifact.questions !== undefined) {
      return [
        {
          artifactId: artifact.id,
          label: artifact.label ?? artifact.id,
          form: 'questions' as const,
          scale,
          criteria: [],
          questions,
          anonymous,
          revealed,
          items: questions.map((question) => ({
            key: question.id,
            text: question.label,
            mine: mineFor(question.id),
            spreads: revealed
              ? [
                  (() => {
                    const spread =
                      summary.answers[question.id] ?? emptySpread(question.id, question.label);
                    if (anonymous && spread.count < ANONYMOUS_SURVEY_MIN_RESPONSES) {
                      return {
                        id: question.id,
                        label: question.label,
                        count: 0,
                        min: null,
                        max: null,
                        distribution: [],
                        suppressed: true,
                      };
                    }
                    return { id: question.id, label: question.label, ...spread };
                  })(),
                ]
              : [],
          })),
        },
      ];
    }
    const cardItems = visibleCards(ctx, artifact.of ?? '').map((card) => {
      const noteId = card.noteId as string;
      const spreads: ScoreSpreadView[] = revealed
        ? criteria.map((criterion) => ({
            id: criterion.id,
            label: criterion.label,
            ...(summary.cards[noteId]?.[criterion.id] ??
              emptySpread(criterion.id, criterion.label)),
          }))
        : [];
      const total = revealed ? summary.totals[noteId] : undefined;
      return {
        key: noteId,
        text: card.text,
        ...(card.source !== undefined ? { source: { ...card.source } } : {}),
        owner: card.owner,
        ownerName: ctx.nameOfOwner(card.owner),
        mine: mineFor(noteId),
        spreads,
        ...(total !== undefined ? { total } : {}),
      };
    });
    const ordered =
      revealed && artifact.total !== undefined
        ? [...cardItems].sort((first, second) => (second.total ?? 0) - (first.total ?? 0))
        : cardItems;
    const ranked = ordered.map((item, index) => ({
      ...item,
      ...(revealed && artifact.total !== undefined ? { rank: index + 1 } : {}),
    }));
    return [
      {
        artifactId: artifact.id,
        label: artifact.label ?? artifact.id,
        form: 'cards' as const,
        scale,
        criteria,
        questions: [],
        ...(artifact.of !== undefined ? { of: artifact.of } : {}),
        anonymous: false,
        revealed,
        ...(artifact.total !== undefined ? { total: artifact.total } : {}),
        items: ranked,
      },
    ];
  });
}

/** One column of a grid, as surfaces and the step contract read it. */
export interface GridColumnView {
  readonly id: string;
  readonly label: string;
  readonly prompt?: string;
  readonly cell: 'tick' | 'text' | 'score' | 'person';
}

/** One row of a grid: a peer's row, a declared label, or a card of the notes artifact it reads. */
export interface GridRowView {
  readonly id: string;
  readonly label: string;
  /** Notes rows: the card's source as stored (ADR 0074 §1). */
  readonly source?: CardSource;
  /** Where the row came from: a person's row, a declared label, or a notes card. */
  readonly kind: 'people' | 'labels' | 'notes';
  /** People rows: the peer whose row it is. Notes rows: the card's author. */
  readonly owner?: string;
  /** False when the write rule forbids this viewer to write in the row. */
  readonly writable: boolean;
}

/** One author's entry in one cell. */
export interface GridCellAuthorView {
  readonly owner: string;
  readonly ownerName: string;
  readonly value: GridCellValue;
  readonly relayedBy?: string;
}

/** One `grid` artifact of the current step (ADR 0043), with its rows resolved for this viewer. */
export interface GridView {
  readonly artifactId: string;
  readonly label: string;
  readonly write: 'own-row' | 'any' | 'others-rows';
  readonly rows: readonly GridRowView[];
  readonly columns: readonly GridColumnView[];
  readonly scale?: { readonly min: number; readonly max: number };
  /** Who writes the grid: absent for everyone, or a facilitator / the step's role holders. */
  readonly writer?: 'facilitator' | 'role';
  /** True when this grid is a frozen record (nobody may write it in this step). */
  readonly readOnly?: true;
  /** True unless the writer rule locks this viewer out of every row. */
  readonly writable: boolean;
  /** The humans a person cell may pick (agents and guests excluded), in roster order. */
  readonly people: readonly { readonly id: string; readonly name: string }[];
  /** True while the declaration holds values until a release or step end. */
  readonly held: boolean;
  /** True once the values are open to the room (or the artifact is not held). */
  readonly revealed: boolean;
  /** When a held grid's values open; absent on an unheld grid. */
  readonly reveal?: 'release' | 'step-end' | 'gate' | 'never';
  /** Distinct owners with a submitted cell while held and unrevealed (never who or what). */
  readonly cast?: number;
  /** Visible authors' cells: row id → column id → entries in first-write order. */
  readonly cells: Readonly<Record<string, Readonly<Record<string, readonly GridCellAuthorView[]>>>>;
  /** This viewer's own cells: row id → column id → value. */
  readonly mine: Readonly<Record<string, Readonly<Record<string, GridCellValue>>>>;
}

/** The visible grid views of the current step. */
export function gridViews(ctx: PrimitiveContext): GridView[] {
  const ownMember = ctx.state.roster.find((member) => member.peer === ctx.ownPeerId);
  const canFacilitate = ownMember?.capabilities.includes('facilitate') ?? false;
  const roleHolders = roleHoldersOf(ctx.state, ctx.step);
  // Participation (ADR 0073 §2): person cells pick and list the deciding members.
  const people = ctx.state.roster
    .filter((member) => isAssemblyMember(ctx.state, member) && !isGuestMember(member))
    .map((member) => ({ id: member.peer, name: member.name }));
  return ctx.step.artifacts.flatMap((artifact) => {
    const grid = artifact.grid;
    if (artifact.kind !== 'grid' || grid === undefined) return [];
    const values = stepValues(ctx, artifact.id);
    const revealed = revealedOf(ctx, artifact, values);
    const visibleValues = values.filter(
      (value) => ctx.visible(value) && (revealed || value.owner === ctx.ownPeerId),
    );
    const baseWritable =
      artifact.readOnly !== true &&
      !(artifact.writer === 'facilitator' && !canFacilitate) &&
      !(artifact.writer === 'role' && !roleHolders.includes(ctx.ownPeerId)) &&
      !(artifact.hiddenFrom === 'role' && roleHolders.includes(ctx.ownPeerId)) &&
      // Safety boundary (ADR 0073 §2): agents-excluded stays keyed on the bounded agent flag.
      !(ctx.agent && ctx.visibilityOf(ctx.step.id, artifact.id) === 'agents-excluded');
    const rowWritable = (rowOwner: string | undefined): boolean => {
      if (!baseWritable) return false;
      if (grid.rows.kind !== 'people') return grid.write === 'any';
      if (grid.write === 'own-row') return rowOwner === ctx.ownPeerId;
      if (grid.write === 'others-rows') return rowOwner !== ctx.ownPeerId;
      return true;
    };
    const rows: GridRowView[] = [];
    if (grid.rows.kind === 'people') {
      for (const member of [...ctx.state.roster]
        .filter((candidate) => isAssemblyMember(ctx.state, candidate) && !isGuestMember(candidate))
        .sort(
          (first, second) =>
            first.joinedAt - second.joinedAt || first.peer.localeCompare(second.peer),
        )) {
        rows.push({
          id: member.peer,
          label: member.name,
          kind: 'people',
          owner: member.peer,
          writable: rowWritable(member.peer),
        });
      }
    } else if (grid.rows.kind === 'labels') {
      for (const label of grid.rows.labels) {
        rows.push({
          id: label.id,
          label: label.label,
          kind: 'labels',
          writable: rowWritable(undefined),
        });
      }
    } else {
      const seen = new Set<string>();
      for (const card of ctx.state.artifacts) {
        if (
          card.stepId !== ctx.step.id ||
          card.artifactId !== grid.rows.of ||
          card.noteId === undefined ||
          card.deleted === true ||
          seen.has(card.noteId) ||
          !ctx.visible(card)
        ) {
          continue;
        }
        seen.add(card.noteId);
        rows.push({
          id: card.noteId,
          label: card.text,
          ...(card.source !== undefined ? { source: { ...card.source } } : {}),
          kind: 'notes',
          owner: card.owner,
          writable: rowWritable(card.owner),
        });
      }
    }
    const rowIds = new Set(rows.map((row) => row.id));
    const columnIds = new Set(grid.columns.map((column) => column.id));
    const cellMaps = new Map<string, Map<string, GridCellAuthorView[]>>();
    const mine: Record<string, Record<string, GridCellValue>> = {};
    const addCell = (
      row: string,
      column: string,
      author: GridCellAuthorView,
      own: boolean,
    ): void => {
      if (!rowIds.has(row) || !columnIds.has(column)) return;
      const byColumn = cellMaps.get(row) ?? new Map<string, GridCellAuthorView[]>();
      cellMaps.set(row, byColumn);
      const entries = byColumn.get(column) ?? [];
      entries.push(author);
      byColumn.set(column, entries);
      if (own) {
        const ownRow = mine[row] ?? {};
        ownRow[column] = author.value;
        mine[row] = ownRow;
      }
    };
    for (const value of visibleValues) {
      const own = value.owner === ctx.ownPeerId;
      for (const [row, columns] of Object.entries(cellsOf(value))) {
        for (const [column, cell] of Object.entries(columns)) {
          addCell(
            row,
            column,
            {
              owner: value.owner,
              ownerName: ctx.nameOfOwner(value.owner),
              value: cell,
              ...(value.relayedBy !== undefined
                ? { relayedBy: ctx.nameOfOwner(value.relayedBy) }
                : {}),
            },
            own,
          );
        }
      }
    }
    const cells: Record<string, Record<string, readonly GridCellAuthorView[]>> = {};
    for (const [row, byColumn] of cellMaps) {
      cells[row] = Object.fromEntries(byColumn);
    }
    const held = artifact.held === true;
    const reveal = held ? resolvedRevealOf(artifact, ctx.state.assembly) : undefined;
    const showCast =
      held && !revealed && !(ctx.agent && ctx.visibilityOf(ctx.step.id, artifact.id) !== 'all');
    const cast = showCast
      ? new Set(
          values
            .filter((value) => Object.keys(cellsOf(value)).length > 0)
            .map((value) => value.owner),
        ).size
      : undefined;
    return [
      {
        artifactId: artifact.id,
        label: artifact.label ?? artifact.id,
        write: grid.write,
        rows,
        ...(artifact.writer !== undefined ? { writer: artifact.writer } : {}),
        ...(artifact.readOnly === true ? { readOnly: true as const } : {}),
        writable: baseWritable,
        people,
        columns: grid.columns.map((column) => ({
          id: column.id,
          label: column.label,
          cell: column.cell,
          ...(column.prompt !== undefined ? { prompt: column.prompt } : {}),
        })),
        ...(grid.scale !== undefined ? { scale: { ...grid.scale } } : {}),
        held,
        revealed,
        ...(reveal !== undefined ? { reveal } : {}),
        ...(cast !== undefined ? { cast } : {}),
        cells,
        mine,
      },
    ];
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
    case 'grid':
      return Object.keys(cellsOf(value)).length > 0;
    case 'score': {
      const parsed = parseScoreText(value.text);
      if (parsed === null) return false;
      if (parsed.aggregate !== null) {
        return (
          (parsed.aggregate.respondents ?? 0) > 0 ||
          Object.keys(parsed.aggregate.cards).length > 0 ||
          Object.keys(parsed.aggregate.answers).length > 0
        );
      }
      return Object.keys(parsed.scores).length > 0 || Object.keys(parsed.answers).length > 0;
    }
    default:
      return value.text.trim() !== '';
  }
}

/** The held ballots of the current step that have not been revealed yet, with cast counts. */
export function sealedViews(ctx: PrimitiveContext): SealedView[] {
  return ctx.step.artifacts
    .filter(
      (artifact) =>
        artifactHeldIn(ctx.state, artifact) &&
        isBallotPlan(artifact) &&
        resolvedRevealOf(artifact, ctx.state.assembly) !== 'never',
    )
    .flatMap((artifact) => {
      const values = stepValues(ctx, artifact.id);
      if (revealedOf(ctx, artifact, values)) return [];
      // An agent excluded from the step's content must not learn who submitted something,
      // so only a room-shared ballot gives an agent the cast count at all.
      if (ctx.agent && ctx.visibilityOf(ctx.step.id, artifact.id) !== 'all') return [];
      const owners = new Set<string>();
      let aggregateRespondents = 0;
      for (const value of values) {
        if (!hasSubmission(artifact.kind, value)) continue;
        if (artifact.kind === 'score' && value.owner === 'anonymous') {
          const parsed = parseScoreText(value.text);
          aggregateRespondents += parsed?.aggregate?.respondents ?? 1;
        } else {
          owners.add(value.owner);
        }
      }
      return [
        {
          artifactId: artifact.id,
          kind: artifact.kind,
          cast: owners.size + aggregateRespondents,
          reveal: sealedRevealOf(ctx.step, resolvedRevealOf(artifact, ctx.state.assembly)),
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
    if (!artifactHeldIn(ctx.state, artifact)) continue;
    let count = 0;
    for (const value of stepValues(ctx, artifact.id)) {
      if (value.held !== true || !hasSubmission(artifact.kind, value)) continue;
      if (artifact.kind === 'score' && value.owner === 'anonymous') {
        const parsed = parseScoreText(value.text);
        count += parsed?.aggregate?.respondents ?? 1;
      } else {
        count += 1;
      }
    }
    counts[artifact.id] = count;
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
  options: { readonly ownPeerId?: string; readonly agent?: boolean } = {},
): BoardView[] {
  return (state.string.boards ?? []).map((board) => ({
    id: board.id,
    label: board.label,
    ...(board.prompt !== undefined ? { prompt: board.prompt } : {}),
    ...(board.keep === true ? { keep: true } : {}),
    ...(board.zones !== undefined
      ? {
          zones: board.zones.map((zone) => ({
            id: zone.id,
            label: zone.label,
            ...(zone.prompt !== undefined ? { prompt: zone.prompt } : {}),
            ...(zone.capacity !== undefined ? { capacity: zone.capacity } : {}),
          })),
        }
      : {}),
    notes: boardNotesOf(state, board.id)
      .filter((card) => !(options.agent === true && card.withheld !== undefined))
      .map((card) => {
        const attribution = (value: string | undefined): string | undefined =>
          value === undefined
            ? undefined
            : (state.roster.find((member) => member.peer === value)?.name ?? value);
        const statusByName = attribution(card.statusBy);
        const reviewByName = attribution(card.reviewBy);
        const followUpByName = attribution(card.followUpBy);
        const placeholder =
          card.withheld !== undefined &&
          options.ownPeerId !== undefined &&
          card.owner !== options.ownPeerId;
        const withheld = withheldViewFor(state, card, options.ownPeerId ?? '');
        return {
          boardId: board.id,
          noteId: card.noteId as string,
          owner: placeholder ? '' : card.owner,
          ownerName: placeholder
            ? ''
            : card.ledger !== undefined
              ? `${card.ledger.by.name} (earlier)`
              : nameOfOwner(card.owner),
          text: placeholder ? '' : card.text,
          ...(!placeholder && card.source !== undefined ? { source: { ...card.source } } : {}),
          ...(!placeholder && card.status !== undefined ? { status: card.status } : {}),
          ...(!placeholder && card.statusBy !== undefined ? { statusBy: card.statusBy } : {}),
          ...(!placeholder && statusByName !== undefined ? { statusByName } : {}),
          ...(!placeholder && card.review !== undefined ? { review: card.review } : {}),
          ...(!placeholder && card.reviewBy !== undefined ? { reviewBy: card.reviewBy } : {}),
          ...(!placeholder && reviewByName !== undefined ? { reviewByName } : {}),
          ...(!placeholder && card.followUp !== undefined ? { followUp: card.followUp } : {}),
          ...(!placeholder && followUpByName !== undefined ? { followUpByName } : {}),
          ...(!placeholder && card.presence !== undefined ? { presence: card.presence } : {}),
          ...(card.zone !== undefined ? { zone: card.zone } : {}),
          ...(!placeholder && card.rule !== undefined ? { rule: card.rule } : {}),
          ...(!placeholder && card.roomRule !== undefined ? { roomRule: card.roomRule } : {}),
          ...(!placeholder && card.charter !== undefined ? { charter: card.charter } : {}),
          ...(withheld !== undefined ? { withheld } : {}),
          ...(isProtectedRecordCard(card) ? { flagBlocked: true as const } : {}),
          ...(!placeholder && options.ownPeerId !== undefined
            ? (() => {
                const own = (state.flags ?? []).find(
                  (flag) =>
                    flag.artifactId === card.artifactId &&
                    flag.noteId === card.noteId &&
                    flag.peer === options.ownPeerId,
                );
                return own === undefined ? {} : { myFlag: own.need };
              })()
            : {}),
          ...(!placeholder && card.kept === true ? { kept: true } : {}),
          ...(card.ledger !== undefined && !placeholder ? { imported: true } : {}),
        };
      }),
  }));
}

/**
 * The kept entries whose review dates have come, as the state host's tick or a run start
 * recorded them (ADR 0051), with each card's live words. An entry that has since been
 * retired, unkept or given a different date is left out.
 */
export function dueForReviewViews(
  state: SessionState,
  options: { readonly ownPeerId?: string; readonly agent?: boolean } = {},
): DueReviewView[] {
  const views: DueReviewView[] = [];
  for (const due of state.dueReviews ?? []) {
    if (due.removal !== undefined) {
      views.push({
        boardId: '',
        boardLabel: '',
        noteId: '',
        owner: due.removal.member,
        ownerName: due.removal.name,
        text: `${due.removal.name} is removed until ${due.review}.`,
        review: due.review,
        removal: { member: due.removal.member, name: due.removal.name },
      });
      continue;
    }
    const board = (state.string.boards ?? []).find((candidate) => candidate.id === due.boardId);
    const card = state.artifacts.find(
      (candidate) =>
        candidate.stepId === BOARD_STEP_ID &&
        candidate.artifactId === due.boardId &&
        candidate.noteId === due.noteId &&
        candidate.deleted !== true,
    );
    if (board === undefined || card === undefined) continue;
    if (card.kept !== true || card.status === 'retired' || card.review !== due.review) continue;
    if (card.withheld !== undefined) {
      if (options.agent === true) continue;
      if (options.ownPeerId !== undefined && card.owner !== options.ownPeerId) continue;
    }
    const ownerName =
      card.ledger !== undefined
        ? `${card.ledger.by.name} (earlier)`
        : (state.roster.find((member) => member.peer === card.owner)?.name ?? 'Someone (removed)');
    const reviewByName =
      card.reviewBy === undefined
        ? undefined
        : (state.roster.find((member) => member.peer === card.reviewBy)?.name ?? card.reviewBy);
    views.push({
      boardId: board.id,
      boardLabel: board.label,
      noteId: due.noteId,
      owner: card.owner,
      ownerName,
      text: card.text,
      ...(card.source !== undefined ? { source: { ...card.source } } : {}),
      review: due.review,
      ...(card.reviewBy !== undefined ? { reviewBy: card.reviewBy } : {}),
      ...(reviewByName !== undefined ? { reviewByName } : {}),
      ...(card.ledger !== undefined ? { imported: true } : {}),
    });
  }
  return views;
}

/** The commitments carried into this run from a ledger (ADR 0046), in ledger order. */
export function openCommitmentViews(state: SessionState): OpenCommitmentView[] {
  return state.outputs
    .filter(
      (card) =>
        card.stepId === BOARD_STEP_ID &&
        card.ledger?.kind === 'commitment' &&
        card.deleted !== true,
    )
    .map((card) => ({
      stepId: card.stepId,
      artifactId: card.artifactId,
      owner: card.owner,
      ownerName: `${card.ledger?.by.name ?? ''} (earlier)`,
      text: card.text,
      ...(card.source !== undefined ? { source: { ...card.source } } : {}),
      ...(card.due !== undefined ? { due: card.due } : {}),
      helpers: [...(card.ledger?.helpers ?? [])],
      ...(card.status === 'done' || card.status === 'dropped' ? { status: card.status } : {}),
      at: card.ledger?.at ?? card.updatedAt,
    }));
}

/** The open-seat circle of the current step, when the step declares `roles.pick: 'open'`. */
export function openSeatsView(
  state: SessionState,
  step: StepPlan,
  ownPeerId: string,
): OpenSeatsView | undefined {
  if (step.roles?.pick !== 'open') return undefined;
  const stringIndex = state.stringIndex ?? 0;
  const seated = seatsOf(state, stringIndex, step.id);
  const only =
    step.roles.sameAs === undefined
      ? undefined
      : closedSeatsOf(state, stringIndex, step.roles.sameAs);
  return {
    seats: step.roles.seats ?? 0,
    seated: [...seated],
    mine: seated.includes(ownPeerId),
    ...(only !== undefined ? { only: [...only] } : {}),
  };
}
