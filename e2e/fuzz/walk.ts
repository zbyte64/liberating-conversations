/**
 * The LS-string fuzzer's driver: build a random string in the real builder (or import a saved
 * one), seat a random room, and walk the string to its closing summary while every person in it
 * does random things to the board between steps.
 *
 * Everything a run decides is recorded as an {@link Action} in a {@link FuzzCase}, written to
 * `<out>/<seed>/case.json` whether the run passes or fails. A case replays exactly: the string
 * comes in through the builder's import, the room is seated with the same people on the same
 * devices, and the recorded gestures run in order, so a failure found at random becomes a test
 * by copying its `case.json` into `e2e/fuzz/cases/`.
 *
 * The pure data invariants (advancing, order, note persistence, privacy, anonymous scores,
 * placeholder-free view text, one note id per card list) are checked in-process for arbitrary
 * strings and rosters by `packages/examples/src/invariants.ts` and its Vitest property tests.
 * The browser run keeps the screen invariants at every settled state:
 *
 * - the builder's gestures produce a string that is ready to run;
 * - on a summary screen the facilitator can pick a different next structure from every shipped
 *   structure; the summary prompt then names the new structure on every page and the room runs
 *   it next;
 * - everybody sees the same place in the string as the facilitator, a guest who reloads comes
 *   back to it, and a guest admitted mid-session lands on it;
 * - a post-it a person posted stays visible on their page on every later step and round of the
 *   structure and appears in its summary; every viewer who sees it keeps the same shape, size,
 *   ink and author, and its summary card names its author (marker notes, timeline cards); a
 *   facilitator's framing card and a note a surface renders as text/chips rather than a card
 *   face are checked at post time and count for coverage, but are not size-tracked;
 * - a marker note is posted through a `data-note-composer="<artifactId>"` field on the board or
 *   composer (Enter, else its commit button); a slot or seat a composer needs first is picked
 *   and recorded as a select or click, while `data-note-edit` fields edit one existing card and
 *   are never markers;
 * - a structure sweep counts a step as needing a marker only when a present person could write
 *   a participant-scoped notes artifact there (a `writer: 'facilitator'` artifact is the
 *   facilitator's, a `writer: 'role'` artifact needs the role holder or a taken seat); an
 *   artifact the person can write with no composer is a coverage failure;
 * - a structure sweep collects those note failures and walks on to the summary, throwing them
 *   together at the end and writing sweep/<structureId>.json for the sweep report; a sweep
 *   posts the structure example's own note text as the body of each marker (with the unique
 *   `KEEP …` marker suffix the walker tracks it by);
 * - every settled state's pages pass the visual invariants in `probes/` (occluded text,
 *   clipped or overflowing notes and containers, low contrast and placeholders, undersized or
 *   boundary-less targets, step widgets inside a note face, raw/placeholder content, repeated
 *   note ids, empty boards, stale composer drafts, contradictory privacy cues, and board
 *   iframes without Archivo); a sweep collects them beside the note failures and a random run
 *   throws the first one;
 * - no page throws an uncaught error or logs a console error (except the documented harness
 *   noise in `room.ts`'s `BENIGN_CONSOLE`), and no page shows the room's error, removal or
 *   degraded-host panels.
 */
import { mkdirSync } from 'node:fs';
import path from 'node:path';

import { expect, type Browser, type Page, type TestInfo } from '@playwright/test';

import { agreeFrame, closeSheet, openHostRoom, openSheet } from '../helpers';
import { STRUCTURES } from '../../packages/structures/src/index.js';
import { Rng, randomText } from '../../packages/examples/src/fuzz.js';
import type { StructureExample } from '../../packages/examples/src/types.js';
import { advance, changeNext, closeOpenSheets, gesture, knock, randomGesture } from './actions';
import {
  authoredFromBuilderLog,
  CollectedInvariantError,
  firstLine,
  InvariantError,
  ROOM_MS,
  seedOf,
  settingsFromEnv,
} from './case';
import { checkInvariants, checkVisualIfDirty, sync, uncaught } from './checks';
import {
  checkCoverage,
  coverageFor,
  liveMarkers,
  markerAtDelete,
  postMarker,
  postMarkers,
  retireMarker,
  stepWritableBySomeone,
} from './markers';
import { contextOptions, randomRoom } from './personas';
import { fail, persistTimelines, report, shoot, writeSweep } from './report';
import { enumerate, listen, readView, signature, type View } from './room';
import { buildString, importString, readString } from './string';
import type {
  Action,
  Entry,
  FuzzMode,
  FuzzSettings,
  Marker,
  MarkerObservation,
  MarkerTimeline,
  Plan,
  Seat,
  ShotRow,
  StructureCoverage,
  SweepFailure,
} from './types';

export async function runFuzz(
  browser: Browser,
  testInfo: TestInfo,
  mode: FuzzMode,
  settings: FuzzSettings = settingsFromEnv(),
): Promise<void> {
  // The per-structure sweep walks without random gestures, reloads, joins or change-next.
  const effective =
    mode.kind === 'structure'
      ? { ...settings, maxGestures: 0, reloadChance: 0, joinChance: 0, changeNextChance: 0 }
      : settings;
  const run = new Run(browser, testInfo, mode, effective);
  try {
    await run.play();
  } catch (error) {
    await fail(run, error);
    throw error;
  } finally {
    await run.close();
  }
}

export class Run {
  readonly browser: Browser;
  readonly testInfo: TestInfo;
  readonly settings: FuzzSettings;
  readonly rng: Rng;
  readonly seed: number;
  readonly replay: readonly Action[] | undefined;
  cursor = 0;
  readonly out: string;
  readonly seats: Seat[];
  readonly actions: Action[] = [];
  builder: string[] = [];
  stringFile = '';
  entries: readonly Entry[] = [];
  plans = new Map<string, Plan>();
  invite = '';
  /** The host's last settled view, and the structure it was in (summaries do not say). */
  previous: View | undefined;
  structure = 0;
  shotSeq = 0;
  readonly shots: ShotRow[] = [];
  readonly shot = new Set<string>();
  readonly notes: string[] = [];
  gestures = 0;
  missed = 0;
  states = 0;
  /** Each present person's current socket id, so a rejoin's new id is still the same person. */
  readonly peerToWho = new Map<string, number>();
  /** Each person's roster ink, from their name chip, by persona index (stable across reloads). */
  readonly inks = new Map<number, string>();
  /**
   * Each note card's ink, by note id, with the card's author. A card carries its author's
   * roster ink unless a chosen ink was put on it (InkMenu); that ink belongs to the card and
   * must stay with it, so the walker re-baselines it when its own palette gesture picks one.
   */
  readonly noteInks = new Map<string, { readonly who: number; readonly color: string }>();
  /** Fuzzer-authored strings (builder title/invitation), stripped before content-sanity scans. */
  readonly authored: string[] = [];
  /** Visual issues already recorded in this sweep run, keyed for repetition counts. */
  readonly visualSeen = new Map<string, number>();
  /** Contrast checks skipped because the text sits over a gradient/image. */
  contrastSkipped = 0;
  /** Failure screenshots already taken in a sweep run, once per check per persona. */
  readonly failureShots = new Set<string>();
  /** True when the current state's gestures/markers changed the DOM since the last check. */
  visualDirty = false;
  /** The structure a deterministic sweep builds, when the run is one. */
  readonly structureId: string | undefined;
  /** The structure's example, whose note text the sweep posts as realistic marker bodies. */
  readonly example: StructureExample | undefined;
  /** Marker notes posted in the running structure, and their last measured card size. */
  readonly markers: Marker[] = [];
  readonly observations = new Map<string, MarkerObservation>();
  /** Each persona's page load count: a reload exempts the next size comparison. */
  readonly loads = new Map<number, number>();
  /** A sweep's collected note failures, and the marker timelines for its card evidence. */
  readonly failures: SweepFailure[] = [];
  readonly timelines = new Map<string, MarkerTimeline>();
  readonly lastInk = new Map<string, string>();
  readonly timelineFailMarkers = new Set<string>();
  currentAt = 'start';
  timelinesPersisted = false;
  /** Sweep coverage: markers posted and the states/steps each structure reached. */
  readonly coverage = new Map<number, StructureCoverage>();
  /** Which persona took a seat, keyed by `structureIndex:seatKey` (roles and their sameAs steps). */
  readonly seatTakers = new Map<string, number>();

  constructor(browser: Browser, testInfo: TestInfo, mode: FuzzMode, settings: FuzzSettings) {
    this.browser = browser;
    this.testInfo = testInfo;
    this.settings = settings;
    this.structureId = mode.kind === 'structure' ? mode.structureId : undefined;
    this.example = mode.kind === 'structure' ? mode.example : undefined;
    if (mode.kind === 'random') {
      this.seed = mode.seed;
      this.rng = new Rng(mode.seed);
      this.out = path.join(settings.out, String(mode.seed));
      this.seats = randomRoom(this.rng, this.settings.maxGuests).map((persona) => ({
        persona,
        logs: [],
        checked: 0,
      }));
    } else if (mode.kind === 'replay') {
      if (mode.fuzzCase.version !== 1) throw new Error(`unknown case version in ${mode.label}`);
      this.seed = mode.fuzzCase.seed;
      this.rng = new Rng(mode.fuzzCase.seed);
      this.out = path.join(settings.out, `replay-${mode.label}`);
      this.seats = mode.fuzzCase.personas.map((persona) => ({ persona, logs: [], checked: 0 }));
      this.replay = mode.fuzzCase.actions;
      this.builder = [...mode.fuzzCase.builder];
      // The builder log names the strings the fuzzer authored (title, entry invitations): the
      // content-sanity probe must ignore them in a replay just as the live run did.
      this.authored.push(...authoredFromBuilderLog(mode.fuzzCase.builder));
      this.stringFile = mode.fuzzCase.stringFile;
    } else {
      this.seed = seedOf(mode.structureId);
      this.rng = new Rng(this.seed);
      this.out = path.join(settings.out, `structure-${mode.structureId}`);
      this.seats = [
        {
          persona: { name: 'Hosty', device: 'desktop', colorScheme: 'light', late: false },
          logs: [],
          checked: 0,
        },
        {
          persona: { name: 'Ada', device: 'phone', colorScheme: 'dark', late: false },
          logs: [],
          checked: 0,
        },
        {
          persona: { name: 'Ben', device: 'tablet', colorScheme: 'light', late: false },
          logs: [],
          checked: 0,
        },
      ];
    }
    mkdirSync(this.out, { recursive: true });
  }

  get host(): Page {
    const page = this.seats[0]?.page;
    if (!page) throw new Error('the host page is not open');
    return page;
  }

  /** The seats whose people are in the room now. */
  get present(): { seat: Seat; who: number; page: Page }[] {
    return this.seats.flatMap((seat, who) => (seat.page ? [{ seat, who, page: seat.page }] : []));
  }

  // --- The session ---------------------------------------------------------------------------

  async play(): Promise<void> {
    const host = this.seats[0] as Seat;
    host.context = await this.browser.newContext(contextOptions(host.persona));
    host.page = await host.context.newPage();
    listen(host.page, host.logs);
    await openHostRoom(host.page);

    if (this.replay) await importString(this);
    else await buildString(this);
    readString(this);

    this.invite = (await host.page.getByTestId('invite-url').textContent()) ?? '';
    const early = this.seats.flatMap((seat, who) => (who > 0 && !seat.persona.late ? [who] : []));
    for (const who of early) await knock(this, who);
    for (const _ of early) {
      await host.page.getByTestId('admit').first().click({ timeout: ROOM_MS });
    }
    for (const who of early) {
      await expect(this.page(who).getByTestId('own-name')).not.toBeEmpty({ timeout: ROOM_MS });
    }
    await expect(host.page.getByTestId('flow-not-started')).toBeVisible({ timeout: ROOM_MS });
    await host.page.getByTestId('start-session').click({ timeout: ROOM_MS });
    await agreeFrame(this.present.map(({ page }) => page));

    let view = await this.settle(await this.awaitStart());
    for (let guard = 0; guard < 400; guard += 1) {
      await this.playState(view);
      if (view.kind === 'summary' && view.last) break;
      view = await this.settle(await this.awaitMove(this.key(view)));
    }
    if (view.kind !== 'summary' || !view.last) {
      throw new InvariantError(
        `the string never reached its closing summary (at ${signature(view)})`,
      );
    }
    // Everybody ends on the closing summary.
    for (const { who, page } of this.present) {
      await expect(page.getByTestId('summary-last'), `${this.name(who)} sees the end`).toBeVisible({
        timeout: ROOM_MS,
      });
    }
    if (this.replay && this.cursor < this.replay.length) {
      throw new InvariantError(
        `replay ended with ${this.replay.length - this.cursor} recorded actions left (next at ${this.replay[this.cursor]?.at})`,
      );
    }
    if (this.structureId !== undefined) checkCoverage(this);
    if (this.structureId !== undefined && this.failures.length > 0) {
      throw new CollectedInvariantError(
        [
          `structure sweep ${this.structureId}: ${this.failures.length} invariant failure(s)`,
          ...this.failures.map(
            (failure) =>
              `  [${failure.check}] at ${failure.at}: ${failure.message}${failure.count !== undefined && failure.count > 1 ? ` (×${failure.count})` : ''}`,
          ),
        ].join('\n'),
      );
    }
    if (this.structureId !== undefined) writeSweep(this, 'passed', []);
    if (this.structureId !== undefined || this.settings.shots) persistTimelines(this);
    report(this, 'passed');
  }

  async awaitStart(): Promise<View> {
    let view: View = { kind: 'waiting', alarms: [] };
    await expect
      .poll(async () => (view = await readView(this.host)).kind, {
        message: 'the session starts on a step',
        timeout: ROOM_MS,
      })
      .toBe('step');
    return view;
  }

  /** The state key every action at this state is recorded under. */
  key(view: View): string {
    if (view.kind === 'step') return `${view.si}.${view.sx + 1}.${view.round}`;
    if (view.kind === 'summary') return `${this.structure}.summary`;
    return view.kind;
  }

  // --- One state -----------------------------------------------------------------------------

  async playState(view: View): Promise<void> {
    const at = this.key(view);
    this.currentAt = at;
    this.states += 1;
    if (this.replay) {
      for (;;) {
        const action = this.replay[this.cursor];
        if (!action || action.at !== at) break;
        this.cursor += 1;
        if (action.kind === 'advance') {
          await checkVisualIfDirty(this, view);
          await shoot(this, at);
          await this.perform({ ...action });
          // A held Next is followed by the gestures that cleared it, under the same state.
          return;
        }
        await this.perform({ ...action });
      }
      if (view.kind === 'summary' && view.last) {
        await checkVisualIfDirty(this, view);
        await shoot(this, at);
        return;
      }
      throw new InvariantError(
        `replay diverged: the room is at ${at} (${signature(view)}) but the next recorded action is at ${this.replay[this.cursor]?.at ?? '(none)'}`,
      );
    }

    const rng = this.rng;
    const closing = view.kind === 'summary' && view.last;
    if (!closing) {
      for (const [who, seat] of this.seats.entries()) {
        if (seat.persona.late && !seat.page && rng.chance(this.settings.joinChance)) {
          await this.perform({ at, who, kind: 'join' });
        }
      }
      for (const { who } of this.present) {
        if (who > 0 && rng.chance(this.settings.reloadChance)) {
          await this.perform({ at, who, kind: 'reload' });
        }
      }
      if (view.kind === 'step' && this.structureId === undefined) await this.facilitate(at);
    }

    if (view.kind === 'step') await postMarkers(this, view, at);

    const turns = rng.shuffle(
      this.present.flatMap(({ who }) =>
        Array.from({ length: rng.int(0, this.settings.maxGestures) }, () => who),
      ),
    );
    for (const who of turns) {
      const gesture = await randomGesture(this, at, who, () => liveMarkers(this));
      if (gesture) await this.perform(gesture);
    }
    if (closing) {
      await checkVisualIfDirty(this, view);
      await shoot(this, at);
      return;
    }
    if (view.kind === 'summary') {
      if (this.settings.changeNextChance > 0 && rng.chance(this.settings.changeNextChance)) {
        const replaced = this.entries[this.structure]?.structureId;
        const choices = STRUCTURES.map((structure) => structure.id).filter((id) => id !== replaced);
        const structureId = rng.pick(choices);
        await this.perform({ at, who: 0, kind: 'change-next', structureId });
      }
      await checkVisualIfDirty(this, view);
      await shoot(this, at);
      await this.perform({ at, who: 0, kind: 'advance', via: 'next-structure' });
      return;
    }
    await checkVisualIfDirty(this, view);
    await shoot(this, at);
    await this.advanceStep(at);
  }

  /** The facilitator's own gestures: the timer, and releasing what a step holds. */
  async facilitate(at: string): Promise<void> {
    const rng = this.rng;
    const page = this.host;
    if (rng.chance(0.3)) {
      if (await page.getByTestId('start-timer').isVisible()) {
        await this.perform({ at, who: 0, kind: 'timer', control: 'start-timer' });
      } else if (await page.getByTestId('time-left').isVisible()) {
        // Open the popover to see what it offers this step (pause or resume, adjust, end).
        await page.getByTestId('time-left').click({ timeout: ROOM_MS });
        const offered = await page
          .locator('#timer-popover button[data-testid]:enabled')
          .evaluateAll((buttons) =>
            buttons.map((button) => button.getAttribute('data-testid') ?? ''),
          );
        if (offered.length === 0) await page.keyboard.press('Escape');
        else {
          const control = rng.pick(offered);
          const value =
            control === 'set-time'
              ? rng.pick(['0:30', '1:00', '10:00', '0:00', '99:99', '5', '-1:00', 'abc', ''])
              : undefined;
          await this.perform({
            at,
            who: 0,
            kind: 'timer',
            control,
            ...(value === undefined ? {} : { value }),
          });
        }
      }
    }
    const releases = await page.locator('[data-testid^="release-wall-"]:enabled').count();
    if (releases > 0 && rng.chance(0.6)) {
      await this.perform({ at, who: 0, kind: 'release', nth: rng.int(0, releases - 1) });
    }
  }

  async advanceStep(at: string): Promise<void> {
    await closeOpenSheets(this);
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const view = await readView(this.host);
      if (view.kind !== 'step' || !view.hold) {
        const finish = await this.host.getByTestId('finish-structure').isVisible();
        await this.perform({ at, who: 0, kind: 'advance', via: finish ? 'finish' : 'next' });
        return;
      }
      if (!view.hold.trim()) throw new InvariantError(`Next is held at ${at} without a reason`);
      this.notes.push(`held at ${at}: ${view.hold}`);
      for (const gesture of await this.unhold(at, view.hold)) await this.perform(gesture);
      await this.host.waitForTimeout(300);
    }
    this.notes.push(`finished the structure early at ${at}: the hold did not clear`);
    await this.perform({ at, who: 0, kind: 'advance', via: 'end-structure' });
  }

  /** Gestures that answer a hold: put up a station card, take one back, or take a seat. */
  async unhold(at: string, hold: string): Promise<Action[]> {
    const want = /set up a station/i.test(hold)
      ? 'station-input'
      : /take (a|their|\d+)?\s*cards? back/i.test(hold)
        ? 'station-tear'
        : /take (?:a|the|my|their)?\s*seat/i.test(hold) || /someone must take the seat/i.test(hold)
          ? 'take-seat'
          : undefined;
    if (!want) return [];
    const options: Action[] = [];
    for (const { who, page } of this.present) {
      for (const candidate of await enumerate(page, liveMarkers(this))) {
        if (candidate.target.selector !== `[data-testid="${want}"]`) continue;
        options.push(
          candidate.kind === 'fill'
            ? {
                at,
                who,
                kind: 'fill',
                target: candidate.target,
                text: randomText(this.rng, { nonBlank: true, max: 120 }),
                commit: candidate.commit ?? 'enter',
              }
            : { at, who, kind: 'click', target: candidate.target },
        );
      }
    }
    return options.length > 0 ? [this.rng.pick(options)] : [];
  }

  // --- Doing things --------------------------------------------------------------------------

  /** Record an action and do it. Random gestures may miss; the room's own moves may not. */
  async perform(action: Action): Promise<void> {
    this.actions.push(action);
    if (action.kind !== 'advance') this.visualDirty = true;
    switch (action.kind) {
      case 'advance':
        return advance(this, action.via);
      case 'change-next':
        return changeNext(this, action.structureId);
      case 'join':
        return this.join(action.who);
      case 'reload':
        return this.reload(action.who);
      case 'mark':
        return postMarker(this, action);
      default:
        this.gestures += 1;
        try {
          const marker = action.kind === 'click' ? await markerAtDelete(this, action) : undefined;
          await gesture(this, action);
          if (marker !== undefined) await retireMarker(this, marker);
        } catch (error) {
          this.missed += 1;
          action.outcome = firstLine(error);
        }
    }
  }

  async join(who: number): Promise<void> {
    await knock(this, who);
    const host = this.host;
    const lobby = (await host.getByTestId('lobby-list').isVisible())
      ? host
      : await openSheet(host, 'lobby');
    await lobby.getByTestId('admit').first().click({ timeout: ROOM_MS });
    if (lobby !== host) await closeSheet(host);
    await expect(
      this.page(who).getByTestId('own-name'),
      `${this.name(who)} is admitted`,
    ).not.toBeEmpty({
      timeout: ROOM_MS,
    });
    await sync(this, who, await readView(host));
  }

  /** A guest's tab reloads: they come back as themselves, to the same place. */
  async reload(who: number): Promise<void> {
    const page = this.page(who);
    this.loads.set(who, (this.loads.get(who) ?? 0) + 1);
    await page.reload({ timeout: ROOM_MS });
    await expect(
      page.getByTestId('own-name'),
      `${this.name(who)} rejoins after a reload`,
    ).not.toBeEmpty({
      timeout: ROOM_MS,
    });
    const hostView = await readView(this.host);
    await sync(this, who, hostView);
    await checkInvariants(this, hostView);
  }

  // --- What must hold ------------------------------------------------------------------------

  /** Wait until the host's page leaves `from`; a hold that appears instead is reported back. */
  async awaitMove(from: string): Promise<View> {
    const deadline = Date.now() + ROOM_MS;
    for (;;) {
      const view = await readView(this.host);
      if (view.kind !== 'waiting' && this.key(view) !== from) return view;
      if (Date.now() > deadline) {
        const last = this.actions.at(-1);
        throw new InvariantError(
          `the room did not move on from ${from} (${signature(view)}) after ${last?.kind === 'advance' ? `“${last.via}”` : 'the last action'}${view.kind === 'step' && view.hold ? `; held: ${view.hold}` : ''}${view.kind === 'step' && view.refusal ? `; refused: ${view.refusal}` : ''}`,
        );
      }
      await this.host.waitForTimeout(150);
    }
  }

  /** Check a state the room reached, then remember it. */
  async settle(view: View): Promise<View> {
    this.currentAt = this.key(view);
    if (view.kind === 'step') this.structure = view.si;
    this.previous = view;
    if (this.structureId !== undefined) {
      const structureIndex = view.kind === 'step' ? view.si : this.structure;
      if (structureIndex >= 1) {
        const coverage = coverageFor(this, structureIndex);
        coverage.statesObserved += 1;
        if (view.kind === 'step' && !coverage.reached.has(view.sx)) {
          coverage.reached.set(view.sx, {
            sx: view.sx,
            title: view.title,
            participantNotes: stepWritableBySomeone(this, view),
          });
        }
      }
    }
    for (const { who, page } of this.present) {
      const own = who === 0 ? view : await readView(page);
      if (own.alarms.length > 0) {
        throw new InvariantError(`${this.name(who)} shows ${own.alarms.join('; ')}`);
      }
      if (who > 0) await sync(this, who, view);
    }
    await checkInvariants(this, view, { afterAdvance: true });
    uncaught(this);
    if (view.kind === 'step' && view.refusal)
      this.notes.push(`refusal at ${this.key(view)}: ${view.refusal}`);
    return view;
  }

  page(who: number): Page {
    const page = this.seats[who]?.page;
    if (!page) throw new Error(`${this.name(who)} is not in the room`);
    return page;
  }

  name(who: number): string {
    const persona = this.seats[who]?.persona;
    return who === 0
      ? `the facilitator (${persona?.device})`
      : `guest ${who} “${persona?.name}” (${persona?.device}, ${persona?.colorScheme})`;
  }

  async close(): Promise<void> {
    for (const seat of this.seats) await seat.context?.close().catch(() => undefined);
  }
}
