import { readFileSync, writeFileSync } from 'node:fs';

import { expect, test } from '@playwright/test';

import { findStructureExample, runExample } from '../packages/examples/src/index.js';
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
});

/**
 * The fold check: on a desktop participant screen, the control a participant uses to take part
 * (the first visible `[data-participate]`, `note-input` or `artifact-input`) must be fully
 * inside the viewport and uncovered with the board scrolled to the top. Read-only steps (no such
 * control) are skipped. Every structure step and round is checked at 1440×900 (the gallery's
 * desktop) and 1280×800, and the test fails once at the end with every violation listed.
 */
const PARTICIPATE_SELECTOR =
  '[data-participate], [data-testid="note-input"], [data-testid="artifact-input"]';
const FOLD_VIEWPORTS = [
  { width: 1440, height: 900 },
  { width: 1280, height: 800 },
] as const;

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

test.describe('fold check', () => {
  test('desktop participants can take part without scrolling', async ({ page }, testInfo) => {
    const structures =
      FOLD_ONLY.size === 0 ? STRUCTURES : STRUCTURES.filter(({ id }) => FOLD_ONLY.has(id));
    const unknown = [...FOLD_ONLY].filter((id) => !STRUCTURES.some((entry) => entry.id === id));
    expect(unknown, `FOLD_ONLY names unknown structures`).toEqual([]);
    const screens = structures.flatMap((structure) => {
      const example = findStructureExample(structure.id);
      if (example === undefined) return [];
      return runExample(example).map(
        (frame) => `${structure.id}/${frame.stepIndex}.${frame.round}/participant-desktop-light`,
      );
    });
    test.setTimeout(60_000 + screens.length * FOLD_VIEWPORTS.length * 8_000);

    const violations: FoldViolation[] = [];
    let checked = 0;
    const skipped: string[] = [];
    for (const viewport of FOLD_VIEWPORTS) {
      await page.setViewportSize(viewport);
      for (const screenId of screens) {
        await page.goto(`/gallery/frame/${screenId}`);
        await expect(page.locator('html')).toHaveAttribute('data-gallery-ready', '', {
          timeout: 30_000,
        });
        const probe = await page.evaluate(async (selector): Promise<FoldProbe> => {
          window.scrollTo(0, 0);
          for (const board of document.querySelectorAll('.stage-board')) board.scrollTop = 0;
          const painted = Promise.withResolvers<void>();
          requestAnimationFrame(() => painted.resolve());
          await painted.promise;

          const control = [...document.querySelectorAll<HTMLElement>(selector)].find((element) => {
            const box = element.getBoundingClientRect();
            return (
              box.width > 0 &&
              box.height > 0 &&
              element.checkVisibility({ opacityProperty: true, visibilityProperty: true })
            );
          });
          if (control === undefined) return { kind: 'none' };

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

          const box = control.getBoundingClientRect();
          const tolerance = 0.5;
          const outside =
            box.left < -tolerance ||
            box.top < -tolerance ||
            box.right > window.innerWidth + tolerance ||
            box.bottom > window.innerHeight + tolerance;
          // Sample the centre and four corners (inset past rounded borders) inside the viewport.
          const inset = Math.min(6, box.width / 4, box.height / 4);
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
        }, PARTICIPATE_SELECTOR);

        if (probe.kind === 'none') {
          skipped.push(`${screenId} @ ${viewport.width}×${viewport.height}`);
          continue;
        }
        checked += 1;
        const problems = [
          ...(probe.outside ? ['not fully inside the viewport'] : []),
          ...(probe.covered.length > 0 ? [`covered by ${probe.covered.join(', ')}`] : []),
        ];
        if (problems.length === 0) continue;
        violations.push({
          screenId,
          viewport: `${viewport.width}×${viewport.height}`,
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
    writeFileSync(reportPath, JSON.stringify({ checked, skipped, violations }, null, 2));
    await testInfo.attach('fold-violations.json', {
      path: reportPath,
      contentType: 'application/json',
    });
    expect(
      violations,
      `${violations.length} fold violation(s) across ${checked} checked screens ` +
        `(${skipped.length} read-only skipped; report at ${reportPath}):\n${report}`,
    ).toEqual([]);
  });
});
