import { readFileSync, writeFileSync } from 'node:fs';

import { expect, test } from '@playwright/test';

import {
  findStructureExample,
  parseExampleVariant,
  runExample,
} from '../packages/examples/src/index.js';
import { STRUCTURES } from '../packages/structures/src/index.js';

/**
 * The dev-only design review gallery. Run against the Vite dev server with `pnpm e2e:gallery`
 * (or `pnpm exec playwright test --config playwright.gallery.config.ts`); the regular e2e
 * suite tests the production build, where `/gallery` correctly answers 404.
 *
 * It opens one structure, waits for the real RoomScreen inside a preview iframe to signal
 * `data-gallery-ready`, checks example content from the Consent Round fixture, drops a pin and
 * a whole-screen note, writes general notes, and exports/reads the feedback markdown download.
 */
test.describe('design review gallery', () => {
  test('renders a real screen frame, drops a pin and exports markdown', async ({ page }) => {
    const screenId = 'consent-round/0.1/participant-phone-light';
    await page.goto('/gallery?s=consent-round&v=participant&d=phone&t=light');

    // The single selected column is the participant's phone in the light theme.
    const preview = page.frameLocator(`iframe[title="${screenId} preview"]`);
    await expect(preview.locator('html')).toHaveAttribute('data-gallery-ready', '', {
      timeout: 30_000,
    });

    // The real RoomScreen is inside the iframe, with content from the example fixture.
    const stage = preview.getByTestId('stage');
    await expect(stage).toBeVisible();
    await expect(stage).toContainText('Compose proposals');
    await expect(stage).toContainText(
      'the referral handoff sheet becomes one page, with the next contact and date at the top.',
    );

    // Pin mode: click inside the preview, fill the pin form and save it.
    await page.getByTestId('pin-mode').check();
    const surface = page.locator(`[data-screen-id="${screenId}"] [data-testid="pin-surface"]`);
    await surface.click({ position: { x: 130, y: 200 } });
    await expect(page.getByTestId('pin-form')).toBeVisible();
    const comment = 'The proposal card clips on the right at this width.';
    await page.getByTestId('pin-comment').fill(comment);
    await page.getByTestId('pin-severity').selectOption('major');
    await page.getByTestId('pin-tag').selectOption('layout');
    await page.getByTestId('pin-save').click();
    await expect(page.getByTestId('pin-form')).toHaveCount(0);
    await expect(page.getByTestId('pin-item')).toHaveCount(1);
    await expect(page.getByTestId('pin-item-comment')).toHaveText(comment);

    // A whole-screen note has no position, and the general notes cover the whole review.
    await page.locator(`[data-screen-id="${screenId}"] [data-testid="screen-pin-add"]`).click();
    const screenComment = 'Too much chrome above the proposals.';
    await page.getByTestId('pin-comment').fill(screenComment);
    await page.getByTestId('pin-tag').selectOption('flow');
    await page.getByTestId('pin-save').click();
    await expect(page.getByTestId('pin-item')).toHaveCount(2);
    const notes = 'Overall the phone screens read well.';
    await page.getByTestId('review-notes').fill(notes);

    // Export: the markdown download carries the screen ID, scheme header and the pin comment.
    const downloadPromise = page.waitForEvent('download', {
      predicate: (download) => download.suggestedFilename().endsWith('.md'),
    });
    await page.getByTestId('export-feedback').click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/^feedback-\d{4}-\d{2}-\d{2}\.md$/);
    const path = await download.path();
    expect(path).not.toBeNull();
    const markdown = readFileSync(path as string, 'utf8');
    expect(markdown).toContain('structureId/step.round/viewer-device-theme');
    expect(markdown).toContain(`### \`${screenId}\``);
    expect(markdown).toContain(comment);
    expect(markdown).toContain('- [major]');
    expect(markdown).toContain(`## General notes\n\n${notes}\n`);
    expect(markdown).toContain(
      `Step 0 · Compose proposals · viewer Devon Brooks (participant) · frame <${new URL(
        `/gallery/frame/${screenId}`,
        page.url(),
      ).toString()}>`,
    );
    // The point pin records the element's box and the board's scroll.
    expect(markdown).toMatch(/\n {2}- element -?\d+,-?\d+ \d+×\d+ · board /);
    expect(markdown).toContain(`- [major] (#2 · whole screen) ${screenComment} — tag: flow`);
  });

  test('renders a builder frame from its scenario draft', async ({ page }) => {
    const screenId = 'builder/one-structure/facilitator-desktop-light';
    await page.goto('/gallery?s=builder%2Fone-structure&d=desktop&t=light');

    await expect(page.getByTestId('builder-one-structure')).toBeVisible();
    const preview = page.frameLocator(`iframe[title="${screenId} preview"]`);
    await expect(preview.locator('html')).toHaveAttribute('data-gallery-ready', '', {
      timeout: 30_000,
    });
    await expect(preview.getByTestId('builder')).toBeVisible();
    await expect(preview.getByTestId('builder-title')).toHaveValue('One structure');
    await expect(preview.getByTestId('builder-entry')).toHaveCount(1);
  });

  test('walks through building a string, each phone frame opened on its move', async ({ page }) => {
    await page.goto('/gallery?s=builder%2Fbuilding&d=phone&t=light');
    await expect(page.getByTestId('builder-building')).toHaveAttribute('aria-current', 'true');
    await expect(page.locator('tbody tr')).toHaveCount(9);

    const frame = async (scenario: string) => {
      const screenId = `builder/${scenario}/facilitator-phone-light`;
      const cell = page.locator(`[data-screen-id="${screenId}"]`);
      await cell.scrollIntoViewIfNeeded();
      const preview = page.frameLocator(`iframe[title="${screenId} preview"]`);
      await expect(preview.locator('html')).toHaveAttribute('data-gallery-ready', '', {
        timeout: 30_000,
      });
      return preview;
    };

    // The picker frames replay the taps: the picker is open, on the rung, and in view.
    const stuck = await frame('build-stuck');
    await expect(stuck.getByTestId('builder-picker')).toBeVisible();
    await expect(stuck.locator('[data-testid="builder-rung"][data-rung="ideas"]')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(stuck.getByTestId('builder-rung-count')).toBeInViewport();

    // The tempo frame opens on the tuned card with its tempo fold open.
    const tempo = await frame('build-tempo');
    const tuned = tempo.locator('[data-testid="builder-entry"][data-structure="1-2-4-all"]');
    await expect(tuned.getByTestId('builder-tempo')).toHaveAttribute('open', '');
    await expect(tuned.getByTestId('builder-entry-title')).toBeInViewport();

    // The finished string reads at a glance, warm-up first.
    const ready = await frame('build-opener');
    await expect(ready.getByTestId('builder-strip-stop')).toHaveText([
      /Impromptu Networking/,
      /1-2-4-All/,
      /15% Solutions/,
    ]);
  });
});

/**
 * The fold check: on a participant screen, the control a participant uses to take part (the
 * first visible `[data-participate]`, `note-input` or `artifact-input`) must be fully inside the
 * viewport and uncovered with the board scrolled to the top. Read-only steps (no such control)
 * are skipped, and a disabled control (a field only someone else may write in) is not a way to
 * take part. Every structure step and round is checked on desktop at 1440×900 (the gallery's
 * desktop) and 1280×800, on tablet at 820×1180 and on phone at 390×844, and the test fails once
 * at the end with every violation listed, with checked/skipped/violation counts per viewport.
 *
 * Phone rule: a phone stacks a board into one long column, so controls repeated down a list or
 * a diagram are reached by scrolling. There the screen passes when either the first control or
 * the participant's own writing field (the first visible control that is a `textarea`, a text
 * `input`, `note-input` or `artifact-input`) is above the fold: one way to take part is in reach
 * and the rest of the column scrolls. With neither in view the first control is reported.
 *
 * Wide rule (DESIGN.md The Dock Rule): from 48rem up nothing docks, so the writing composer sits
 * in flow on the step poster, under the notes it adds to, and a board taller than the screen
 * puts it below the fold. There the screen passes when the first control is above the fold, or
 * when the participant's writing field is on the poster and, scrolled into view, is fully inside
 * the viewport and uncovered (the end of the board is in reach, not under the console).
 *
 * Simple view: the desktop and the tablet are checked a second time with the View sheet's
 * Simple view turned on (`libcon.simple`), where every step is the column view. There the
 * column-view rules apply as on a phone: the phone rule for the fold, and the dock check.
 *
 * Dock check (DESIGN.md The Dock Rule: the column view, or a phone): the writing composer looks
 * the same on every step. On each phone or simple-view screen, the composer holding the
 * participant's writing field, when it
 * sits on the board (not in a nested scroller, which keeps it in flow by design), must be at the
 * board's lower edge with the board scrolled to the top and wear the docked band. A composer
 * drawn inside the poster on one step and floating on the next fails here, even though both
 * pass the fold check.
 */
const PARTICIPATE_SELECTOR =
  '[data-participate], [data-testid="note-input"], [data-testid="artifact-input"]';
/** The writing fields among the controls: on a phone the first of these is the first action. */
const WRITING_SELECTOR =
  'textarea, input:is(:not([type]), [type="text"]), [data-testid="note-input"], [data-testid="artifact-input"]';
const FOLD_VIEWPORTS = [
  { device: 'desktop', width: 1440, height: 900, simple: false },
  { device: 'desktop', width: 1280, height: 800, simple: false },
  { device: 'tablet', width: 820, height: 1180, simple: false },
  { device: 'phone', width: 390, height: 844, simple: false },
  { device: 'desktop', width: 1440, height: 900, simple: true },
  { device: 'tablet', width: 820, height: 1180, simple: true },
] as const;

interface DockViolation {
  readonly screenId: string;
  readonly problem: string;
}

type DockProbe =
  | { readonly kind: 'none' }
  | { readonly kind: 'composer'; readonly gap: number; readonly band: boolean };

interface FoldViolation {
  readonly screenId: string;
  readonly viewport: string;
  readonly control: string;
  readonly rect: { x: number; y: number; width: number; height: number };
  readonly problem: string;
}

type FoldProbe =
  | { readonly kind: 'none' }
  | {
      readonly kind: 'control';
      readonly control: string;
      readonly rect: { x: number; y: number; width: number; height: number };
      readonly outside: boolean;
      readonly covered: readonly string[];
    };

/** `FOLD_ONLY=1-2-4-all,fishbowl` limits the fold check to those structures, for quick reruns. */
const FOLD_ONLY = new Set(
  (process.env['FOLD_ONLY'] ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter((id) => id !== ''),
);

/** `FOLD_DEVICES=phone,tablet` limits the fold check to those devices' viewports. */
/** Which example variant the fold and card checks sweep: `FOLD_VARIANT=full` for a full room. */
const FOLD_VARIANT = parseExampleVariant(process.env['FOLD_VARIANT'] ?? null);
const VARIANT_QUERY = FOLD_VARIANT === 'base' ? '' : `?variant=${FOLD_VARIANT}`;

const FOLD_DEVICES = new Set(
  (process.env['FOLD_DEVICES'] ?? '')
    .split(',')
    .map((device) => device.trim())
    .filter((device) => device !== ''),
);

test.describe('fold check', () => {
  test('participants can take part without scrolling', async ({ page }, testInfo) => {
    const structures =
      FOLD_ONLY.size === 0 ? STRUCTURES : STRUCTURES.filter(({ id }) => FOLD_ONLY.has(id));
    const unknown = [...FOLD_ONLY].filter((id) => !STRUCTURES.some((entry) => entry.id === id));
    expect(unknown, `FOLD_ONLY names unknown structures`).toEqual([]);
    const viewports =
      FOLD_DEVICES.size === 0
        ? FOLD_VIEWPORTS
        : FOLD_VIEWPORTS.filter(({ device }) => FOLD_DEVICES.has(device));
    expect(viewports.length, `FOLD_DEVICES names no known device`).toBeGreaterThan(0);
    const screens = structures.flatMap((structure) => {
      const example = findStructureExample(structure.id);
      if (example === undefined) return [];
      return runExample(example, { variant: FOLD_VARIANT }).map(
        (frame) => `${structure.id}/${frame.stepIndex}.${frame.round}`,
      );
    });
    test.setTimeout(60_000 + screens.length * viewports.length * 8_000);

    const violations: FoldViolation[] = [];
    const dockViolations: DockViolation[] = [];
    const skipped: string[] = [];
    const counts: Record<string, { checked: number; skipped: number; violations: number }> = {};
    for (const viewport of viewports) {
      const size = `${viewport.width}×${viewport.height}${viewport.simple ? ' simple' : ''}`;
      const count = (counts[`${viewport.device} ${size}`] = {
        checked: 0,
        skipped: 0,
        violations: 0,
      });
      // The column view goes with the phone and with Simple view: the same fold and dock rules.
      const column = viewport.device === 'phone' || viewport.simple;
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      // The View sheet's choice lives in this origin's storage and is read before first paint.
      await page.goto('/gallery');
      await page.evaluate((simple) => {
        if (simple) localStorage.setItem('libcon.simple', 'on');
        else localStorage.removeItem('libcon.simple');
      }, viewport.simple);
      for (const frameId of screens) {
        const screenId = `${frameId}/participant-${viewport.device}-light${viewport.simple ? ' (simple view)' : ''}`;
        await page.goto(
          `/gallery/frame/${frameId}/participant-${viewport.device}-light${VARIANT_QUERY}`,
        );
        await expect(page.locator('html')).toHaveAttribute('data-gallery-ready', '', {
          timeout: 30_000,
        });
        const probe = await page.evaluate(
          async ({ selector, writing, orWriting, inFlowWriting }): Promise<FoldProbe> => {
            window.scrollTo(0, 0);
            for (const board of document.querySelectorAll('.stage-board')) board.scrollTop = 0;
            const painted = Promise.withResolvers<void>();
            requestAnimationFrame(() => painted.resolve());
            await painted.promise;

            const controls = [...document.querySelectorAll<HTMLElement>(selector)].filter(
              (element) => {
                const box = element.getBoundingClientRect();
                // A disabled control (a field for someone else to write in) is no way to take part.
                return (
                  !element.matches(':disabled') &&
                  box.width > 0 &&
                  box.height > 0 &&
                  element.checkVisibility({ opacityProperty: true, visibilityProperty: true })
                );
              },
            );
            const first = controls[0];
            if (first === undefined) return { kind: 'none' };

            const describe = (element: Element): string => {
              const testId = element.getAttribute('data-testid');
              const participate = element.getAttribute('data-participate');
              const classes = [...element.classList]
                .filter((name) => !name.startsWith('svelte-'))
                .slice(0, 2);
              return [
                element.tagName.toLowerCase(),
                testId === null ? '' : `[data-testid="${testId}"]`,
                participate === null ? '' : `[data-participate="${participate}"]`,
                classes.length === 0 ? '' : `.${classes.join('.')}`,
              ].join('');
            };

            const check = (control: HTMLElement): FoldProbe & { kind: 'control' } => {
              const box = control.getBoundingClientRect();
              const tolerance = 0.5;
              const outside =
                box.left < -tolerance ||
                box.top < -tolerance ||
                box.right > window.innerWidth + tolerance ||
                box.bottom > window.innerHeight + tolerance;
              // Sample the centre and four corners (inset past rounded borders) inside the viewport.
              // Hit testing follows border-radius, so a pill's corners sit inside its curve.
              const radius = Math.min(
                parseFloat(getComputedStyle(control).borderTopLeftRadius) || 0,
                box.width / 2,
                box.height / 2,
              );
              const inset = Math.min(Math.max(6, radius * 0.3 + 1), box.width / 4, box.height / 4);
              const xs = [box.left + inset, box.left + box.width / 2, box.right - inset];
              const ys = [box.top + inset, box.top + box.height / 2, box.bottom - inset];
              const points = [
                [xs[1], ys[1]],
                [xs[0], ys[0]],
                [xs[2], ys[0]],
                [xs[0], ys[2]],
                [xs[2], ys[2]],
              ] as const;
              const covered = new Set<string>();
              for (const [x, y] of points) {
                if (x === undefined || y === undefined) continue;
                if (x < 0 || y < 0 || x >= window.innerWidth || y >= window.innerHeight) continue;
                const hit = document.elementFromPoint(x, y);
                if (hit !== null && !control.contains(hit)) covered.add(describe(hit));
              }
              return {
                kind: 'control',
                control: describe(control),
                rect: {
                  x: Math.round(box.left),
                  y: Math.round(box.top),
                  width: Math.round(box.width),
                  height: Math.round(box.height),
                },
                outside,
                covered: [...covered],
              };
            };

            const firstProbe = check(first);
            const passes = (probe: FoldProbe & { kind: 'control' }): boolean =>
              !probe.outside && probe.covered.length === 0;
            if ((!orWriting && !inFlowWriting) || passes(firstProbe)) return firstProbe;
            const field = controls.find((element) => element.matches(writing));
            if (field === undefined) return firstProbe;
            if (orWriting) {
              if (field === first) return firstProbe;
              const fieldProbe = check(field);
              return passes(fieldProbe) ? fieldProbe : firstProbe;
            }
            // Wide: the writing field is in flow on the poster; scroll the board to it.
            if (field.closest('[data-testid="step-poster"]') === null) return firstProbe;
            field.scrollIntoView({ block: 'nearest', inline: 'nearest' });
            const scrolled = Promise.withResolvers<void>();
            requestAnimationFrame(() => scrolled.resolve());
            await scrolled.promise;
            const fieldProbe = check(field);
            return passes(fieldProbe) ? fieldProbe : firstProbe;
          },
          {
            selector: PARTICIPATE_SELECTOR,
            writing: WRITING_SELECTOR,
            orWriting: column,
            inFlowWriting: !column,
          },
        );

        if (column) {
          const dock = await page.evaluate(
            ({ writing }): DockProbe => {
              const board = document.querySelector<HTMLElement>('.stage-board');
              if (board === null) return { kind: 'none' };
              // The step's writing composer already floats in the dock row under the board:
              // composers on the board are then per-board ones that stay in flow.
              const dockRow = document.querySelector('.stage-dock');
              const docked = dockRow?.querySelector<HTMLElement>(
                '[data-testid="note-input"], [data-testid="artifact-input"]',
              );
              if (docked && docked.getClientRects().length > 0) return { kind: 'none' };
              const nested = (element: HTMLElement): boolean => {
                for (let node = element.parentElement; node !== null && node !== board;) {
                  const style = getComputedStyle(node);
                  if (/(auto|scroll|hidden|overlay)/.test(style.overflowY + style.overflowX)) {
                    return true;
                  }
                  node = node.parentElement;
                }
                return false;
              };
              // The step's writing composer, chosen as the stage chooses it: the last shared
              // note composer, else the last shared composer. A surface's own writing form
              // (a field writing a note, `data-note-composer`) that is not a shared composer
              // cannot dock, so it is the composer under test when no shared one is shown.
              const shared = [...board.querySelectorAll<HTMLElement>('.board-composer')].filter(
                (element) =>
                  element.getClientRects().length > 0 &&
                  element.checkVisibility({ visibilityProperty: true }) &&
                  !nested(element),
              );
              const bespoke = [...board.querySelectorAll<HTMLElement>(writing)]
                .filter(
                  (element) =>
                    element.hasAttribute('data-note-composer') &&
                    !element.matches(':disabled') &&
                    element.getClientRects().length > 0 &&
                    element.checkVisibility({ visibilityProperty: true }),
                )
                .map((element) => element.closest<HTMLElement>('form'))
                .find(
                  (form): form is HTMLElement =>
                    form !== null && !form.classList.contains('board-composer') && !nested(form),
                );
              const composer =
                shared.filter((element) => element.classList.contains('note-composer')).at(-1) ??
                shared.at(-1) ??
                bespoke;
              if (composer === undefined) return { kind: 'none' };
              const gap =
                board.getBoundingClientRect().bottom - composer.getBoundingClientRect().bottom;
              const band = getComputedStyle(composer).borderImageSource !== 'none';
              return { kind: 'composer', gap: Math.round(gap), band };
            },
            { writing: WRITING_SELECTOR },
          );
          if (dock.kind === 'composer') {
            const problems = [
              ...(dock.gap > 4 ? [`composer sits ${dock.gap}px above the board's lower edge`] : []),
              ...(dock.band ? [] : ['composer has no docked band']),
            ];
            if (problems.length > 0) {
              dockViolations.push({ screenId, problem: problems.join('; ') });
            }
          }
        }

        if (probe.kind === 'none') {
          skipped.push(`${screenId} @ ${size}`);
          count.skipped += 1;
          continue;
        }
        count.checked += 1;
        const problems = [
          ...(probe.outside ? ['not fully inside the viewport'] : []),
          ...(probe.covered.length > 0 ? [`covered by ${probe.covered.join(', ')}`] : []),
        ];
        if (problems.length === 0) continue;
        count.violations += 1;
        violations.push({
          screenId,
          viewport: size,
          control: probe.control,
          rect: probe.rect,
          problem: problems.join('; '),
        });
      }
    }

    const report = violations
      .map(
        (violation) =>
          `- ${violation.screenId} @ ${violation.viewport}: ${violation.control} at ` +
          `${violation.rect.x},${violation.rect.y} ${violation.rect.width}×${violation.rect.height} ` +
          `— ${violation.problem}`,
      )
      .join('\n');
    // On disk as well as attached, so a rerun's report can be read without the HTML reporter.
    const reportPath = testInfo.outputPath('fold-violations.json');
    const checked = Object.values(counts).reduce((sum, count) => sum + count.checked, 0);
    writeFileSync(
      reportPath,
      JSON.stringify({ counts, checked, skipped, violations, dockViolations }, null, 2),
    );
    await testInfo.attach('fold-violations.json', {
      path: reportPath,
      contentType: 'application/json',
    });
    expect(
      violations,
      `${violations.length} fold violation(s) across ${checked} checked screens ` +
        `(${skipped.length} read-only skipped; report at ${reportPath}):\n` +
        `${JSON.stringify(counts)}\n${report}`,
    ).toEqual([]);
    expect(
      dockViolations,
      `${dockViolations.length} column-view composer(s) not docked with the band:\n` +
        dockViolations
          .map((violation) => `- ${violation.screenId}: ${violation.problem}`)
          .join('\n'),
    ).toEqual([]);
  });
});

/**
 * The card check (DESIGN.md The Corner, Face and Columns Rules), on every structure step and
 * round, for the facilitator and the first participant, at the desktop (1440×900) with Simple
 * view off and on, and on the phone:
 *
 * - Corner: every visible set-aside control (a `NoteTear`, `NoteCard`'s tear, an own card's
 *   delete) is inside a card, in its top right corner.
 * - Face: every visible answer row (`.note-strip` with content) is inside a card, never hung
 *   under it.
 * - Columns (desktop only): no list of three or more cards stands one card per row in a
 *   container wide enough for two; and, in Simple view, no two sibling zones (`.prompt-stack`)
 *   stack one under the other on a board wide enough for two zone columns.
 *
 * `FOLD_ONLY` and `FOLD_DEVICES` limit it like the fold check.
 */
const CARD_SELECTOR = [
  '.sticky-note',
  '.note-face',
  '.topic-card',
  '.spec-card',
  '.statement-note',
  '.reckoning-slip',
  '.chain-card',
  '.station-slip',
  '.station-plenary-card',
].join(', ');
const TEAR_SELECTOR =
  'button:is([data-testid="note-tear"], [data-testid="composer-card-delete"], [data-testid$="-tear"], .face-tear, .note-tear)';
const CARD_VIEWPORTS = [
  { device: 'desktop', width: 1440, height: 900, simple: false },
  { device: 'desktop', width: 1440, height: 900, simple: true },
  { device: 'phone', width: 390, height: 844, simple: false },
] as const;

interface CardViolation {
  readonly screenId: string;
  readonly problem: string;
}

test.describe('card check', () => {
  test('card controls sit inside their cards and desktop boards use columns', async ({
    page,
  }, testInfo) => {
    const structures =
      FOLD_ONLY.size === 0 ? STRUCTURES : STRUCTURES.filter(({ id }) => FOLD_ONLY.has(id));
    const viewports =
      FOLD_DEVICES.size === 0
        ? CARD_VIEWPORTS
        : CARD_VIEWPORTS.filter(({ device }) => FOLD_DEVICES.has(device));
    expect(viewports.length, `FOLD_DEVICES names no known device`).toBeGreaterThan(0);
    const screens = structures.flatMap((structure) => {
      const example = findStructureExample(structure.id);
      if (example === undefined) return [];
      return runExample(example, { variant: FOLD_VARIANT }).map(
        (frame) => `${structure.id}/${frame.stepIndex}.${frame.round}`,
      );
    });
    const viewers = ['facilitator', 'participant'] as const;
    test.setTimeout(60_000 + screens.length * viewports.length * viewers.length * 6_000);

    const violations: CardViolation[] = [];
    for (const viewport of viewports) {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await page.goto('/gallery');
      await page.evaluate((simple) => {
        if (simple) localStorage.setItem('libcon.simple', 'on');
        else localStorage.removeItem('libcon.simple');
      }, viewport.simple);
      for (const frameId of screens) {
        for (const viewer of viewers) {
          const screenId = `${frameId}/${viewer}-${viewport.device}-light${viewport.simple ? ' (simple view)' : ''}`;
          await page.goto(
            `/gallery/frame/${frameId}/${viewer}-${viewport.device}-light${VARIANT_QUERY}`,
          );
          await expect(page.locator('html')).toHaveAttribute('data-gallery-ready', '', {
            timeout: 30_000,
          });
          const problems = await page.evaluate(
            ({ card, tear, columns, simple }): string[] => {
              const found: string[] = [];
              const visible = (element: Element): boolean => {
                const box = element.getBoundingClientRect();
                return (
                  box.width > 0 &&
                  box.height > 0 &&
                  element.checkVisibility({ opacityProperty: true, visibilityProperty: true })
                );
              };
              const name = (element: Element): string => {
                const testId = element.getAttribute('data-testid');
                const classes = [...element.classList]
                  .filter((entry) => !entry.startsWith('svelte-'))
                  .slice(0, 2);
                return `${element.tagName.toLowerCase()}${testId === null ? '' : `[data-testid="${testId}"]`}${classes.length === 0 ? '' : `.${classes.join('.')}`}`;
              };
              const text = (element: Element): string =>
                (element.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);

              for (const control of document.querySelectorAll(tear)) {
                if (!visible(control)) continue;
                const face = control.parentElement?.closest(card);
                if (face === null || face === undefined) {
                  found.push(`${name(control)} is outside any card`);
                  continue;
                }
                // Layout offsets, not client rects: a tilted card's rotated box would move the
                // corner by its tilt.
                const own = control as HTMLElement;
                const placedInFace = own.offsetParent === face;
                if (
                  !placedInFace ||
                  own.offsetTop > 12 ||
                  (face as HTMLElement).clientWidth - (own.offsetLeft + own.offsetWidth) > 12
                ) {
                  found.push(
                    `${name(control)} is not in the top right corner of its card "${text(face)}"`,
                  );
                }
              }

              for (const strip of document.querySelectorAll('.note-strip')) {
                if (strip.childElementCount === 0 || !visible(strip)) continue;
                if (strip.closest(card) === null) {
                  found.push(`answer row ${name(strip)} "${text(strip)}" hangs outside its card`);
                }
              }

              if (!columns) return found;
              const containers = new Set<Element>();
              for (const face of document.querySelectorAll(card)) {
                if (!visible(face) || face.closest('.placed, .diagram, .board-tray') !== null) {
                  continue;
                }
                if (face.parentElement !== null) containers.add(face.parentElement);
                const wrapper = face.parentElement;
                if (wrapper?.parentElement && !wrapper.matches('.note-stack')) {
                  containers.add(wrapper.parentElement);
                }
              }
              for (const container of containers) {
                const items = [...container.children].filter(
                  (child) =>
                    visible(child) && (child.matches(card) || child.querySelector(card) !== null),
                );
                if (items.length < 3) continue;
                const boxes = items.map((item) => item.getBoundingClientRect());
                const first = boxes[0];
                if (first === undefined) continue;
                const oneColumn = boxes.every((box) => Math.abs(box.left - first.left) < 2);
                const widest = Math.max(...boxes.map((box) => box.width));
                if (oneColumn && container.clientWidth >= widest * 2 + 12) {
                  found.push(
                    `${items.length} cards one per row in ${name(container)} ` +
                      `(${Math.round(container.clientWidth)}px wide, cards ${Math.round(widest)}px)`,
                  );
                }
              }
              if (!simple) return found;
              const colWidth = parseFloat(
                getComputedStyle(document.documentElement).getPropertyValue('--note-col-w'),
              );
              const parents = new Set<Element>();
              for (const zone of document.querySelectorAll('.prompt-stack')) {
                if (visible(zone) && zone.parentElement !== null) parents.add(zone.parentElement);
              }
              for (const parent of parents) {
                const zones = [...parent.children].filter(
                  (child) => child.matches('.prompt-stack') && visible(child),
                );
                if (zones.length < 2) continue;
                const boxes = zones.map((zone) => zone.getBoundingClientRect());
                const stacked = boxes.every(
                  (box) => Math.abs(box.left - (boxes[0]?.left ?? 0)) < 2,
                );
                const room = Number.isFinite(colWidth) ? colWidth : 320;
                if (stacked && parent.clientWidth >= 2 * (room + 24) + 20) {
                  found.push(
                    `${zones.length} sibling zones stacked in ${name(parent)} ` +
                      `("${zones.map((zone) => text(zone.querySelector('.prompt-card-title') ?? zone).slice(0, 20)).join('", "')}")`,
                  );
                }
              }
              return found;
            },
            {
              card: CARD_SELECTOR,
              tear: TEAR_SELECTOR,
              columns: viewport.device === 'desktop',
              simple: viewport.simple,
            },
          );
          for (const problem of problems) violations.push({ screenId, problem });
        }
      }
    }

    const reportPath = testInfo.outputPath('card-violations.json');
    writeFileSync(reportPath, JSON.stringify(violations, null, 2));
    await testInfo.attach('card-violations.json', {
      path: reportPath,
      contentType: 'application/json',
    });
    expect(
      violations,
      `${violations.length} card violation(s) (report at ${reportPath}):\n` +
        violations.map((violation) => `- ${violation.screenId}: ${violation.problem}`).join('\n'),
    ).toEqual([]);
  });
});
