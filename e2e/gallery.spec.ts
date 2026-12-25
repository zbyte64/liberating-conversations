import { readFileSync } from 'node:fs';

import { expect, test } from '@playwright/test';

/**
 * The dev-only design review gallery. Run against the Vite dev server with `pnpm e2e:gallery`
 * (or `pnpm exec playwright test --config playwright.gallery.config.ts`); the regular e2e
 * suite tests the production build, where `/gallery` correctly answers 404.
 *
 * It opens one structure, waits for the real RoomScreen inside a preview iframe to signal
 * `data-gallery-ready`, checks example content from the Consent Round fixture, drops a pin,
 * and exports/reads the feedback markdown download.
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
