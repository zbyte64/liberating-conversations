import { type Locator, type Page } from '@playwright/test';

import { displayNameOf, firstLine, GESTURE_MS, InvariantError, ROOM_MS, slugOf } from './case';
import { noteFailure } from './failures';
import { enumerate, ROOTS, type Candidate, type View } from './room';
import { locate } from './actions';
import type {
  Action,
  CardContext,
  CardContract,
  CardInfo,
  CardInspection,
  Marker,
  MarkerObservation,
  NoteCheck,
  PlanArtifact,
  PlanStep,
  StructureCoverage,
  Target,
} from './types';
import type { Run } from './walk';

/** A surface root's data-testid inside the board; generic when none matches. */
export const SURFACE_SELECTOR =
  ':is(.surface, .template-surface, .drawing-surface, .placement-surface, .spec-sieve, .mill, .value-chain-map, .score-board, .side-boards-surface, .grid-board, .chain-ladder, .spot, .troika, .topic-queue)';

// --- Marker notes -------------------------------------------------------------------------

/** The plan step the current view is on. */
export function stepPlan(run: Run, view: Extract<View, { kind: 'step' }>): PlanStep | undefined {
  const plan = run.plans.get(run.entries[view.si - 1]?.structureId ?? '');
  return plan?.steps[view.sx];
}

/** The participant-scoped notes artifacts the current step declares and can take words. */
export function noteArtifacts(
  run: Run,
  view: Extract<View, { kind: 'step' }>,
): readonly PlanArtifact[] {
  return (stepPlan(run, view)?.artifacts ?? []).filter(
    (artifact) =>
      artifact.kind === 'notes' && artifact.scope === 'participant' && artifact.readOnly !== true,
  );
}

/** The key a seat keeps across steps (`sameAs` names the earlier step it shares). */
export function seatKey(run: Run, view: Extract<View, { kind: 'step' }>): string {
  const step = stepPlan(run, view);
  return `${view.si}:${step?.roles?.sameAs ?? step?.id ?? view.title}`;
}

/** True when this persona took the current step's seat (or its `sameAs` seat). */
export function holdsSeat(run: Run, view: Extract<View, { kind: 'step' }>, who: number): boolean {
  return run.seatTakers.get(seatKey(run, view)) === who;
}

/**
 * Whether `who` could write `artifact` here. A facilitator-only card is the facilitator's
 * (persona 0 is the host); a role-only card needs the role holder or seat, and an enabled
 * composer or an open seat is checked when posting.
 */
export function artifactWritableFor(
  run: Run,
  artifact: PlanArtifact,
  who: number,
  view: Extract<View, { kind: 'step' }>,
): boolean {
  if (artifact.readOnly === true) return false;
  if (artifact.writer === 'facilitator') return who === 0;
  if (artifact.writer === 'role') {
    return holdsSeat(run, view, who) || stepPlan(run, view)?.roles !== undefined;
  }
  return true;
}

/** Whether this persona can write at least one of the step's participant notes. */
export function personaCanWriteNote(
  run: Run,
  view: Extract<View, { kind: 'step' }>,
  who: number,
): boolean {
  return noteArtifacts(run, view).some((artifact) => artifactWritableFor(run, artifact, who, view));
}

/** Whether any present person can write a participant note in this step. */
export function stepWritableBySomeone(run: Run, view: Extract<View, { kind: 'step' }>): boolean {
  const notes = noteArtifacts(run, view);
  if (notes.length === 0 || run.present.length === 0) return false;
  return notes.some((artifact) =>
    run.present.some(({ who }) => artifactWritableFor(run, artifact, who, view)),
  );
}

/**
 * A framing card the facilitator writes (purpose, worst result, challenge, statement) is
 * not a participant post-it and is not in the summary. When a later step collects an ordinary
 * participant note, post the marker there instead of on the framing card.
 */
export function deferFacilitatorMarker(run: Run, view: Extract<View, { kind: 'step' }>): boolean {
  const notes = noteArtifacts(run, view);
  if (notes.length === 0 || notes.some((artifact) => artifact.writer !== 'facilitator')) {
    return false;
  }
  const plan = run.plans.get(run.entries[view.si - 1]?.structureId ?? '');
  return (plan?.steps ?? [])
    .slice(view.sx + 1)
    .some((step) =>
      (step.artifacts ?? []).some(
        (artifact) =>
          artifact.kind === 'notes' &&
          artifact.scope === 'participant' &&
          artifact.readOnly !== true &&
          artifact.writer !== 'facilitator',
      ),
    );
}

/**
 * A visible, enabled composer (`data-note-composer`) this person sees for the step's
 * participant-scoped notes artifact. An ordinary participant composer is preferred over a
 * facilitator's framing card.
 */
export async function noteComposer(
  run: Run,
  page: Page,
  view: Extract<View, { kind: 'step' }>,
  who: number,
): Promise<{ readonly input: Locator; readonly candidate: Candidate } | undefined> {
  const notes = noteArtifacts(run, view).filter((artifact) =>
    artifactWritableFor(run, artifact, who, view),
  );
  if (notes.length === 0) return undefined;
  const ids = new Set(notes.map((artifact) => artifact.id));
  const ordinary = new Set(
    notes.filter((artifact) => artifact.writer !== 'facilitator').map((artifact) => artifact.id),
  );
  const candidates = await enumerate(page, liveMarkers(run)).catch(() => []);
  const composers = candidates.filter(
    (candidate) =>
      candidate.kind === 'fill' && candidate.composer !== undefined && ids.has(candidate.composer),
  );
  const chosen =
    composers.find((candidate) => ordinary.has(candidate.composer ?? '')) ?? composers[0];
  if (!chosen) return undefined;
  const input = locate(page, chosen.target);
  if (
    !(await input.isVisible().catch(() => false)) ||
    !(await input.isEnabled().catch(() => false))
  ) {
    return undefined;
  }
  return { input, candidate: chosen };
}

/** The marker texts live in the running structure (expired markers do not protect cards). */
export function liveMarkers(run: Run): string[] {
  return run.markers
    .filter((marker) => marker.structureIndex === run.structure)
    .map((marker) => marker.text);
}

export function coverageFor(run: Run, structureIndex: number): StructureCoverage {
  let coverage = run.coverage.get(structureIndex);
  if (!coverage) {
    coverage = { markersPosted: 0, markerSteps: [], reached: new Map(), statesObserved: 0 };
    run.coverage.set(structureIndex, coverage);
  }
  return coverage;
}

export function checkCoverage(run: Run): void {
  if (run.structureId === undefined) return;
  for (const [, coverage] of run.coverage) {
    if (coverage.markersPosted > 0) continue;
    const steps = [...coverage.reached.values()]
      .filter((step) => step.participantNotes)
      .sort((left, right) => left.sx - right.sx)
      .map((step) => `${step.sx + 1} “${step.title}”`);
    if (steps.length === 0) continue;
    noteFailure(
      run,
      'coverage',
      run.currentAt,
      null,
      `no note was posted in ${run.structureId}; composer never available at steps ${steps.join(', ')}`,
    );
  }
}

/** Post one marker note for every present person who lacks one in this structure. */
export async function postMarkers(
  run: Run,
  view: Extract<View, { kind: 'step' }>,
  at: string,
): Promise<void> {
  if (deferFacilitatorMarker(run, view)) return;
  for (const { who, page } of run.present) {
    if (run.markers.some((marker) => marker.structureIndex === view.si && marker.who === who)) {
      continue;
    }
    if (!personaCanWriteNote(run, view, who)) continue;
    let composer = await noteComposer(run, page, view, who);
    if (!composer) {
      const seat = await takeSeatTarget(run, page);
      if (seat) {
        await run.perform({ at, who, kind: 'click', target: seat });
        run.seatTakers.set(seatKey(run, view), who);
        composer = await waitForNoteComposer(run, page, view, who);
      }
    }
    if (!composer) {
      const reveal = await revealComposerTarget(run, page);
      if (reveal) {
        await run.perform({ at, who, kind: 'click', target: reveal });
        composer = await waitForNoteComposer(run, page, view, who);
      }
    }
    if (!composer) continue;
    if (composer.candidate.choice) {
      const { target, index } = composer.candidate.choice;
      await run.perform({ at, who, kind: 'select', target, index });
      composer = await noteComposer(run, page, view, who);
      if (!composer) continue;
    }
    const letters = Array.from({ length: 4 }, () =>
      String.fromCharCode(65 + run.rng.int(0, 25)),
    ).join('');
    const marker = `KEEP ${view.si}-${who} ${letters}`;
    const body = exampleNoteBody(run, view, who, composer.candidate.composer);
    const text = body === undefined ? marker : `${body} ${marker}`;
    await run.perform({ at, who, kind: 'mark', text });
  }
}

/**
 * A short excerpt of the example's own note text for this step, round, person and artifact,
 * when a structure sweep has an example to draw on. The unique `KEEP …` marker suffix is
 * still appended by the caller: marker tracking matches a card by its whole text, so the
 * body comes from the realistic example while the suffix keeps every marker unique and
 * matchable. The excerpt is kept to one short phrase because the sweep's size invariant holds
 * a marker card to the same height across every step and the summary, where long example
 * paragraphs wrap differently on the verdict board and summary card.
 */
export function exampleNoteBody(
  run: Run,
  view: Extract<View, { kind: 'step' }>,
  who: number,
  artifactId: string | undefined,
): string | undefined {
  const example = run.example;
  if (example === undefined || artifactId === undefined) return undefined;
  const candidates: { by: string; artifactId: string; text: string }[] = [];
  for (const step of example.steps) {
    if (step.stepIndex !== view.sx || step.round !== view.round) continue;
    for (const entry of step.commands) {
      if (entry.command.type !== 'postNote') continue;
      if (typeof entry.command.text !== 'string') continue;
      const text = entry.command.text.replace(/\s+/g, ' ').trim();
      if (text === '') continue;
      candidates.push({ by: entry.by, artifactId: entry.command.artifactId, text });
    }
  }
  const sameArtifact = candidates.filter((candidate) => candidate.artifactId === artifactId);
  const pool = sameArtifact.length > 0 ? sameArtifact : candidates;
  const excerpt = (text: string): string => {
    if (text.length <= 28) return text;
    const cut = text.slice(0, 28);
    const boundary = cut.lastIndexOf(' ');
    return boundary > 0 ? cut.slice(0, boundary) : cut;
  };
  const facilitator = example.personas.find((persona) => persona.role === 'facilitator')?.id;
  const participants = example.personas
    .filter((persona) => persona.role === 'participant')
    .map((persona) => persona.id);
  const exampleWho = who === 0 ? facilitator : participants[who - 1];
  const found = pool.find((candidate) => candidate.by === exampleWho) ?? pool[0];
  return found === undefined ? undefined : excerpt(found.text);
}

export async function takeSeatTarget(run: Run, page: Page): Promise<Target | undefined> {
  const candidates = await enumerate(page, liveMarkers(run)).catch(() => []);
  return candidates.find(
    (candidate) =>
      candidate.kind === 'click' && candidate.target.selector === '[data-testid="take-seat"]',
  )?.target;
}

/** A button that opens a composer (an attach/add composer under a card). */
export async function revealComposerTarget(run: Run, page: Page): Promise<Target | undefined> {
  const reveals = new Set([
    '[data-testid="first-step-add"]',
    '[data-testid="feedback-add"]',
    '[data-testid="commit-open"]',
    '[data-testid="chain-why"]',
  ]);
  const candidates = await enumerate(page, liveMarkers(run)).catch(() => []);
  return candidates.find(
    (candidate) => candidate.kind === 'click' && reveals.has(candidate.target.selector),
  )?.target;
}

export async function waitForNoteComposer(
  run: Run,
  page: Page,
  view: Extract<View, { kind: 'step' }>,
  who: number,
): Promise<{ readonly input: Locator; readonly candidate: Candidate } | undefined> {
  const deadline = Date.now() + ROOM_MS;
  for (;;) {
    const composer = await noteComposer(run, page, view, who);
    if (composer) return composer;
    if (Date.now() > deadline) return undefined;
    await page.waitForTimeout(150);
  }
}

export async function postMarker(
  run: Run,
  action: Extract<Action, { kind: 'mark' }>,
): Promise<void> {
  const view = run.previous;
  if (!view || view.kind !== 'step') {
    throw new InvariantError(`a marker note was posted outside a step at ${action.at}`);
  }
  const page = run.page(action.who);
  const composer = await noteComposer(run, page, view, action.who);
  if (!composer) {
    noteFailure(
      run,
      'persistence',
      action.at,
      action.who,
      `a posted note never showed: ${run.name(action.who)} had no note composer at ${action.at}`,
      action.text,
    );
    return;
  }
  const framing =
    noteArtifacts(run, view).find((artifact) => artifact.id === composer.candidate.composer)
      ?.writer === 'facilitator';
  const { input } = composer;
  let presence: 'card' | 'text' | null;
  try {
    await input.fill(action.text, { timeout: ROOM_MS });
    await input.press('Enter', { timeout: ROOM_MS });
    presence = await waitForPresence(page, action.text, 800);
    if (presence === null) {
      const remaining = await input.inputValue().catch(() => '');
      if (remaining.includes(action.text) && composer.candidate.commit) {
        const button = locate(page, composer.candidate.commit);
        if (
          (await button.isVisible().catch(() => false)) &&
          (await button.isEnabled().catch(() => false))
        ) {
          await button.click({ timeout: ROOM_MS });
        }
      }
    }
  } catch (error) {
    noteFailure(
      run,
      'persistence',
      action.at,
      action.who,
      `a posted note never showed: “${action.text}” on ${run.name(action.who)} at ${action.at} (${firstLine(error)})`,
      action.text,
    );
    return;
  }
  if (presence === null) presence = await waitForPresence(page, action.text, ROOM_MS);
  if (presence === null) {
    noteFailure(
      run,
      'persistence',
      action.at,
      action.who,
      `a posted note never showed: “${action.text}” on ${run.name(action.who)} at ${action.at}`,
      action.text,
    );
    return;
  }
  const entry = run.entries[view.si - 1];
  run.markers.push({
    text: action.text,
    structureIndex: view.si,
    structureId: entry?.structureId ?? view.structure,
    structureTitle: view.structure,
    who: action.who,
    ...(framing ? { framing: true } : {}),
    ...(presence === 'text' && !framing ? { loose: true } : {}),
  });
  if (run.structureId !== undefined) {
    const coverage = coverageFor(run, view.si);
    coverage.markersPosted += 1;
    coverage.markerSteps.push(`${action.at} ${view.title}`);
  }
  await checkMarkers(run, view);
}

export async function waitForPresence(
  page: Page,
  text: string,
  timeout = ROOM_MS,
): Promise<'card' | 'text' | null> {
  const deadline = Date.now() + timeout;
  for (;;) {
    const presence = await page.evaluate((marker) => {
      const cardText = (card: HTMLElement): string => {
        const parts: string[] = [];
        const walker = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const parent = node.parentElement;
          if (!parent || parent.closest('select, option, textarea, input, script, style')) {
            continue;
          }
          parts.push(node.textContent ?? '');
        }
        return parts.join(' ').replace(/\s+/g, ' ').trim();
      };
      if (
        [...document.querySelectorAll<HTMLElement>('.sticky-note, .note-face')].some(
          (card) => cardText(card).includes(marker) && card.checkVisibility(),
        )
      ) {
        return 'card' as const;
      }
      const board = document.querySelector<HTMLElement>('main.stage-board');
      if (board === null || !board.checkVisibility()) return null;
      const leaf = [...board.querySelectorAll<HTMLElement>('*')].some(
        (element) =>
          element.children.length === 0 &&
          (element.textContent ?? '').replace(/\s+/g, ' ').includes(marker) &&
          element.checkVisibility(),
      );
      return leaf ? ('text' as const) : null;
    }, text);
    if (presence !== null) return presence;
    if (Date.now() > deadline) return null;
    await page.waitForTimeout(150);
  }
}

/** Where a marker was expected, in words that name the structure, step, round and person. */
export function markerWhere(marker: Marker, view: View): string {
  if (view.kind === 'step') {
    return `structure “${view.structure}” (${marker.structureId}), step ${view.sx + 1} “${view.title}”, round ${view.round}/${view.rounds}`;
  }
  if (view.kind === 'summary') {
    return `structure “${view.title}” (${marker.structureId}), summary`;
  }
  return `structure “${marker.structureTitle}” (${marker.structureId})`;
}

/** The author labels a card may show on a viewer's page. */
export function authorLabels(run: Run, marker: Marker, viewerWho: number): Set<string> {
  const name = displayNameOf(run.seats[marker.who]?.persona.name ?? '');
  const labels = new Set<string>();
  if (name !== '') {
    labels.add(name);
    labels.add(`${name} (guest)`);
  }
  if (viewerWho === marker.who) labels.add('You');
  return labels;
}

/** Read the visible card for a marker on a step, with a screenshot of its box. */
export async function inspectStepCard(
  page: Page,
  text: string,
  markers: readonly string[],
): Promise<CardInspection | undefined> {
  const handle = await page.evaluateHandle(
    ({ marker, markers, surfaceSelector }) => {
      const cardText = (card: HTMLElement): string => {
        const parts: string[] = [];
        const walker = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const parent = node.parentElement;
          if (!parent || parent.closest('select, option, textarea, input, script, style')) {
            continue;
          }
          parts.push(node.textContent ?? '');
        }
        return parts.join(' ').replace(/\s+/g, ' ').trim();
      };
      const all = [...document.querySelectorAll<HTMLElement>('.sticky-note, .note-face')];
      const matching = all
        .filter((element) => cardText(element).includes(marker))
        .filter((element) => !all.some((other) => other !== element && element.contains(other)));
      const card = matching.find((element) => element.checkVisibility());
      if (!card) return null;
      const authorEl = card.querySelector<HTMLElement>('.note-author');
      const placed = card.classList.contains('placed') || card.closest('.placed') !== null;
      const column = card.closest('[data-column]') !== null;
      const board = document.querySelector<HTMLElement>('main.stage-board');
      const surfaceEl = board?.querySelector<HTMLElement>(surfaceSelector) ?? null;
      const textValue = cardText(card);
      const contract = (() => {
        let nestedCard = false;
        const otherMarkers = new Set<string>();
        for (const element of all) {
          const value = cardText(element);
          if (!value.includes(marker)) continue;
          if (element.querySelector('.sticky-note, .note-face') !== null) nestedCard = true;
          for (const other of markers) {
            if (other !== marker && value.includes(other)) otherMarkers.add(other);
          }
        }
        return { nestedCard, otherMarkers: [...otherMarkers] };
      })();
      return {
        element: card,
        surface: surfaceEl?.getAttribute('data-testid') ?? 'generic',
        width: card.offsetWidth,
        height: card.offsetHeight,
        context: placed ? ('placed' as const) : column ? ('column' as const) : ('flow' as const),
        ink: getComputedStyle(card).backgroundColor,
        blind: card.matches('[data-blind]') || card.closest('[data-blind]') !== null,
        text: textValue,
        author: authorEl ? (authorEl.textContent ?? '').replace(/\s+/g, ' ').trim() : null,
        nestedCard: contract.nestedCard,
        otherMarkers: contract.otherMarkers,
      };
    },
    { marker: text, markers, surfaceSelector: SURFACE_SELECTOR },
  );
  if (await handle.evaluate((value) => value === null)) {
    await handle.dispose();
    return undefined;
  }
  const inspection = await handle.evaluate((value) =>
    value === null
      ? null
      : {
          info: {
            surface: value.surface,
            width: value.width,
            height: value.height,
            context: value.context,
            ink: value.ink,
            blind: value.blind,
            text: value.text,
            author: value.author,
          },
          contract: {
            nestedCard: value.nestedCard,
            otherMarkers: value.otherMarkers,
          },
        },
  );
  const cardHandle = await handle.evaluateHandle((value) =>
    value === null ? null : value.element,
  );
  const element = cardHandle.asElement();
  let image: Buffer | undefined;
  if (element) {
    try {
      image = await element.screenshot({ type: 'png', timeout: GESTURE_MS });
    } catch {
      // A card that detached or hid between measure and shot has no image.
    }
  }
  await cardHandle.dispose();
  await handle.dispose();
  if (!inspection) return undefined;
  return image ? { ...inspection, image } : inspection;
}

/** Read the summary card containing a marker, and the rendered one for measurement. */
export async function inspectSummaryCard(
  page: Page,
  text: string,
  markers: readonly string[],
): Promise<{
  textFound: boolean;
  any: CardInspection | null;
  rendered?: CardInspection;
}> {
  const handle = await page.evaluateHandle(
    ({ marker, markers }) => {
      const summary = document.querySelector<HTMLElement>('[data-testid="summary-screen"]');
      if (!summary) return { textFound: false, any: null, rendered: null };
      const textFound = (summary.textContent ?? '').includes(marker);
      if (!textFound) return { textFound: false, any: null, rendered: null };
      const cardText = (card: HTMLElement): string => {
        const parts: string[] = [];
        const walker = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const parent = node.parentElement;
          if (!parent || parent.closest('select, option, textarea, input, script, style')) {
            continue;
          }
          parts.push(node.textContent ?? '');
        }
        return parts.join(' ').replace(/\s+/g, ' ').trim();
      };
      const all = [...summary.querySelectorAll<HTMLElement>('.sticky-note, .note-face')];
      const matching = all
        .filter((element) => cardText(element).includes(marker))
        .filter((element) => !all.some((other) => other !== element && element.contains(other)));
      const inspect = (card: HTMLElement) => {
        const authorEl = card.querySelector<HTMLElement>('.note-author');
        const placed = card.classList.contains('placed') || card.closest('.placed') !== null;
        const column = card.closest('[data-column]') !== null;
        const textValue = cardText(card);
        const contract = (() => {
          let nestedCard = false;
          const otherMarkers = new Set<string>();
          for (const element of all) {
            const value = cardText(element);
            if (!value.includes(marker)) continue;
            if (element.querySelector('.sticky-note, .note-face') !== null) nestedCard = true;
            for (const other of markers) {
              if (other !== marker && value.includes(other)) otherMarkers.add(other);
            }
          }
          return { nestedCard, otherMarkers: [...otherMarkers] };
        })();
        return {
          element: card,
          width: card.offsetWidth,
          height: card.offsetHeight,
          context: placed ? ('placed' as const) : column ? ('column' as const) : ('flow' as const),
          ink: getComputedStyle(card).backgroundColor,
          blind: card.matches('[data-blind]') || card.closest('[data-blind]') !== null,
          text: textValue,
          author: authorEl ? (authorEl.textContent ?? '').replace(/\s+/g, ' ').trim() : null,
          nestedCard: contract.nestedCard,
          otherMarkers: contract.otherMarkers,
        };
      };
      // A derived card (a composed sentence, a tally) can quote a note's text without being
      // that note's card; the note's own card carries its author line.
      const withAuthor = matching.filter((card) => {
        const authorEl = card.querySelector<HTMLElement>('.note-author');
        return authorEl !== null && (authorEl.textContent ?? '').trim() !== '';
      });
      const anyCard = withAuthor[0] ?? matching[0];
      // A card folded in a closed <details> keeps a layout box in Chromium but is not shown.
      const renderedCard =
        withAuthor.find((card) => card.offsetWidth > 0 && card.checkVisibility()) ??
        (withAuthor.length === 0
          ? matching.find((card) => card.offsetWidth > 0 && card.checkVisibility())
          : undefined);
      return {
        textFound: true,
        any: anyCard ? inspect(anyCard) : null,
        rendered: renderedCard ? inspect(renderedCard) : null,
      };
    },
    { marker: text, markers },
  );
  const data = await handle.evaluate((value) => {
    const strip = (
      card: {
        width: number;
        height: number;
        context: CardContext;
        ink: string;
        blind: boolean;
        text: string;
        author: string | null;
        nestedCard: boolean;
        otherMarkers: readonly string[];
      } | null,
    ): { info: CardInfo; contract: CardContract } | null =>
      card === null
        ? null
        : {
            info: {
              surface: 'summary',
              width: card.width,
              height: card.height,
              context: card.context,
              ink: card.ink,
              blind: card.blind,
              text: card.text,
              author: card.author,
            },
            contract: { nestedCard: card.nestedCard, otherMarkers: card.otherMarkers },
          };
    return {
      textFound: value.textFound,
      any: strip(value.any),
      rendered: strip(value.rendered),
    };
  });
  let rendered: CardInspection | undefined;
  if (data.rendered) {
    const cardHandle = await handle.evaluateHandle((value) =>
      value.rendered ? value.rendered.element : null,
    );
    const element = cardHandle.asElement();
    let image: Buffer | undefined;
    if (element) {
      try {
        image = await element.screenshot({ type: 'png', timeout: GESTURE_MS });
      } catch {
        // A card that detached between measure and shot has no image.
      }
    }
    await cardHandle.dispose();
    rendered = image ? { ...data.rendered, image } : data.rendered;
  }
  await handle.dispose();
  return rendered
    ? { textFound: data.textFound, any: data.any, rendered }
    : { textFound: data.textFound, any: data.any };
}

export function previousObservationOf(
  run: Run,
  marker: Marker,
  viewerWho: number,
): MarkerObservation | null {
  return (
    run.observations.get(`${marker.structureIndex}\u0000${marker.text}\u0000${viewerWho}`) ?? null
  );
}

/** Text, ink and author-name content checks for one observed card. */
export function checkCardContent(
  run: Run,
  marker: Marker,
  view: View,
  viewerWho: number,
  info: CardInfo,
  at: string,
  summary: boolean,
): void {
  const where = markerWhere(marker, view);
  const viewer = run.name(viewerWho);
  const owner = run.name(marker.who);
  const previousObservation = previousObservationOf(run, marker, viewerWho);
  const context = { from: previousObservation, to: info };
  if (!info.text.includes(marker.text)) {
    noteFailure(
      run,
      'content',
      at,
      viewerWho,
      `${where}: ${viewer}'s card text no longer contains ${owner}'s marker “${marker.text}” (saw “${info.text.slice(0, 120)}”)`,
      marker.text,
      context,
    );
  }
  // A blind card (a card being scored) is neutral paper by design, not the author's ink: skip
  // the ink comparison and record nothing, so the summary compares with the last real ink.
  if (!info.blind) {
    const inkKey = `${marker.structureIndex}\u0000${marker.text}\u0000${viewerWho}`;
    const previousInk = run.lastInk.get(inkKey);
    if (previousInk !== undefined && previousInk !== info.ink) {
      noteFailure(
        run,
        'content',
        at,
        viewerWho,
        `${where}: ${owner}'s note “${marker.text}” on ${viewer}'s page changed ink from ${previousInk} to ${info.ink}`,
        marker.text,
        context,
      );
    }
    run.lastInk.set(inkKey, info.ink);
  }
  const allowed = authorLabels(run, marker, viewerWho);
  if (info.author !== null) {
    if (!allowed.has(info.author)) {
      noteFailure(
        run,
        'content',
        at,
        viewerWho,
        `${where}: ${owner}'s note “${marker.text}” on ${viewer}'s page shows author “${info.author}”, expected ${[...allowed].map((label) => `“${label}”`).join(' or ')}`,
        marker.text,
        context,
      );
    }
  } else if (summary) {
    noteFailure(
      run,
      'content',
      at,
      viewerWho,
      `${where}: ${owner}'s summary card for “${marker.text}” shows no author name`,
      marker.text,
      context,
    );
  }
}

/** The "one card, one note" contract: one marker per card, no card inside a card. */
export function checkCardContract(
  run: Run,
  marker: Marker,
  view: View,
  viewerWho: number,
  info: CardInfo,
  contract: CardContract,
  at: string,
): void {
  const where = markerWhere(marker, view);
  const viewer = run.name(viewerWho);
  const owner = run.name(marker.who);
  const context = { from: previousObservationOf(run, marker, viewerWho), to: info };
  if (contract.nestedCard) {
    noteFailure(
      run,
      'card-contract',
      at,
      viewerWho,
      `${where}: ${owner}'s marker “${marker.text}” card on ${viewer}'s page contains another .sticky-note/.note-face`,
      marker.text,
      context,
    );
  }
  if (contract.otherMarkers.length > 0) {
    noteFailure(
      run,
      'card-contract',
      at,
      viewerWho,
      `${where}: ${owner}'s marker “${marker.text}” card on ${viewer}'s page also contains ${contract.otherMarkers.map((other) => `“${other}”`).join(', ')}`,
      marker.text,
      context,
    );
  }
}

export function observeSize(
  run: Run,
  marker: Marker,
  view: View,
  viewerWho: number,
  page: Page,
  size: CardInfo,
  at: string,
): void {
  const key = `${marker.structureIndex}\u0000${marker.text}\u0000${viewerWho}`;
  const load = run.loads.get(viewerWho) ?? 0;
  const current: MarkerObservation = {
    page,
    load,
    structureIndex: marker.structureIndex,
    surface: size.surface,
    width: size.width,
    height: size.height,
    context: size.context,
  };
  const previous = run.observations.get(key);
  if (previous) {
    const exempt =
      previous.structureIndex !== current.structureIndex ||
      previous.page !== page ||
      previous.load !== load ||
      previous.context === 'placed' ||
      current.context === 'placed' ||
      (previous.context === 'column' && current.context === 'flow') ||
      (previous.context === 'flow' && current.context === 'column');
    if (
      !exempt &&
      (Math.abs(previous.width - current.width) > 2 ||
        Math.abs(previous.height - current.height) > 2)
    ) {
      const check: NoteCheck = viewerWho === marker.who ? 'size-own' : 'size-others';
      const subject =
        viewerWho === marker.who
          ? `${run.name(marker.who)}'s`
          : `${run.name(viewerWho)} viewing ${run.name(marker.who)}'s`;
      noteFailure(
        run,
        check,
        at,
        viewerWho,
        `${markerWhere(marker, view)}: ${subject} note “${marker.text}” changed size from ${previous.width}×${previous.height} (${previous.context}) to ${current.width}×${current.height} (${current.context})`,
        marker.text,
        { from: previous, to: size },
      );
    }
  }
  run.observations.set(key, current);
}

export function recordTimeline(
  run: Run,
  marker: Marker,
  view: View,
  viewerWho: number,
  info: CardInfo,
  image: Buffer | undefined,
  at: string,
): void {
  let timeline = run.timelines.get(marker.text);
  if (!timeline) {
    timeline = {
      marker,
      slug: slugOf(marker.text),
      entries: [],
      images: new Map(),
    };
    run.timelines.set(marker.text, timeline);
  }
  const seq = timeline.entries.length + 1;
  const imageName = image ? `${String(seq).padStart(3, '0')}-p${viewerWho}.png` : '';
  if (image && imageName !== '') timeline.images.set(imageName, image);
  timeline.entries.push({
    at,
    step: view.kind === 'step' ? view.title : null,
    round: view.kind === 'step' ? view.round : null,
    viewer: run.name(viewerWho),
    viewerWho,
    surface: info.surface,
    width: info.width,
    height: info.height,
    context: info.context,
    ink: info.ink,
    blind: info.blind,
    text: info.text,
    author: info.author,
    image: imageName,
  });
}

/**
 * Marker notes must stay visible on their owner's page on every later step and round of
 * the structure, appear in its summary, and keep the same shape, size, ink and author for
 * every viewer who sees them.
 */
export async function checkMarkers(run: Run, view: View): Promise<void> {
  const structureIndex = view.kind === 'step' ? view.si : run.structure;
  if (structureIndex < 1) return;
  const at = run.key(view);
  for (const marker of run.markers) {
    if (marker.structureIndex !== structureIndex) continue;
    if (marker.framing === true || marker.loose === true) continue;
    for (const { who: viewerWho, page } of run.present) {
      if (view.kind === 'step') {
        const live = liveMarkers(run);
        const seen = await inspectStepCard(page, marker.text, live);
        if (!seen) {
          if (viewerWho === marker.who) {
            noteFailure(
              run,
              'persistence',
              at,
              viewerWho,
              `${markerWhere(marker, view)}: ${run.name(viewerWho)}'s posted note “${marker.text}” is not visible on their page`,
              marker.text,
              { from: previousObservationOf(run, marker, viewerWho) },
            );
          }
          continue;
        }
        checkCardContent(run, marker, view, viewerWho, seen.info, at, false);
        checkCardContract(run, marker, view, viewerWho, seen.info, seen.contract, at);
        observeSize(run, marker, view, viewerWho, page, seen.info, at);
        recordTimeline(run, marker, view, viewerWho, seen.info, seen.image, at);
        continue;
      }
      if (view.kind === 'summary') {
        const live = liveMarkers(run);
        const seen = await inspectSummaryCard(page, marker.text, live);
        if (!seen.textFound) {
          if (viewerWho === marker.who) {
            noteFailure(
              run,
              'persistence',
              at,
              viewerWho,
              `${markerWhere(marker, view)}: ${run.name(viewerWho)}'s posted note “${marker.text}” is missing from the summary screen`,
              marker.text,
              { from: previousObservationOf(run, marker, viewerWho) },
            );
          }
          continue;
        }
        if (seen.any) {
          checkCardContent(run, marker, view, viewerWho, seen.any.info, at, true);
          checkCardContract(run, marker, view, viewerWho, seen.any.info, seen.any.contract, at);
        }
        if (seen.rendered) {
          observeSize(run, marker, view, viewerWho, page, seen.rendered.info, at);
          recordTimeline(run, marker, view, viewerWho, seen.rendered.info, seen.rendered.image, at);
        }
      }
    }
  }
}

export async function markerAtDelete(
  run: Run,
  action: Extract<Action, { kind: 'click' }>,
): Promise<string | undefined> {
  const testid = /^\[data-testid="([^"]+)"\]$/.exec(action.target.selector)?.[1];
  if (testid === undefined || !/(^|-)delete$/.test(testid)) return undefined;
  const markers = liveMarkers(run);
  if (markers.length === 0) return undefined;
  return run
    .page(action.who)
    .evaluate(
      ({ root, selector, nth, wanted }) => {
        const control = document.querySelector(root)?.querySelectorAll(selector)[nth];
        const own = control?.closest('.sticky-note, .note-face');
        if (own !== null && own !== undefined) {
          const text = own.textContent ?? '';
          return wanted.find((marker) => text.includes(marker));
        }
        const strip = control?.closest('.note-strip');
        if (strip === null || strip === undefined) return undefined;
        let box = strip.parentElement;
        for (let up = 0; box !== null && up < 2; up += 1, box = box.parentElement) {
          const face = box.querySelector('.sticky-note, .note-face');
          if (face !== null) {
            const text = face.textContent ?? '';
            return wanted.find((marker) => text.includes(marker));
          }
        }
        return undefined;
      },
      {
        root: ROOTS[action.target.root],
        selector: action.target.selector,
        nth: action.target.nth,
        wanted: markers,
      },
    )
    .catch(() => undefined);
}

/**
 * The owner set a marker card aside through the room's own control: wait for it to leave
 * every present page, then stop expecting it. A delete that leaves the card elsewhere keeps
 * the marker tracked so the persistence check reports it.
 */
export async function retireMarker(run: Run, text: string): Promise<void> {
  const stillShown = async (): Promise<boolean> => {
    for (const { page } of run.present) {
      const found = await page
        .evaluate((marker) => (document.body.textContent ?? '').includes(marker), text)
        .catch(() => false);
      if (found) return true;
    }
    return false;
  };
  const deadline = Date.now() + 2_000;
  while (await stillShown()) {
    if (Date.now() > deadline) return;
    await run.host.waitForTimeout(100);
  }
  const index = run.markers.findIndex((marker) => marker.text === text);
  if (index >= 0) {
    run.markers.splice(index, 1);
    run.notes.push(`retired ${text} at ${run.currentAt}: its owner set the card aside`);
  }
}
