/**
 * The builder screen's state object: the draft, its undo history, the autosave status and the
 * operations the controls call. Pure draft edits live in the sibling modules; this class
 * wires them to the injected storage (one browser draft per room), keeps one snapshot per
 * change so a typed phrase can be taken back in one step, and derives the build result.
 */
import type { Cadence, CarryOver, SideBoard } from '@libcon/structures';

import { build, exportDraft, type BuildResult } from './build.js';
import {
  add,
  addAfter as addAfterOp,
  move,
  remove,
  renameBoard as renameBoardOp,
  setBoard as setBoardOp,
  setBoardKeep as setBoardKeepOp,
  setBoardPrompt as setBoardPromptOp,
  setCadenceAsker as setCadenceAskerOp,
  setCadenceEvery as setCadenceEveryOp,
  setCadenceStart as setCadenceStartOp,
  setCarryOver as setCarryOverOp,
  setDuration as setDurationOp,
  setInvitation as setInvitationOp,
  setStringField,
} from './draft.js';
import { importDraft, type ImportResult } from './import.js';
import { newBuilder, type BuilderDraft, type BuilderIssue } from './model.js';
import { consumeSeedMessage, loadLocally, saveLocally, type BuilderStorage } from './storage.js';
import {
  applyTemplate as applyTemplateOp,
  draftFromTemplate,
  startFresh as startFreshOp,
  templateDrafts,
} from './templates.js';
import {
  afterFromParts,
  currentIsoInstant,
  defaultDeadlineInput,
  localInputToIso,
  patchStepGate,
  setStepTempoMode as setStepTempoModeOp,
  tempoOfStep,
  type DeadlineUnit,
  type GatePatch,
} from './tempo.js';

/** The history depth: how many changes "Undo last change" can walk back. */
const HISTORY_LIMIT = 50;

/** What the builder screen injects: storage, the room's key and an optional starting draft. */
export interface BuilderDraftStateOptions {
  readonly storage: BuilderStorage;
  /** The room whose draft is kept; each room has its own browser draft. */
  readonly roomId: string;
  /** Start on a draft (a page may open the builder on one); defaults to the saved draft. */
  readonly initial?: BuilderDraft;
}

/** A draft handed in from outside (an accepted proposal) and the line to show for it. */
export interface AdoptedDraftInput {
  readonly draft: BuilderDraft;
  readonly message: string;
}

export class BuilderDraftState {
  draft = $state<BuilderDraft>(newBuilder());
  /** Drafts before each change, newest last, so the last change can be taken back. */
  history = $state<readonly BuilderDraft[]>([]);
  status = $state('');
  readonly result = $derived<BuildResult>(build(this.draft));
  readonly issues = $derived<readonly BuilderIssue[]>(this.result.ok ? [] : this.result.issues);
  /** The starter templates, built once for the picker. */
  readonly templates = templateDrafts();
  readonly #storage: BuilderStorage;
  readonly #roomId: string;
  readonly #initial: BuilderDraft | undefined;
  /** The field a run of typing went into: one typed phrase is one change to undo. */
  #typingKey: string | undefined;
  /** The last outside draft loaded, so one acceptance is applied once (and can be undone). */
  #adopted: AdoptedDraftInput | null = null;

  constructor(options: BuilderDraftStateOptions) {
    this.#storage = options.storage;
    this.#roomId = options.roomId;
    this.#initial = options.initial;
  }

  /**
   * Pick the starting draft in the browser, once: the page's draft, else the one this browser
   * saved, else a new one. Doing it on mount (rather than capturing the props in the state
   * initialiser) keeps the draft from being replaced under the planner's fingers.
   */
  load(): void {
    if (this.#initial) {
      this.draft = this.#initial;
      return;
    }
    const saved = loadLocally(this.#storage, this.#roomId);
    const seeded = consumeSeedMessage(this.#storage, this.#roomId);
    if (saved) {
      this.draft = saved;
      this.status = seeded ?? 'Loaded the string you built last in this browser.';
    }
  }

  /**
   * Apply a change and autosave it. `typing` names the field being typed into: keystrokes in
   * the same field are one change; anything else starts a new one.
   */
  update(next: BuilderDraft, typing?: string): void {
    if (typing === undefined || typing !== this.#typingKey) this.#pushHistory();
    this.#typingKey = typing;
    this.draft = next;
    this.#persist();
  }

  undo(): void {
    const previous = this.history.at(-1);
    if (!previous) return;
    this.history = this.history.slice(0, -1);
    this.#typingKey = undefined;
    this.draft = previous;
    this.#persist('Undid the last change.');
  }

  /** Apply an outside draft once (and make it undoable). */
  adopt(next: AdoptedDraftInput | null): void {
    if (next === null || next === this.#adopted) return;
    this.#adopted = next;
    this.#pushHistory();
    this.#typingKey = undefined;
    this.draft = next.draft;
    this.#persist(next.message);
  }

  issueFor(index: number): string | undefined {
    return this.issues.find((issue) => issue.index === index)?.message;
  }

  pick(id: string): void {
    this.update(add(this.draft, id));
  }

  addAfter(index: number, structureId: string): void {
    this.update(addAfterOp(this.draft, index, structureId));
  }

  removeEntry(index: number): void {
    this.update(remove(this.draft, index));
  }

  moveEntry(index: number, to: number): void {
    this.update(move(this.draft, index, to));
  }

  applyTemplate(templateId: string): void {
    this.update(applyTemplateOp(this.draft, draftFromTemplate(templateId) ?? this.draft));
  }

  startFresh(): void {
    this.update(startFreshOp(this.draft));
  }

  setTitle(value: string): void {
    this.update(setStringField(this.draft, 'title', value), 'title');
  }

  setStringInvitation(value: string): void {
    this.update(setStringField(this.draft, 'invitation', value), 'invitation');
  }

  setEntryInvitation(index: number, value: string): void {
    this.update(setInvitationOp(this.draft, index, value), `invitation:${index}`);
  }

  setDuration(index: number, percent: number): void {
    this.update(setDurationOp(this.draft, index, percent), `duration:${index}`);
  }

  setCarryOver(index: number, carry: CarryOver, present: boolean): void {
    this.update(setCarryOverOp(this.draft, index, carry, present));
  }

  setBoard(board: SideBoard, present: boolean): void {
    this.update(setBoardOp(this.draft, board, present));
  }

  renameBoard(boardId: string, label: string): void {
    this.update(renameBoardOp(this.draft, boardId, label), `board-label:${boardId}`);
  }

  setBoardPrompt(boardId: string, prompt: string): void {
    this.update(setBoardPromptOp(this.draft, boardId, prompt), `board-prompt:${boardId}`);
  }

  setBoardKeep(boardId: string, keep: boolean): void {
    this.update(setBoardKeepOp(this.draft, boardId, keep), `board-keep:${boardId}`);
  }

  setCadenceEvery(every: Cadence['every'] | null): void {
    this.update(setCadenceEveryOp(this.draft, every), 'cadence:every');
  }

  setCadenceStart(start: Cadence['start']): void {
    this.update(setCadenceStartOp(this.draft, start), 'cadence:start');
  }

  setCadenceAsker(rotate: boolean): void {
    this.update(setCadenceAskerOp(this.draft, rotate), 'cadence:asker');
  }

  setStepTempoMode(index: number, stepId: string, mode: 'sync' | 'async' | 'cohort'): void {
    this.update(setStepTempoModeOp(this.draft, index, stepId, mode));
  }

  setStepGate(index: number, stepId: string, patch: GatePatch, typing: string): void {
    this.update(patchStepGate(this.draft, index, stepId, patch), typing);
  }

  /** Change one async step's deadline kind, keeping other gate fields. */
  setDeadlineMode(index: number, stepId: string, mode: 'none' | 'after' | 'datetime'): void {
    const entry = this.draft.entries[index];
    if (!entry) return;
    const tempo = tempoOfStep(entry, entry.structureId, stepId, this.draft);
    const gate = tempo.kind === 'sync' ? undefined : tempo.gate;
    const patch =
      mode === 'none'
        ? { deadline: null, afterMs: null }
        : mode === 'after'
          ? { deadline: null, afterMs: gate?.afterMs ?? 86_400_000 }
          : {
              afterMs: null,
              deadline:
                gate?.deadline ?? localInputToIso(defaultDeadlineInput()) ?? currentIsoInstant(),
            };
    this.setStepGate(index, stepId, patch, `tempo:${index}:${stepId}:deadline-mode`);
  }

  /** Change one async step's quorum kind, keeping other gate fields. */
  setQuorumMode(index: number, stepId: string, mode: 'none' | 'all' | 'number' | 'allbut'): void {
    const entry = this.draft.entries[index];
    if (!entry) return;
    const tempo = tempoOfStep(entry, entry.structureId, stepId, this.draft);
    const quorum = tempo.kind === 'sync' ? undefined : tempo.gate.quorum;
    const next =
      mode === 'none'
        ? null
        : mode === 'all'
          ? 'all'
          : mode === 'number'
            ? typeof quorum === 'number'
              ? quorum
              : 2
            : typeof quorum === 'object' && quorum !== null
              ? quorum
              : { allBut: 1 };
    this.setStepGate(index, stepId, { quorum: next }, `tempo:${index}:${stepId}:quorum-mode`);
  }

  /** Change the after-delay unit while keeping the same amount of time. */
  setAfterUnit(index: number, stepId: string, unit: DeadlineUnit, afterMs: number): void {
    const hours = afterMs / 3_600_000;
    const amount = unit === 'days' ? hours / 24 : hours;
    this.setStepGate(
      index,
      stepId,
      { afterMs: afterFromParts(amount, unit) },
      `tempo:${index}:${stepId}:after-unit`,
    );
  }

  /** The exported document text, or the reason there is none. */
  exported(): string | undefined {
    try {
      return exportDraft(this.draft);
    } catch (error) {
      return error instanceof Error ? error.message : undefined;
    }
  }

  /** Import a builder document and make it the draft; on failure, why it was refused. */
  importText(text: string): ImportResult {
    const read = importDraft(text);
    if (!read.ok) return read;
    this.update(read.draft);
    this.status = 'Imported.';
    return read;
  }

  #pushHistory(): void {
    this.history = [...this.history.slice(-(HISTORY_LIMIT - 1)), $state.snapshot(this.draft)];
  }

  #persist(status = 'Saved in this browser.'): void {
    const error = saveLocally(this.draft, this.#storage, this.#roomId);
    this.status = error ?? status;
  }
}
