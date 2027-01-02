import { announcementOf, type FlowView } from '@libcon/agent-peer';
import { formatRemaining, type StepPlan, type StructurePlan } from '@libcon/engine';
import { isCustomStructureId } from '@libcon/structures';

import { inlineAnswerIds } from '#lib/artifact-panels/helpers';
import type { IconRole } from '#lib/icon-roles';
import { liveRemaining } from '#lib/live-timer';
import { waitingLine } from '#lib/room/cohort-state';
import { canContribute } from '#lib/room/watching';
import { dueForReviewExtraCount, openBoardCount } from '#lib/surfaces/boards';
import { pinnedRoleOf } from '#lib/surfaces/pinned';
import { isSurfaceComponent } from '#lib/surfaces/registry';
import type { KnockEntry, RoomState } from '#lib/room-session';
import type { ArtifactView } from '@libcon/agent-peer';

/** Which overlay sheet is open; one at a time (Chat and Controls never share the screen). */
export type StageSheet =
  'instructions' | 'chat' | 'history' | 'lobby' | 'console' | 'agent' | 'boards' | 'view' | 'you';

/** The plain local UI state the stage's chrome depends on (never session or browser objects). */
export interface StageLocalUi {
  /** The local time when `view` was measured, for the countdowns. */
  readonly measuredAt: number;
  readonly sheet: StageSheet | null;
  /** Chat lines already seen; lines after this are the rail's amber count. */
  readonly seenMessages: number;
  /** Agent replies already seen; replies after this are the rail's amber count. */
  readonly seenAgentReplies: number;
  /** All agent replies in the open threads. */
  readonly agentReplyCount: number;
  /** True while at least one admitted agent is in the room. */
  readonly hasAgents: boolean;
  /** The undo entry's label; undefined when the stack is empty. */
  readonly undoTop?: string | undefined;
  /** Knocks mirrored into the engine lobby while this browser does not run the door. */
  readonly mirroredKnocks?: readonly KnockEntry[] | undefined;
}

export interface StageModelInput {
  readonly view: FlowView | null;
  readonly room: RoomState;
  readonly now: number;
  readonly wide: boolean;
  readonly ui: StageLocalUi;
}

export interface StageFlags {
  readonly admitted: boolean;
  readonly started: boolean;
  readonly running: boolean;
  readonly showingSummary: boolean;
  readonly sessionStage: boolean;
  readonly preStart: boolean;
  readonly showAnchor: boolean;
  readonly showConsole: boolean;
  readonly showComposer: boolean;
  readonly cohortWaiting: boolean;
  readonly canAdmit: boolean;
  readonly hasBoards: boolean;
  readonly exportAvailable: boolean;
  readonly exportInBoard: boolean;
}

export interface StageTimer {
  readonly liveMs: number;
  readonly liveTimeLeft: string;
  readonly liveTimeBoxMs: number | null;
  readonly liveTimeBoxOverrun: boolean;
  readonly liveSpeakerMs: number | null;
  readonly timeUp: boolean;
}

export interface StageNextUp {
  readonly kind: 'step' | 'structure';
  readonly title: string;
  readonly structureId: string;
  readonly planStep: StepPlan | undefined;
  /** The step is passed over when nothing is left open for it, and that is not settled yet. */
  readonly ifNeeded?: true;
}

export interface StageGuideStep {
  readonly kind: 'step';
  readonly title: string;
  /** See `StageNextUp.ifNeeded`. */
  readonly ifNeeded?: true;
  readonly say?: string;
  readonly note?: string;
}

export interface StageGuideStructure {
  readonly kind: 'structure';
  readonly id: string;
  readonly title: string;
  readonly promise?: string;
}

export interface StageFacilitatorGuide {
  readonly say?: string;
  readonly note?: string;
  readonly comingUp?: StageGuideStep | StageGuideStructure;
}

export type StageRailAction =
  | { readonly kind: 'sheet'; readonly sheet: StageSheet; readonly toggle?: boolean }
  | { readonly kind: 'undo' };

/** One rail item's data: the screen adds its glyph and click handler. */
export interface StageRailItemData {
  readonly id: string;
  readonly label: string;
  readonly compactLabel?: string;
  readonly role: IconRole;
  readonly action: StageRailAction;
  readonly active?: boolean;
  readonly disabled?: boolean;
  readonly hint?: string;
  readonly badge?: number;
  readonly controls?: string;
  readonly testid: string;
  readonly narrowHidden?: boolean;
}

export interface StageGuestArtifact {
  readonly id: string;
  readonly label: string;
}

export interface StageGuestReadBack {
  readonly stepId: string;
  readonly artifactId: string;
  readonly label: string;
  readonly anonymous?: true;
}

/** Everything the room screen's chrome derives from its view, room and local UI state. */
export interface StageModel {
  readonly flags: StageFlags;
  readonly timer: StageTimer;
  readonly doorKnocks: readonly KnockEntry[];
  readonly mirrorKnocks: readonly KnockEntry[];
  readonly unreadMessages: number;
  readonly unreadAgentReplies: number;
  readonly boardOpenCount: number;
  readonly announcementText: string;
  /** Which decision that is, so the same words said twice are announced twice; null for none. */
  readonly announcementSeq: number | null;
  readonly askerLine: string;
  readonly structure: StructurePlan | undefined;
  readonly currentPlanStep: StepPlan | undefined;
  readonly stepVisibility: 'all' | 'group' | 'agents-excluded';
  /** Artifacts each person writes on their own sticky (`inlineAnswerIds`): never docked. */
  readonly inlineAnswers: ReadonlySet<string>;
  readonly pinnedRole: ArtifactView | undefined;
  readonly nextUp: StageNextUp | undefined;
  readonly facilitatorGuide: StageFacilitatorGuide | undefined;
  readonly facilitatorSay: string | undefined;
  readonly facilitatorNote: string | undefined;
  readonly structureTitles: readonly string[];
  readonly structureIds: readonly string[];
  readonly railItems: readonly StageRailItemData[];
  readonly guestArtifacts: readonly StageGuestArtifact[];
  readonly guestAnswerStepId: string;
  readonly guestReadBackOptions: readonly StageGuestReadBack[];
  readonly promptKey: string;
}

/** The first sentence of a structure's summary, the fallback promise when none is declared. */
function firstSentence(text: string): string {
  const trimmed = text.trim();
  const stop = trimmed.search(/[.!?](?:\s|$)/);
  return stop === -1 ? trimmed : trimmed.slice(0, stop + 1);
}

/** Whether the step to come runs only if this one leaves something open for it. */
function mayBePassed(next: StepPlan | undefined, view: FlowView): boolean {
  return next?.skipWhenSettled !== undefined && view.nextDetour === undefined;
}

/**
 * Derive every piece of stage chrome — flags, countdowns, progress titles, facilitator guide,
 * next-up line and rail items — as one pure function. No session object, no clock side effect,
 * no browser: the live room and the gallery give it the same data.
 */
export function stageModel(input: StageModelInput): StageModel {
  const { view, room, now, wide, ui } = input;
  const plan = view?.stringPlan;
  const admitted = room.phase === 'admitted';
  const started = view?.started === true;
  const running = admitted && started;
  const frameOpen = admitted && view?.frame?.status === 'open';
  const showingSummary = admitted && view !== null && view.summary !== null;
  const sessionStage = running || showingSummary;
  const preStart =
    admitted && view !== null && !view.started && view.summary === null && !view.stopped;
  const canAdmit = view ? view.capabilities.includes('host:admit') : room.door === true;

  const structure = view
    ? plan?.structures.find((candidate) => candidate.id === view.structureId)
    : undefined;
  const currentPlanStep = structure?.steps.find((step) => step.id === view?.stepId);
  const stepVisibility = currentPlanStep?.visibility ?? 'group';
  const pinnedRole = view ? pinnedRoleOf(view) : undefined;
  const cohortWait = waitingLine(view?.cohort ?? null);
  const cohortWaiting = cohortWait !== '';

  const surfaceName = view?.surface?.component;
  const hasSurface = surfaceName !== undefined && isSurfaceComponent(surfaceName);
  /** One-answer notes written on the person's own sticky take no docked composer. */
  const inlineAnswers =
    view !== null && canContribute(view)
      ? inlineAnswerIds(view.artifacts, view.routing, view.choices)
      : null;
  const showComposer =
    view !== null &&
    canContribute(view) &&
    !hasSurface &&
    !cohortWaiting &&
    view.artifacts.some(
      (artifact) =>
        artifact.artifactId !== pinnedRole?.artifactId &&
        inlineAnswers?.has(artifact.artifactId) !== true &&
        (artifact.kind === 'notes' || artifact.kind === 'commitment' || artifact.kind === 'list'),
    );

  const boardOpenCount = view
    ? openBoardCount(view.boards) +
      dueForReviewExtraCount(view.boards, view.dueForReview) +
      view.openCommitments.filter((commitment) => commitment.status === undefined).length
    : 0;
  const hasBoards =
    (view?.boards.length ?? 0) > 0 ||
    (view?.openCommitments.length ?? 0) > 0 ||
    (view?.dueForReview.length ?? 0) > 0;

  const liveMs =
    view === null ? 0 : liveRemaining(view.remainingMs, view.timerRunning, ui.measuredAt, now);
  const liveTimeLeft = formatRemaining(liveMs);
  const liveTimeBoxMs =
    view?.timeBox === null || view?.timeBox === undefined
      ? null
      : liveRemaining(view.timeBox.remainingMs, true, ui.measuredAt, now);
  const liveTimeBoxOverrun = liveTimeBoxMs !== null && liveTimeBoxMs <= 0;
  const liveSpeakerMs =
    view?.turn?.remainingMs === null || view?.turn?.remainingMs === undefined
      ? null
      : liveRemaining(view.turn.remainingMs, true, ui.measuredAt, now);
  const timeUp = view !== null && (view.timerRunning || view.timerPaused) && liveMs === 0;

  const mirrorKnocks = ui.mirroredKnocks ?? [];
  const doorKnocks: readonly KnockEntry[] = room.door ? room.knocks : mirrorKnocks;

  const unreadMessages = Math.max(0, room.messages.length - ui.seenMessages);
  const unreadAgentReplies = Math.max(0, ui.agentReplyCount - ui.seenAgentReplies);

  const askerLine = (() => {
    const peer = view?.cadence?.asker ?? null;
    if (peer === null) return '';
    const name = view?.roster.find((member) => member.peer === peer)?.name;
    return name === undefined ? '' : `${name} asks this time`;
  })();

  const structureTitles = plan
    ? plan.steps.map((entry) => {
        const title =
          plan.structures.find((candidate) => candidate.id === entry.structureId)?.title ??
          entry.structureId;
        return isCustomStructureId(entry.structureId) ? `${title} · Custom` : title;
      })
    : view
      ? [view.structureTitle]
      : [];
  const structureIds = plan
    ? plan.steps.map((entry) => entry.structureId)
    : view
      ? [view.structureId]
      : [];

  const facilitatorSay = currentPlanStep?.say;
  // The string entry's own note for the facilitator sits beside the step's note.
  const facilitatorNote =
    [view?.entryPrompt, currentPlanStep?.facilitatorNote]
      .filter((note): note is string => note !== undefined && note !== '')
      .join(' ') || undefined;

  const nextUp = ((): StageNextUp | undefined => {
    if (!view) return undefined;
    const active = view;
    const steps = active.structureSteps;
    const at = steps.findIndex((step) => step.id === active.stepId);
    const skippedTo = active.nextDetour ?? active.nextSkips.at(-1)?.landedOn;
    const nextId = skippedTo ?? (at >= 0 ? steps[at + 1]?.id : undefined);
    if (nextId !== undefined) {
      const nextPlan = structure?.steps.find((step) => step.id === nextId);
      const title = nextPlan?.title ?? steps.find((step) => step.id === nextId)?.title ?? nextId;
      return {
        kind: 'step',
        title,
        structureId: active.structureId,
        planStep: nextPlan,
        ...(mayBePassed(nextPlan, active) ? { ifNeeded: true as const } : {}),
      };
    }
    if (at >= 0 ? at + 1 >= steps.length : active.stepIndex + 1 >= active.stepCount) {
      const nextEntry = plan?.steps[active.structureIndex + 1];
      const nextStructure = nextEntry
        ? plan?.structures.find((candidate) => candidate.id === nextEntry.structureId)
        : undefined;
      if (nextStructure) {
        return {
          kind: 'structure',
          title: nextStructure.title,
          structureId: nextStructure.id,
          planStep: nextStructure.steps[0],
        };
      }
    }
    return undefined;
  })();

  const facilitatorGuide = ((): StageFacilitatorGuide | undefined => {
    if (!view || !view.canFacilitate) return undefined;
    const active = view;
    const guide: {
      say?: string;
      note?: string;
      comingUp?: StageGuideStep | StageGuideStructure;
    } = {};
    if (facilitatorSay) guide.say = facilitatorSay;
    if (facilitatorNote) guide.note = facilitatorNote;

    const steps = active.structureSteps;
    const at = steps.findIndex((step) => step.id === active.stepId);
    const skippedTo = active.nextDetour ?? active.nextSkips.at(-1)?.landedOn;
    const nextId = skippedTo ?? (at >= 0 ? steps[at + 1]?.id : undefined);
    if (nextId !== undefined) {
      const nextPlan = structure?.steps.find((step) => step.id === nextId);
      const title = nextPlan?.title ?? steps.find((step) => step.id === nextId)?.title ?? nextId;
      guide.comingUp = {
        kind: 'step',
        title,
        ...(mayBePassed(nextPlan, active) ? { ifNeeded: true as const } : {}),
        ...(nextPlan?.say ? { say: nextPlan.say } : {}),
        ...(nextPlan?.facilitatorNote ? { note: nextPlan.facilitatorNote } : {}),
      };
    } else if (at >= 0 ? at + 1 >= steps.length : active.stepIndex + 1 >= active.stepCount) {
      const nextEntry = plan?.steps[active.structureIndex + 1];
      const nextStructure = nextEntry
        ? plan?.structures.find((candidate) => candidate.id === nextEntry.structureId)
        : undefined;
      if (nextStructure) {
        guide.comingUp = {
          kind: 'structure',
          id: nextStructure.id,
          title: nextStructure.title,
          promise: nextStructure.promise ?? firstSentence(nextStructure.summary),
        };
      }
    }
    if (!guide.say && !guide.note && !guide.comingUp) return undefined;
    return guide;
  })();

  const guestArtifacts: StageGuestArtifact[] = currentPlanStep
    ? currentPlanStep.artifacts
        .filter(
          (artifact) =>
            artifact.scope === 'participant' &&
            (artifact.kind === 'score' || artifact.kind === 'choice' || artifact.kind === 'notes'),
        )
        .map((artifact) => ({ id: artifact.id, label: artifact.label ?? artifact.id }))
    : [];
  const guestAnswerStepId = view?.stepId ?? '';
  const guestReadBackOptions: StageGuestReadBack[] = currentPlanStep
    ? currentPlanStep.artifacts.map((artifact) => ({
        stepId: guestAnswerStepId,
        artifactId: artifact.id,
        label: artifact.label ?? artifact.id,
        ...(artifact.kind === 'score' && artifact.anonymous === true
          ? { anonymous: true as const }
          : {}),
      }))
    : [];

  const announcement = view ? announcementOf(view.activity) : null;
  // While the frame is open the page lists who has answered and who is waited for, an arrival
  // included: a notice of it would only cover that list on a phone. Its number still counts as
  // seen, so it does not turn up late on the first step.
  const quiet = announcement?.kind === 'admit' && view?.frame?.status === 'open';

  const railItems = ((): StageRailItemData[] => {
    const items: StageRailItemData[] = [
      {
        id: 'instructions',
        label: 'Instructions',
        compactLabel: 'Guide',
        role: 'thing',
        action: { kind: 'sheet', sheet: 'instructions' },
        active: ui.sheet === 'instructions',
        controls: 'sheet-instructions',
        testid: 'rail-instructions',
      },
      {
        id: 'chat',
        label: 'Chat',
        role: 'social',
        action: { kind: 'sheet', sheet: 'chat' },
        active: ui.sheet === 'chat',
        disabled: !admitted,
        ...(!admitted
          ? { hint: 'Chat opens once you are in the room' }
          : unreadMessages > 0 && ui.sheet !== 'chat'
            ? {
                hint: `${unreadMessages} ${unreadMessages === 1 ? 'message' : 'messages'} you have not read`,
              }
            : {}),
        controls: 'sheet-chat',
        badge: ui.sheet === 'chat' ? 0 : unreadMessages,
        testid: 'rail-chat',
      },
    ];
    if (view?.canFacilitate || ui.hasAgents) {
      items.push({
        id: 'agent',
        label: 'Agent',
        role: 'people',
        action: { kind: 'sheet', sheet: 'agent' },
        active: ui.sheet === 'agent',
        narrowHidden: sessionStage,
        controls: 'sheet-agent',
        badge: ui.sheet === 'agent' ? 0 : unreadAgentReplies,
        testid: 'rail-agent',
      });
    }
    if (hasBoards) {
      items.push({
        id: 'boards',
        label: 'Boards',
        role: 'thing',
        action: { kind: 'sheet', sheet: 'boards' },
        active: ui.sheet === 'boards',
        controls: 'sheet-boards',
        badge: ui.sheet === 'boards' ? 0 : boardOpenCount,
        hint: boardOpenCount > 0 ? `${boardOpenCount} open` : 'Side boards',
        testid: 'rail-boards',
      });
    }
    items.push({
      id: 'undo',
      label: 'Undo',
      role: 'action',
      action: { kind: 'undo' },
      disabled: ui.undoTop === undefined,
      hint: ui.undoTop ?? 'Nothing to undo',
      testid: 'rail-undo',
    });
    items.push({
      id: 'history',
      label: 'History',
      role: 'thing',
      action: { kind: 'sheet', sheet: 'history' },
      active: ui.sheet === 'history',
      controls: 'sheet-history',
      testid: 'rail-history',
    });
    items.push({
      id: 'view',
      label: 'View',
      role: 'describe',
      action: { kind: 'sheet', sheet: 'view', toggle: true },
      active: ui.sheet === 'view',
      controls: 'sheet-view',
      testid: 'rail-view',
    });
    if (canAdmit && sessionStage) {
      items.push({
        id: 'lobby',
        label: 'Lobby',
        role: 'people',
        action: { kind: 'sheet', sheet: 'lobby' },
        badge: doorKnocks.length,
        active: ui.sheet === 'lobby',
        narrowHidden: sessionStage,
        controls: 'sheet-lobby',
        testid: 'rail-lobby',
      });
    }
    return items;
  })();

  return {
    flags: {
      admitted,
      started,
      running,
      showingSummary,
      sessionStage,
      preStart,
      showAnchor: preStart && wide,
      showConsole: running && view?.canFacilitate === true && !frameOpen,
      showComposer,
      cohortWaiting,
      canAdmit,
      hasBoards,
      exportAvailable:
        view !== null && view.structureCount > 0 && (view.stopped || view.canFacilitate),
      exportInBoard: view !== null && (!!view.summary || view.stopped),
    },
    timer: {
      liveMs,
      liveTimeLeft,
      liveTimeBoxMs,
      liveTimeBoxOverrun,
      liveSpeakerMs,
      timeUp,
    },
    doorKnocks,
    mirrorKnocks,
    unreadMessages,
    unreadAgentReplies,
    boardOpenCount,
    announcementText: quiet ? '' : (announcement?.text ?? ''),
    announcementSeq: announcement?.seq ?? null,
    askerLine,
    structure,
    currentPlanStep,
    stepVisibility,
    inlineAnswers: inlineAnswers ?? new Set(),
    pinnedRole,
    nextUp,
    facilitatorGuide,
    facilitatorSay,
    facilitatorNote,
    structureTitles,
    structureIds,
    railItems,
    guestArtifacts,
    guestAnswerStepId,
    guestReadBackOptions,
    promptKey: view
      ? `${view.structureIndex}:${view.stepId}:${view.round}:${view.cohort?.myNode ?? ''}`
      : '',
  };
}
