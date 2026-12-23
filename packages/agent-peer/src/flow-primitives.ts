/**
 * Derived views for the ADR 0035 democratic primitives: card placement, categorical and
 * consent choices, sealed ballots, per-slot budget votes, side boards and open seats.
 *
 * The helpers are pure read-side projections of one session state. The caller supplies the
 * visibility predicate that already governs the rest of `FlowView`, so a held value or a
 * group-only card never leaks through a tally or a spread before it is visible.
 */
import {
  ANONYMOUS_SURVEY_MIN_RESPONSES,
  BOARD_STEP_ID,
  boardNotesOf,
  cellsOf,
  choicesOf,
  parseScoreText,
  placementsOf,
  seatsOf,
  summarizeScores,
  votesOf,
  type Artifact,
  type ArtifactPlan,
  type GridCellValue,
  type ScoreScale,
  type ScoreTotal,
  type ScoreValue,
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
  /** True once its author marked it Keep for the ledger (ADR 0046). */
  readonly kept?: boolean;
  /** True when the entry was brought in from a ledger; its text is read-only. */
  readonly imported?: boolean;
}

/** One declared side board with its live notes, in write order. */
export interface BoardView {
  readonly id: string;
  readonly label: string;
  readonly prompt?: string;
  /** True for a ledger board (ADR 0046): entries their author marks Keep outlive the run. */
  readonly keep?: boolean;
  readonly notes: readonly BoardNoteView[];
}

/** One commitment carried into this run from a ledger (ADR 0046). */
export interface OpenCommitmentView {
  readonly stepId: string;
  readonly artifactId: string;
  readonly owner: string;
  readonly ownerName: string;
  readonly text: string;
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
    artifact.kind === 'score' ||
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
    const revealed = revealedOf(artifact, values);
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
  readonly cell: 'tick' | 'text' | 'score';
}

/** One row of a grid: a peer's row, a declared label, or a card of the notes artifact it reads. */
export interface GridRowView {
  readonly id: string;
  readonly label: string;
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
  return ctx.step.artifacts.flatMap((artifact) => {
    const grid = artifact.grid;
    if (artifact.kind !== 'grid' || grid === undefined) return [];
    const values = stepValues(ctx, artifact.id);
    const revealed = revealedOf(artifact, values);
    const visibleValues = values.filter(
      (value) => ctx.visible(value) && (revealed || value.owner === ctx.ownPeerId),
    );
    const baseWritable =
      !(artifact.writer === 'facilitator' && !canFacilitate) &&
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
      for (const member of [...ctx.state.roster].sort(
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
    const reveal = held ? resolvedRevealOf(artifact) : undefined;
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
        artifact.held === true && isBallotPlan(artifact) && resolvedRevealOf(artifact) !== 'never',
    )
    .flatMap((artifact) => {
      const values = stepValues(ctx, artifact.id);
      if (revealedOf(artifact, values)) return [];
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
): BoardView[] {
  return (state.string.boards ?? []).map((board) => ({
    id: board.id,
    label: board.label,
    ...(board.prompt !== undefined ? { prompt: board.prompt } : {}),
    ...(board.keep === true ? { keep: true } : {}),
    notes: boardNotesOf(state, board.id).map((card) => ({
      boardId: board.id,
      noteId: card.noteId as string,
      owner: card.owner,
      ownerName:
        card.ledger !== undefined ? `${card.ledger.by.name} (earlier)` : nameOfOwner(card.owner),
      text: card.text,
      ...(card.status !== undefined ? { status: card.status } : {}),
      ...(card.statusBy !== undefined ? { statusBy: card.statusBy } : {}),
      ...(card.kept === true ? { kept: true } : {}),
      ...(card.ledger !== undefined ? { imported: true } : {}),
    })),
  }));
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
  const seated = seatsOf(state, state.stringIndex ?? 0, step.id);
  return {
    seats: step.roles.seats ?? 0,
    seated: [...seated],
    mine: seated.includes(ownPeerId),
  };
}
