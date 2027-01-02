/**
 * The summary screen's projection: what the structure that just ended produced, read from
 * this structure instance's own outputs through its own declarations.
 */
import {
  BOARD_STEP_ID,
  chainGroups,
  commitmentText,
  consentStateOf,
  followUpText,
  isVisibleTo,
  linesOf,
  parseChoiceValue,
  placementsOf,
  proposalVersionOf,
  raisedEntryText,
  raisedOutcomeText,
  ratingOf,
  recordedHelpersOf,
  valueOwnerLabel,
  votesOf,
  type Artifact,
  type ArtifactPlan,
  type SessionState,
} from '@libcon/engine';

import { rankCards, type RatedCard, type ReleasedScore } from '../ratings.js';
import { assembleStatement, slotDotCounts, type StatementCardInput } from '../statement.js';
import { verdictOf } from '../verdict.js';
import type { SummaryArtifactView, SummaryDetailView, SummaryView } from './types.js';

/** Everything the summary projection reads besides the state. */
export interface SummaryViewer {
  readonly peer: string;
  readonly meAgent: boolean;
  readonly visibilityOf: (
    stepId: string,
    artifactId: string,
  ) => 'all' | 'group' | 'agents-excluded';
  readonly nameOfOwner: (owner: string) => string;
}

/** What a proposal or decision says beside its words: why, who follows it up, when it returns. */
function recordDetails(
  card: Artifact,
  nameOfOwner: (owner: string) => string,
): SummaryDetailView[] {
  const setBy = card.followUpBy === undefined ? undefined : nameOfOwner(card.followUpBy);
  return [
    ...(card.driver !== undefined ? [{ label: 'Why', text: card.driver }] : []),
    ...(card.followUp !== undefined
      ? [{ label: 'Follow-up', text: followUpText(card.followUp, setBy) }]
      : []),
    ...(card.review !== undefined ? [{ label: 'Review', text: card.review }] : []),
    ...(card.raised !== undefined
      ? [
          {
            label: 'Raised before it was agreed',
            text: `${card.raised.by.map(raisedEntryText).join('; ')}. ${raisedOutcomeText(card.raised)}`,
          },
        ]
      : []),
  ];
}

/** The words of the cards folded into this one (ADR 0080), each under its author. */
function foldedDetails(
  card: Artifact,
  nameOfOwner: (owner: string) => string,
): SummaryDetailView[] {
  return (card.folded ?? []).map((entry) => ({
    label: `Also written by ${nameOfOwner(entry.owner)}`,
    text: entry.text,
  }));
}

/** `details` only when there is something to say. */
function withDetails(details: readonly SummaryDetailView[]): Pick<SummaryArtifactView, 'details'> {
  return details.length > 0 ? { details } : {};
}

/**
 * A proposal as its decision reads now: recorded in its own words ("We agreed that …"), and with
 * the follow-up somebody may have taken on since (`setBoardFollowUp`). A summary that still showed
 * the proposal would contradict the board.
 */
function asDecided(state: SessionState, card: Artifact): Artifact {
  const recorded = state.outputs.filter(
    (value) =>
      value.deleted !== true &&
      value.decision?.proposal === card.noteId &&
      value.decision?.version === proposalVersionOf(card),
  );
  const entry = recorded.find((value) => value.stepId === BOARD_STEP_ID) ?? recorded[0];
  if (entry === undefined) return card;
  return {
    ...card,
    text: entry.text,
    ...(entry.followUp !== undefined ? { followUp: entry.followUp } : {}),
    ...(entry.followUpBy !== undefined ? { followUpBy: entry.followUpBy } : {}),
    ...(entry.raised !== undefined ? { raised: entry.raised } : {}),
  };
}

/**
 * The harvest in the order people look for it. A note and its count are one card: two cards with
 * one id would show the same words twice, or push the counted one to the end. What the structure
 * set out to make comes first, then what was counted or agreed (strongest first), then the rest.
 * A card something hangs on comes out of the raw notes with it, so a build never stands alone.
 */
function resultsFirst(
  curated: readonly SummaryArtifactView[],
  raw: readonly SummaryArtifactView[],
  results: ReadonlySet<SummaryArtifactView>,
): Pick<SummaryView, 'artifacts' | 'notes'> {
  const leads: SummaryArtifactView[] = [];
  const settled: SummaryArtifactView[] = [];
  const rest: SummaryArtifactView[] = [];
  /** Where each counted card stands in `settled`, by note id. */
  const merged = new Map<string, number>();
  const note = new Map<string, SummaryArtifactView>();
  for (const card of [...curated, ...raw]) {
    if (!results.has(card) && card.noteId !== undefined && !note.has(card.noteId)) {
      note.set(card.noteId, card);
    }
  }
  for (const card of curated) {
    if (!results.has(card)) continue;
    const at = card.noteId === undefined ? undefined : merged.get(card.noteId);
    if (at !== undefined) {
      // Counted twice (a consent and its second pass, two ballots): one card says both.
      const before = settled[at] as SummaryArtifactView;
      const badges = [before.badge, card.badge].filter(
        (badge, index, all) => badge !== undefined && all.indexOf(badge) === index,
      );
      settled[at] = {
        ...before,
        ...card,
        label: before.label,
        badge: badges.join(' · '),
      };
      continue;
    }
    const own = card.noteId === undefined ? undefined : note.get(card.noteId);
    settled.push(own === undefined ? card : { ...own, ...card, label: own.label });
    if (card.noteId !== undefined) merged.set(card.noteId, settled.length - 1);
  }
  for (const card of curated) {
    if (results.has(card)) continue;
    if (card.noteId !== undefined && merged.has(card.noteId)) continue;
    (card.headline === true ? leads : rest).push(card);
  }
  // Agreed before open, whatever order they were written in; otherwise the order they came in.
  settled.sort((a, b) => Number(b.headline === true) - Number(a.headline === true));

  const shown = new Set([...leads, ...settled, ...rest].map((card) => card.noteId));
  const wanted = new Set(
    rest.flatMap((card) =>
      card.replyTo !== undefined && !shown.has(card.replyTo) ? [card.replyTo] : [],
    ),
  );
  const promoted = raw.filter((card) => card.noteId !== undefined && wanted.has(card.noteId));
  const left = raw.filter(
    (card) => !promoted.includes(card) && (card.noteId === undefined || !merged.has(card.noteId)),
  );
  return { artifacts: [...leads, ...settled, ...promoted, ...rest], notes: left };
}

/**
 * What the session decided, for its closing screen: the live entries this run recorded on the
 * Decisions board, as this viewer may read them. Earlier runs' entries are on the board itself.
 */
export function projectDecided(
  state: SessionState,
  peer: string,
  nameOfOwner: (owner: string) => string,
): SummaryArtifactView[] {
  return state.outputs
    .filter(
      (card) =>
        card.stepId === BOARD_STEP_ID &&
        card.decision !== undefined &&
        card.ledger === undefined &&
        card.deleted !== true &&
        card.withheld === undefined &&
        card.status !== 'retired' &&
        isVisibleTo(state, card, peer),
    )
    .map((card) => ({
      label: 'Decision',
      ownerName: nameOfOwner(card.owner),
      items: [card.text],
      ...withDetails(recordDetails(card, nameOfOwner)),
      owner: card.owner,
      headline: true as const,
      ...(card.noteId !== undefined ? { noteId: card.noteId } : {}),
    }));
}

/** What the structure that just ended produced, as this viewer sees it. */
export function projectSummaryOutputs(
  state: SessionState,
  viewer: SummaryViewer,
): Pick<SummaryView, 'artifacts' | 'notes' | 'roomHasItems'> {
  const { peer, meAgent, visibilityOf, nameOfOwner } = viewer;
  const summaryState = state.summary;
  const empty = {
    artifacts: [] as SummaryArtifactView[],
    notes: [] as SummaryArtifactView[],
    roomHasItems: false,
  };
  if (!summaryState) return empty;
  const block = state.string.structures.find(
    (candidate) => candidate.id === summaryState.structureId,
  );
  if (!block) return empty;
  const entryIndex = summaryState.stringIndex;
  const reachedIndex =
    state.reached?.find((entry) => entry.stringIndex === entryIndex)?.stepIndex ??
    block.steps.length - 1;
  const reachedSteps = block.steps.slice(0, reachedIndex + 1);
  const stepOrder = new Map(block.steps.map((candidate, index) => [candidate.id, index]));
  const finalIndex = reachedIndex;

  interface DeclInfo {
    readonly id: string;
    firstIndex: number;
    lastIndex: number;
    first: ArtifactPlan;
    last: ArtifactPlan;
    lastStepId: string;
  }
  const declarations = new Map<string, DeclInfo>();
  for (const [index, candidateStep] of reachedSteps.entries()) {
    for (const artifact of candidateStep.artifacts) {
      const seen = declarations.get(artifact.id);
      if (seen === undefined) {
        declarations.set(artifact.id, {
          id: artifact.id,
          firstIndex: index,
          lastIndex: index,
          first: artifact,
          last: artifact,
          lastStepId: candidateStep.id,
        });
      } else {
        seen.lastIndex = index;
        seen.last = artifact;
        seen.lastStepId = candidateStep.id;
      }
    }
  }
  const stepById = (stepId: string) => block.steps.find((step) => step.id === stepId);
  const declarationAt = (stepId: string, artifactId: string): ArtifactPlan | undefined =>
    stepById(stepId)?.artifacts.find((artifact) => artifact.id === artifactId);
  const visibilityAt = (stepId: string): 'all' | 'group' | 'agents-excluded' =>
    stepById(stepId)?.visibility ?? 'group';

  // Every live copy of this structure's own values: written or carried into this entry,
  // not torn off. Visibility is judged at the structure's end below, so a note that was
  // private and later shared still appears.
  const instanceValues = state.outputs.filter((value) => {
    if (value.deleted === true) return false;
    if (!stepOrder.has(value.stepId)) return false;
    if (value.entry !== undefined && value.entry !== entryIndex) return false;
    return true;
  });

  const kindOfValue = (value: Artifact): string =>
    declarationAt(value.stepId, value.artifactId)?.kind ??
    declarations.get(value.artifactId)?.last.kind ??
    'notes';
  const identityOf = (value: Artifact): string => {
    const kind = kindOfValue(value);
    if (kind === 'notes' || kind === 'links') {
      // A copy made by holding a card keeps its source card's id: de-duplicate by that
      // source, so a note held several times appears once.
      const source = value.broughtFrom?.noteId ?? value.noteId;
      if (source !== undefined) return `${kind}\u0000${source}`;
      return `${kind}\u0000${value.artifactId}\u0000${value.owner}`;
    }
    if (kind === 'rating' || kind === 'votes' || kind === 'drawing' || kind === 'score') {
      return `${kind}\u0000${value.stepId}\u0000${value.artifactId}\u0000${value.owner}`;
    }
    return `${kind}\u0000${value.artifactId}\u0000${value.owner}`;
  };
  // The newest copy of each value inside this structure: an edit or a status mark made
  // after a carry supersedes the earlier copy.
  const latest = new Map<string, Artifact>();
  const valueOrder: string[] = [];
  for (const value of instanceValues) {
    const key = identityOf(value);
    const previous = latest.get(key);
    if (previous === undefined) {
      valueOrder.push(key);
      latest.set(key, value);
      continue;
    }
    const at = stepOrder.get(value.stepId) ?? -1;
    const previousAt = stepOrder.get(previous.stepId) ?? -1;
    if (at > previousAt || (at === previousAt && value.updatedAt >= previous.updatedAt)) {
      latest.set(key, value);
    }
  }
  const values = valueOrder
    .map((key) => latest.get(key))
    .filter((value): value is Artifact => value !== undefined);

  const droppedByDeclaration = (value: Artifact): boolean => {
    const declared = declarations.get(value.artifactId)?.last;
    if (declared === undefined || declared.kind !== 'notes') return false;
    return value.status !== undefined && declared.dropStatus?.includes(value.status) === true;
  };
  // A card written in a solo group-visible step belongs to its author alone until a
  // reached later step carries it to the group or the room.
  const privateToAuthor = (value: Artifact): boolean => {
    const home = stepById(value.stepId);
    if (home?.visibility !== 'group' || home.grouping.kind !== 'solo') return false;
    const homeAt = stepOrder.get(value.stepId) ?? -1;
    return !reachedSteps.some((candidate, index) => {
      if (index <= homeAt) return false;
      return candidate.artifacts.some((declared) => {
        if (
          declared.id !== value.artifactId ||
          declared.carry === 'none' ||
          (declared.kind !== 'notes' && declared.kind !== 'links')
        ) {
          return false;
        }
        if (
          declared.carryStatus !== undefined &&
          (value.status === undefined || !declared.carryStatus.includes(value.status))
        ) {
          return false;
        }
        return !(
          value.status !== undefined && declared.dropStatus?.includes(value.status) === true
        );
      });
    });
  };
  // Whether a value is shared with the room at the end of the structure: the engine's
  // privacy predicate, the solo step's privacy and the declaration's dropped statuses
  // agree. Viewer-independent, so every viewer gets the same public harvest.
  const sharedValue = (value: Artifact): boolean =>
    isVisibleTo(state, value, null) && !privateToAuthor(value) && !droppedByDeclaration(value);
  const visibleToViewer = (value: Artifact): boolean => isVisibleTo(state, value, peer);
  const agentAllows = (value: Artifact, info: DeclInfo): boolean =>
    !meAgent ||
    visibilityAt(info.lastStepId) === 'all' ||
    visibilityAt(value.stepId) === 'all' ||
    value.owner === peer;
  const ownPrivate = (value: Artifact, info: DeclInfo): boolean =>
    !sharedValue(value) &&
    value.owner === peer &&
    visibleToViewer(value) &&
    agentAllows(value, info);

  // The artifact's last declaration labels its cards, never whichever copy is newest; a
  // card owned by someone else loses the first person ("My challenges" -> "Challenges").
  const declarationLabelOf = (info: DeclInfo): string => info.last.label ?? info.last.id;
  const labelFor = (label: string, owner: string): string => {
    if (owner === peer) return label;
    const rest = label.startsWith('My ')
      ? label.slice(3)
      : label.startsWith('Our ')
        ? label.slice(4)
        : '';
    if (rest === '') return label;
    return `${rest[0]?.toUpperCase()}${rest.slice(1)}`;
  };
  const lookupFor = (onlyYou: boolean): Artifact[] =>
    state.outputs.filter(
      (value) =>
        value.deleted !== true &&
        (onlyYou ? visibleToViewer(value) : sharedValue(value)) &&
        (!meAgent ||
          visibilityOf(value.stepId, value.artifactId) === 'all' ||
          visibilityAt(value.stepId) === 'all' ||
          value.owner === peer),
    );

  /** True when consent was asked on `target`: cards hanging on it are talk about the answer. */
  const talkOf = (target: string): boolean =>
    reachedSteps.some((candidate) =>
      candidate.artifacts.some(
        (artifact) =>
          artifact.kind === 'choice' && artifact.consent === true && artifact.of === target,
      ),
    );

  const ratedNotes = new Set<string>();
  for (const candidate of reachedSteps) {
    if (candidate.routing !== undefined) ratedNotes.add(candidate.routing.of);
  }
  const ratingIds = new Set(
    [...declarations.values()].filter((info) => info.last.kind === 'rating').map((info) => info.id),
  );

  const roomHasItems = values.some((value) => {
    const info = declarations.get(value.artifactId);
    if (info === undefined || info.last.writer === 'facilitator') return false;
    if (info.last.kind === 'notes') return value.text.trim() !== '';
    return true;
  });

  const scoresFor = (onlyYou: boolean): ReleasedScore[] =>
    values
      .filter(
        (value) =>
          ratingIds.has(value.artifactId) &&
          value.deleted !== true &&
          (onlyYou ? !sharedValue(value) && value.owner === peer : sharedValue(value)),
      )
      .map((value) => ({
        ...ratingOf(value),
        rater: value.owner,
        round: stepOrder.get(value.stepId) ?? 0,
      }));

  /** True when this structure assembles a sentence from slotted cards. */
  const sentenceParts = [...declarations.values()].some(
    (info) => info.last.sentence !== undefined && (info.last.slots?.length ?? 0) > 0,
  );

  /** True for free notes a step asks for beside an assembled sentence. */
  const besideSentence = (id: string): boolean =>
    declarations.get(id)?.last.kind === 'notes' &&
    declarations.get(id)?.last.slots === undefined &&
    reachedSteps.some(
      (step) =>
        step.artifacts.some((artifact) => artifact.id === id) &&
        step.artifacts.some((artifact) => artifact.sentence !== undefined),
    );

  const curated: SummaryArtifactView[] = [];
  const raw: SummaryArtifactView[] = [];
  /** The cards a count or a consent settled: what the structure came to, strongest first. */
  const results = new Set<SummaryArtifactView>();
  for (const info of declarations.values()) {
    // A facilitator's framing statement (purpose, worst result, challenge) is pinned
    // above the board, not a harvest output.
    if (info.last.writer === 'facilitator') continue;
    if (info.last.kind === 'none') continue;
    const allValues = values.filter((value) => value.artifactId === info.id);
    const publicValues = allValues.filter(
      (value) => sharedValue(value) && agentAllows(value, info),
    );
    const privateValues = allValues.filter((value) => ownPrivate(value, info));

    const emit = (artifactValues: readonly Artifact[], onlyYou: boolean): void => {
      if (artifactValues.length === 0) return;
      const scopeValues = values.filter((value) =>
        onlyYou
          ? sharedValue(value) || (value.owner === peer && visibleToViewer(value))
          : sharedValue(value) && agentAllows(value, info),
      );
      const lookup = lookupFor(onlyYou);
      const allowText = (value: Artifact): boolean =>
        (onlyYou ? visibleToViewer(value) : sharedValue(value)) &&
        (!meAgent ||
          visibilityOf(value.stepId, value.artifactId) === 'all' ||
          visibilityAt(value.stepId) === 'all' ||
          value.owner === peer);
      const linesFor = (valuesOfArtifact: readonly Artifact[]): string[] => {
        const step = stepById(info.lastStepId);
        const declared = declarationAt(info.lastStepId, info.id) ?? info.last;
        return valuesOfArtifact
          .flatMap(({ folded: _folded, ...value }) =>
            // Folded-in words are named apart, in `details`, not run on as this card's own.
            linesOf(state, declared, [value], scopeValues, step?.artifacts ?? [], lookup),
          )
          .filter((line) => line !== '');
      };
      const visibleCardOf = (noteId: string): Artifact | undefined => {
        let best: Artifact | undefined;
        const consider = (value: Artifact): void => {
          if (value.deleted === true || value.noteId !== noteId || !allowText(value)) return;
          if (best === undefined || value.updatedAt >= best.updatedAt) best = value;
        };
        for (const value of scopeValues) consider(value);
        for (const value of lookup) consider(value);
        for (const value of state.artifacts) consider(value);
        return best;
      };
      const fieldsOf = (
        value: Artifact,
      ): Pick<
        SummaryArtifactView,
        'owner' | 'ink' | 'noteId' | 'replyTo' | 'source' | 'details'
      > => ({
        ...withDetails(foldedDetails(value, nameOfOwner)),
        ...(value.scope === 'participant' ? { owner: value.owner } : {}),
        ...(value.ink !== undefined ? { ink: value.ink } : {}),
        ...(value.noteId !== undefined ? { noteId: value.noteId } : {}),
        // A build, a question or a reaction stacks under the card it hangs on, like a reply.
        ...((value.replyTo ?? value.attachedTo) !== undefined
          ? { replyTo: value.replyTo ?? (value.attachedTo as string) }
          : {}),
        ...(value.source !== undefined ? { source: { ...value.source } } : {}),
      });
      /**
       * The label a summary card carries. Normally the artifact's last declaration names the
       * harvest; a card that a later declaration's `carryStatus`/`dropStatus` left behind is
       * named by the declaration it actually reached (a way never marked to stop stays
       * "Ways to fail", not "What we stop").
       */
      const summaryLabel = (value: Artifact): string => {
        const last = info.last;
        const excluded =
          (last.carryStatus !== undefined &&
            (value.status === undefined || !last.carryStatus.includes(value.status))) ||
          (last.dropStatus !== undefined &&
            value.status !== undefined &&
            last.dropStatus.includes(value.status));
        if (value.stepId !== info.lastStepId && excluded) {
          return declarationAt(value.stepId, info.id)?.label ?? declarationLabelOf(info);
        }
        // A card is what the step it was written in asked for: a later step that carries it under
        // another label ("What partners told me") does not rename it. A step that keeps cards by
        // their status does: what it kept is the outcome it names.
        if (last.kind === 'notes' && last.carryStatus === undefined) {
          const born = value.bornStepId ?? value.stepId;
          return declarationAt(born, info.id)?.label ?? declarationLabelOf(info);
        }
        return declarationLabelOf(info);
      };
      const addCards = (
        target: SummaryArtifactView[],
        declaredValues: readonly Artifact[],
      ): void => {
        // A self-attaching notes artifact is a set of why-chains; each card is its own view
        // stacked under its parent (ADR 0041).
        if (info.last.kind === 'notes' && info.last.attachTo === info.id) {
          for (const chain of chainGroups(declaredValues)) {
            for (const node of chain.nodes) {
              const value = node.value;
              const items = linesFor([value]);
              if (items.length === 0) continue;
              const parent = value.attachedTo;
              target.push({
                label: labelFor(summaryLabel(value), value.owner),
                ownerName: valueOwnerLabel(state, value),
                items,
                ...fieldsOf(value),
                ...(parent !== undefined ? { replyTo: parent } : {}),
                ...(onlyYou ? { onlyYou: true } : {}),
              });
            }
          }
          return;
        }
        for (const value of declaredValues) {
          const label = labelFor(summaryLabel(value), value.owner);
          const ownerName = valueOwnerLabel(state, value);
          if (info.last.kind === 'list') {
            for (const line of linesFor([value])) {
              target.push({
                label,
                ownerName,
                items: [line],
                ...fieldsOf(value),
                ...(onlyYou ? { onlyYou: true } : {}),
              });
            }
            continue;
          }
          // Who joined a commitment is said on the card's own line, not at the end of its words.
          const commitment = info.last.kind === 'commitment';
          const joined = commitment ? recordedHelpersOf(state, value).map(nameOfOwner) : [];
          const items = commitment ? [commitmentText(value)] : linesFor([value]);
          if (items.length === 0) continue;
          target.push({
            label,
            ownerName,
            items,
            ...(joined.length > 0 ? { badge: `joined by ${joined.join(', ')}` } : {}),
            ...fieldsOf(value),
            ...(onlyYou ? { onlyYou: true } : {}),
          });
        }
      };
      const kind = info.last.kind;
      if (kind === 'score') {
        const declared = declarationAt(info.lastStepId, info.id) ?? info.last;
        if (declared.kind !== 'score' || declared.scale === undefined) return;
        // An anonymous survey reads as totals only: never a per-answer card.
        if (declared.anonymous === true && onlyYou) return;
        const newest = new Map<string, Artifact>();
        for (const value of artifactValues) {
          const previous = newest.get(value.owner);
          if (previous === undefined || value.updatedAt >= previous.updatedAt) {
            newest.set(value.owner, value);
          }
        }
        const step = stepById(info.lastStepId);
        const lines = linesOf(
          state,
          declared,
          [...newest.values()],
          scopeValues,
          step?.artifacts ?? [],
          lookup,
        ).filter((line) => line !== '');
        if (lines.length === 0) return;
        curated.push({
          label: declarationLabelOf(info),
          ownerName: '',
          items: lines,
          ...(onlyYou ? { onlyYou: true } : {}),
        });
        return;
      }
      if (kind === 'choice' && info.last.consent === true) {
        const optionDefs = info.last.options?.length
          ? info.last.options
          : [
              { id: 'agree', label: 'Agree' },
              { id: 'not-yet', label: 'Not yet' },
              { id: 'object', label: 'Object' },
            ];
        const targetCards = scopeValues.filter(
          (value) =>
            value.artifactId === info.last.of &&
            value.noteId !== undefined &&
            value.deleted !== true,
        );
        const consents =
          info.last.of !== undefined
            ? consentStateOf(state, block, entryIndex, info.last.of)
            : undefined;
        const cardStateById = new Map((consents?.cards ?? []).map((card) => [card.noteId, card]));
        for (const card of targetCards) {
          const noteId = card.noteId as string;
          const version = proposalVersionOf(card);
          const tallies = optionDefs.map((option) => {
            const voters = artifactValues
              .filter((value) => {
                const records = parseChoiceValue(value.text).history.filter(
                  (record) => record.noteId === noteId && record.version === version,
                );
                const last = records[records.length - 1];
                return last?.option === option.id;
              })
              .map((value) => value.owner);
            return {
              option: option.id,
              label: option.label,
              count: voters.length,
              voters,
            };
          });
          const cardState = cardStateById.get(noteId);
          const verdict = verdictOf(
            {
              outcome: cardState?.status as never,
              tallies,
              version,
              ...(cardState !== undefined
                ? {
                    noAnswer: cardState.noAnswer,
                    lazyConsent: cardState.lazyConsent,
                    confirmed: cardState.confirmed,
                  }
                : {}),
            },
            true,
          );
          const agreed = cardState?.status === 'agreed';
          const readable = visibleCardOf(noteId);
          const now = agreed && readable !== undefined ? asDecided(state, readable) : readable;
          const shown: SummaryArtifactView = {
            label: labelFor(declarationLabelOf(info), card.owner),
            ownerName: nameOfOwner(card.owner),
            items: [now?.text ?? 'a card'],
            badge: verdict.label,
            ...(agreed ? { headline: true as const } : {}),
            ...fieldsOf(card),
            ...withDetails([
              ...recordDetails(now ?? card, nameOfOwner),
              ...(readable === undefined ? [] : foldedDetails(readable, nameOfOwner)),
            ]),
            ...(onlyYou ? { onlyYou: true } : {}),
          };
          curated.push(shown);
          results.add(shown);
        }
        return;
      }
      if (ratedNotes.has(info.id) && ratingIds.size > 0) {
        // 25/10 Crowdsourcing: ideas ranked by their released score totals.
        const cards: RatedCard[] = artifactValues
          .filter((value) => value.noteId !== undefined)
          .map((value) => ({
            noteId: value.noteId as string,
            text: value.text,
            ...(value.source !== undefined ? { source: { ...value.source } } : {}),
            ownerName: nameOfOwner(value.owner),
            mine: value.owner === peer,
          }));
        const scores = scoresFor(onlyYou);
        const ranked = rankCards(cards, scores);
        const rankedById = new Map(ranked.map((card) => [card.noteId, card]));
        const valueByNote = new Map(
          artifactValues.flatMap((value) =>
            value.noteId !== undefined ? [[value.noteId, value] as const] : [],
          ),
        );
        const ordered = [...ranked, ...cards.filter((card) => !rankedById.has(card.noteId))];
        for (const card of ordered) {
          const value = valueByNote.get(card.noteId);
          if (value === undefined) continue;
          const score = rankedById.get(card.noteId);
          const item =
            score === undefined
              ? card.text
              : `${card.text} — ${score.total} ${score.total === 1 ? 'point' : 'points'} (${score.count} ${score.count === 1 ? 'score' : 'scores'})`;
          curated.push({
            label: labelFor(declarationLabelOf(info), value.owner),
            ownerName: nameOfOwner(value.owner),
            items: [item],
            ...fieldsOf(value),
            ...(onlyYou ? { onlyYou: true } : {}),
          });
        }
        return;
      }
      if (kind === 'votes') {
        // A ballot over the parts of a sentence is already told by the sentence and by the dots on
        // each part: its own cards would set the losing parts beside the result.
        if (info.last.perSlot === true && sentenceParts) return;
        const declared = declarationAt(info.lastStepId, info.id) ?? info.last;
        const pointsPerDot = declared.step ?? 1;
        const candidates = new Map<
          string,
          {
            readonly forOwner: string;
            readonly entry: string;
            readonly note: string | undefined;
            count: number;
          }
        >();
        for (const record of artifactValues) {
          for (const dot of votesOf(record)) {
            if (dot.side !== 'yes') continue;
            const key = `${dot.for}\u0000${dot.entry}\u0000${dot.note ?? ''}`;
            const existing = candidates.get(key);
            if (existing !== undefined) existing.count += pointsPerDot;
            else {
              candidates.set(key, {
                forOwner: dot.for,
                entry: dot.entry,
                note: dot.note,
                count: pointsPerDot,
              });
            }
          }
        }
        for (const candidate of [...candidates.values()].sort(
          (first, second) => second.count - first.count,
        )) {
          let item: string;
          let ownerName: string;
          let labelOwner: string;
          let fields: ReturnType<typeof fieldsOf> | Pick<SummaryArtifactView, 'owner'>;
          if (candidate.note !== undefined) {
            const card = visibleCardOf(candidate.note);
            const owner = card?.owner ?? candidate.forOwner;
            item = card?.text ?? 'a card';
            ownerName = nameOfOwner(owner);
            labelOwner = owner;
            fields = card !== undefined ? fieldsOf(card) : {};
          } else {
            const target =
              stepById(info.lastStepId)?.artifacts.find(
                (artifact) => artifact.id === candidate.entry,
              ) ?? declarations.get(candidate.entry)?.last;
            ownerName = nameOfOwner(candidate.forOwner);
            labelOwner = candidate.forOwner;
            item = `${ownerName}’s ${target?.label ?? candidate.entry}`;
            fields = target?.scope === 'group' ? {} : { owner: candidate.forOwner };
          }
          const badge =
            pointsPerDot === 1
              ? `${candidate.count} ${candidate.count === 1 ? 'dot' : 'dots'}`
              : `${candidate.count} ${candidate.count === 1 ? 'point' : 'points'}`;
          const shown: SummaryArtifactView = {
            label: labelFor(declarationLabelOf(info), labelOwner),
            ownerName,
            items: [item],
            badge,
            ...fields,
            ...(onlyYou ? { onlyYou: true } : {}),
          };
          curated.push(shown);
          results.add(shown);
        }
        return;
      }
      if (kind === 'placement') {
        const declared = declarationAt(info.lastStepId, info.id) ?? info.last;
        const step = stepById(info.lastStepId);
        const board =
          step?.surface?.board === undefined
            ? undefined
            : block.boards?.find((candidate) => candidate.id === step.surface?.board);
        const placements = new Map<
          string,
          Array<{ readonly owner: string; readonly values: Readonly<Record<string, number>> }>
        >();
        const cardOrder: string[] = [];
        for (const value of artifactValues) {
          for (const [noteId, axes] of Object.entries(placementsOf(value))) {
            if (!placements.has(noteId)) cardOrder.push(noteId);
            const entries = placements.get(noteId) ?? [];
            entries.push({ owner: value.owner, values: axes });
            placements.set(noteId, entries);
          }
        }
        const items: string[] = [];
        const pct = (value: number): string => `${Math.round(value * 100)}%`;
        for (const noteId of cardOrder) {
          const entries = placements.get(noteId) ?? [];
          for (const axis of declared.axes ?? []) {
            const points = entries
              .map((entry) => entry.values[axis])
              .filter((value): value is number => typeof value === 'number');
            if (points.length === 0) continue;
            const name =
              board?.axes?.find((candidate) => candidate.id === axis)?.label ??
              step?.artifacts.find((candidate) => candidate.id === axis)?.label ??
              axis;
            const low = Math.min(...points);
            const high = Math.max(...points);
            const spread =
              points.length === 1
                ? `${name}: one placement at ${pct(low)}`
                : low === high
                  ? `${name}: everyone at ${pct(low)} (${points.length})`
                  : `${name}: range ${pct(low)}–${pct(high)} across ${points.length} ${state.assembly === 'agents' ? 'agents' : 'people'}`;
            items.push(`“${visibleCardOf(noteId)?.text ?? 'a card'}” — ${spread}`);
          }
        }
        if (items.length > 0) {
          curated.push({
            label: labelFor(declarationLabelOf(info), ''),
            ownerName: '',
            items,
            ...(onlyYou ? { onlyYou: true } : {}),
          });
        }
        return;
      }
      if (
        kind === 'notes' &&
        info.last.slots !== undefined &&
        info.last.slots.length > 0 &&
        info.last.sentence !== undefined
      ) {
        const declared = declarationAt(info.lastStepId, info.id) ?? info.last;
        const dotsByNote = slotDotCounts(block.steps, info.id, lookup);
        const cards: StatementCardInput[] = artifactValues.flatMap((value) =>
          value.noteId === undefined || value.slot === undefined || value.text.trim() === ''
            ? []
            : [
                {
                  artifactId: value.artifactId,
                  noteId: value.noteId,
                  owner: value.owner,
                  ownerName: nameOfOwner(value.owner),
                  text: value.text,
                  slot: value.slot,
                  dots: dotsByNote.get(value.noteId) ?? 0,
                },
              ],
        );
        const assembled = assembleStatement(declared.sentence, declared.slots ?? [], cards);
        // A complete sentence reads as one line; an unassembled one omits the template
        // tokens and lists each slot's part instead (contract #14).
        if (assembled.complete) {
          curated.push({
            label: 'Assembled statement',
            ownerName: '',
            items: [assembled.sentence],
            headline: true,
            ...(onlyYou ? { onlyYou: true } : {}),
          });
        } else {
          curated.push({
            label: 'Statement parts',
            ownerName: '',
            items: assembled.slots.map((pick) =>
              pick.winner !== null
                ? `${pick.label}: ${pick.winner.text}`
                : `${pick.label}: not chosen yet`,
            ),
            ...(onlyYou ? { onlyYou: true } : {}),
          });
        }
        // Every part that was written stays readable behind the result, under its slot and with
        // the dots that decided it, the chosen one of each slot first.
        const valueByNote = new Map(artifactValues.map((value) => [value.noteId, value]));
        for (const pick of assembled.slots) {
          for (const card of pick.cards) {
            const value = valueByNote.get(card.noteId);
            if (value === undefined) continue;
            raw.push({
              label: pick.label,
              ownerName: nameOfOwner(card.owner),
              items: [card.text],
              badge: `${card.dots} ${card.dots === 1 ? 'dot' : 'dots'}${
                pick.winner?.noteId !== card.noteId
                  ? ''
                  : pick.tied.length > 1
                    ? ' · in the statement (tied, written first)'
                    : ' · in the statement'
              }`,
              ...fieldsOf(value),
              ...(onlyYou ? { onlyYou: true } : {}),
            });
          }
        }
        return;
      }
      let isCurated: boolean;
      if (besideSentence(info.id)) {
        // What would make a slot fit is talk about the sentence: it follows the sentence's parts.
        isCurated = false;
      } else if (
        kind === 'commitment' ||
        kind === 'position' ||
        kind === 'links' ||
        kind === 'grid'
      ) {
        isCurated = true;
      } else if (kind === 'list') {
        isCurated = info.lastIndex === finalIndex || info.last.carry === 'none';
      } else if (kind === 'notes') {
        isCurated =
          info.last.held === true ||
          info.last.carryStatus !== undefined ||
          info.last.dropStatus !== undefined ||
          info.last.carry === 'group' ||
          (info.lastIndex === finalIndex && info.firstIndex !== 0);
      } else {
        isCurated = false;
      }
      // What was said on the way to an answer stays behind it, in the raw notes.
      if (isCurated && info.last.attachTo !== undefined && talkOf(info.last.attachTo)) {
        isCurated = false;
      }
      if (isCurated) addCards(curated, artifactValues);
      else if (kind === 'notes') addCards(raw, artifactValues);
    };
    emit(publicValues, false);
    emit(privateValues, true);
  }

  const ordered = resultsFirst(curated, raw, results);
  return curated.length > 0
    ? { ...ordered, roomHasItems }
    : { artifacts: raw, notes: [], roomHasItems };
}
