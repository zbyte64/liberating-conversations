/**
 * The frame route's local room: adopt an example frame's state into a fresh `SessionHost`,
 * project it for the screen ID's persona, and route every `RoomActions` gesture back through
 * the host as that persona. Nothing here talks to a transport; a reload resets to the frame.
 */
import {
  changeNextCommand,
  projectView,
  type FlowView,
  type RefusedCommand,
} from '@libcon/agent-peer';
import {
  build as buildCommand,
  currentStep,
  fixedClock,
  type Clock,
  type Command,
  type FlagNeed,
  type SequencedEvent,
  type SessionState,
} from '@libcon/engine';
import type { BoardCard } from '#lib/surfaces/board';
import { EMPTY_TALLY, type PromptAnswer, type PromptAnswerTally } from '#lib/prompt-answers';
import type {
  RoomActions,
  RoomProposeProcessChangeOptions,
  RoomSaveNoteOptions,
} from '#lib/room-actions';
import type { RoomControls } from '#lib/room-controls';
import { initialState, type RoomState } from '#lib/room-session';
import { roleView, type RoleView } from '#lib/room-runtime';
import { memoryRoomEnvironment } from '#lib/room-screen/memory-environment';
import type { RoomEnvironment } from '#lib/room-screen/environment';

import { hostForExample, type ExamplePersona, type Frame } from '@libcon/examples';

import type { ExampleCache } from './frames.js';

export interface GallerySnapshot {
  readonly view: FlowView;
  readonly state: SessionState;
  readonly room: RoomState;
  readonly roles: RoleView;
  readonly environment: RoomEnvironment;
  readonly clock: Clock;
  readonly preferredInk: number | null;
}

export interface GalleryRuntimeOptions {
  readonly example: ExampleCache;
  readonly frame: Frame;
  readonly persona: ExamplePersona;
  /** Called after any gesture updates the local host, so the page can re-project. */
  readonly onChange?: () => void;
  /**
   * Read the page's reactive snapshot view, so actions used in Svelte derived state (the
   * prompt-answer tally, facilitator checks) track the same state the screen renders.
   */
  readonly readView?: () => FlowView | null;
  readonly readPreferredInk?: () => number | null;
}

export interface GalleryRuntime {
  readonly persona: ExamplePersona;
  readonly clock: Clock;
  readonly actions: RoomActions;
  readonly controls: RoomControls;
  readonly events: () => readonly SequencedEvent[];
  snapshot(): GallerySnapshot;
}

/** The frame's room controls: nothing leaves the preview, so every operation is a no-op. */
function galleryControls(): RoomControls {
  return {
    personalLinks: [],
    guestLinks: [],
    adoptedDraft: null,
    knockUrl: '',
    lobbyNotice: '',
    builderReady: true,
    restoreOn: false,
    restored: null,
    exportStatus: '',
    catalogue: {
      visibility: null,
      elected: false,
      listing: null,
      refreshedAt: null,
      needsToken: false,
      status: 'idle',
      error: '',
    },
    setCatalogueToken: () => {},
    groupIdentity: null,
    groupIdentityNotice: '',
    chooseGroupIdentity(): void {},
    importGroupIdentity(): void {},
    setName(): void {},
    setAgentKnock(): void {},
    chooseRole(): void {},
    startForm(): void {},
    admit(): void {},
    deny(): void {},
    sendChat(): void {},
    sendInstruction: () => Promise.resolve(null),
    startSession(): void {},
    inviteMember(): void {},
    inviteGuest(): void {},
    decideProposal(): void {},
    setKeepCopy(): void {},
    saveHistory(): void {},
    setSavingAllowed(): void {},
  };
}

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

function artifactKindOf(state: SessionState, artifactId: string): string | undefined {
  const step = currentStep(state);
  if (step === undefined) return undefined;
  return step.artifacts.find((artifact) => artifact.id === artifactId)?.kind;
}

/** Build the interactive runtime for one example frame and one persona. */
export function createGalleryRuntime(options: GalleryRuntimeOptions): GalleryRuntime {
  const { frame, persona, onChange } = options;
  const clock = fixedClock(frame.state.updatedAt);
  const host = hostForExample({
    sessionId: frame.state.sessionId,
    stateHost: frame.state.stateHost,
    roomHost: frame.state.roomHost,
    clock,
    state: frame.state,
  });

  const environment = memoryRoomEnvironment({ roomId: frame.state.sessionId });
  const events: SequencedEvent[] = [];
  let preferredInk: number | null = null;
  let refusalReason = '';
  let refusalId = 0;
  let refusalCommand: RefusedCommand | null = null;

  function run(command: Command): void {
    refusalReason = '';
    const result = host.run(persona.id, command);
    if (!result.accepted) {
      refusalReason = result.reason ?? 'invalid';
      refusalId += 1;
      refusalCommand = refusedCommandOf(command);
    } else {
      events.push(...result.events);
    }
    onChange?.();
  }

  function refuse(reason: string, command: RefusedCommand): void {
    refusalReason = reason;
    refusalId += 1;
    refusalCommand = command;
    onChange?.();
  }

  function snapshot(): GallerySnapshot {
    const state = host.state;
    const isHost = state.stateHost === persona.id;
    const room: RoomState = {
      ...initialState(),
      phase: 'admitted',
      isHost,
      name: persona.name,
      ownPeerId: persona.id,
      door: isHost,
      roster: state.roster.map((member) => ({ peerId: member.peer, name: member.name })),
    };
    const view = projectView(state, {
      peer: persona.id,
      now: clock.now(),
      hostOffset: 0,
      refusal: { reason: refusalReason, id: refusalId, command: refusalCommand },
      log: events,
    });
    const hostName = state.roster.find((member) => member.peer === state.stateHost)?.name ?? '';
    const roles = roleView({
      ownPeerId: persona.id,
      hostPeer: state.stateHost,
      hostName,
      flow: view,
      roomHostPeer: isHost ? null : state.stateHost,
      ownName: persona.name,
    });
    return { view, state, room, roles, environment, clock, preferredInk };
  }

  function postNote(
    artifactId: string,
    text: string,
    attachedTo?: string,
    broughtFrom?: Parameters<RoomActions['saveNote']>[3],
    saveOptions: RoomSaveNoteOptions = {},
  ): void {
    const ink =
      saveOptions.ink ??
      (preferredInk !== null && artifactKindOf(host.state, artifactId) === 'notes'
        ? preferredInk
        : undefined);
    run({
      type: 'postNote',
      artifactId,
      text,
      ...(attachedTo !== undefined ? { attachedTo } : {}),
      ...(broughtFrom !== undefined ? { broughtFrom } : {}),
      ...(saveOptions.slot !== undefined ? { slot: saveOptions.slot } : {}),
      ...(saveOptions.due !== undefined && saveOptions.due !== '' ? { due: saveOptions.due } : {}),
      ...(saveOptions.review !== undefined && saveOptions.review !== ''
        ? { review: saveOptions.review }
        : {}),
      ...(saveOptions.driver !== undefined && saveOptions.driver !== ''
        ? { driver: saveOptions.driver }
        : {}),
      ...(saveOptions.followUp !== undefined && saveOptions.followUp !== ''
        ? { followUp: saveOptions.followUp }
        : {}),
      ...(saveOptions.rule !== undefined ? { rule: saveOptions.rule } : {}),
      ...(saveOptions.roomRule !== undefined ? { roomRule: saveOptions.roomRule } : {}),
      ...(saveOptions.charter !== undefined ? { charter: saveOptions.charter } : {}),
      ...(saveOptions.source !== undefined ? { source: saveOptions.source } : {}),
      ...(saveOptions.relayFor !== undefined ? { relayFor: saveOptions.relayFor } : {}),
      ...(saveOptions.replyTo !== undefined ? { replyTo: saveOptions.replyTo } : {}),
      ...(ink !== undefined ? { ink } : {}),
    });
  }

  function currentView(): FlowView {
    return projectView(host.state, {
      peer: persona.id,
      now: clock.now(),
      hostOffset: 0,
      refusal: { reason: refusalReason, id: refusalId, command: refusalCommand },
      log: events,
    });
  }

  /** The reactive view when the page supplies one, else a fresh projection of the host. */
  function screenView(): FlowView {
    return options.readView?.() ?? currentView();
  }

  const actions: RoomActions = {
    get ownPeerId() {
      return persona.id;
    },
    get canFacilitate() {
      return screenView().canFacilitate === true;
    },
    get canContribute() {
      return screenView().capabilities.includes('contribute');
    },
    get assembly() {
      return screenView().assembly;
    },
    get replyMode() {
      return screenView().replyMode ?? null;
    },
    dispatch(command) {
      run(command);
    },
    saveNote(artifactId, text, attachedTo, broughtFrom, saveOptions) {
      postNote(artifactId, text, attachedTo, broughtFrom, saveOptions);
    },
    reply(card: BoardCard, text: string) {
      postNote(card.artifactId, text, undefined, undefined, { replyTo: card.noteId });
    },
    recolor(card: BoardCard, ink: number | null) {
      run(buildCommand.colorNote(card.artifactId, card.noteId, ink));
    },
    canRecolor(card: BoardCard) {
      return card.owner === persona.id || screenView().canFacilitate;
    },
    tally(target: string): PromptAnswerTally {
      const entry = screenView().promptAnswers.find((candidate) => candidate.target === target);
      return entry === undefined ? EMPTY_TALLY : { counts: entry.counts, mine: entry.mine };
    },
    answer(target: string, answer: PromptAnswer | null) {
      run(buildCommand.answerPrompt(target, answer));
    },
    flagNote(
      card: { readonly artifactId: string; readonly noteId: string },
      need: FlagNeed | null,
    ) {
      run(buildCommand.flagNote(card.artifactId, card.noteId, need));
    },
    get preferredInk() {
      return options.readPreferredInk?.() ?? preferredInk;
    },
    setPreferredInk(ink: number | null) {
      preferredInk = ink;
      onChange?.();
    },
    changeNext(structureId: string) {
      const command = changeNextCommand(host.state, structureId);
      if (command !== undefined) run(command);
    },
    proposeProcessChange(processOptions: RoomProposeProcessChangeOptions) {
      if (processOptions.kind === 'next-structure') {
        const next =
          processOptions.structureId === undefined
            ? undefined
            : changeNextCommand(host.state, processOptions.structureId);
        if (next === undefined || next.type !== 'changeNext') {
          refuse('invalid', { type: 'proposeProcessChange' });
          return;
        }
        run({
          type: 'proposeProcessChange',
          kind: 'next-structure',
          entry: next.entry,
          ...(next.structure !== undefined ? { structure: next.structure } : {}),
          ...(next.following !== undefined ? { following: next.following } : {}),
        });
        return;
      }
      run({
        type: 'proposeProcessChange',
        kind: processOptions.kind,
        ...(processOptions.minutes !== undefined ? { minutes: processOptions.minutes } : {}),
        ...(processOptions.text !== undefined ? { text: processOptions.text } : {}),
        ...(processOptions.noteId !== undefined ? { noteId: processOptions.noteId } : {}),
        ...(processOptions.member !== undefined ? { member: processOptions.member } : {}),
        ...(processOptions.repair !== undefined ? { repair: processOptions.repair } : {}),
        ...(processOptions.review !== undefined ? { review: processOptions.review } : {}),
      });
    },
  };

  return {
    persona,
    clock,
    actions,
    controls: galleryControls(),
    events: () => events,
    snapshot,
  };
}
