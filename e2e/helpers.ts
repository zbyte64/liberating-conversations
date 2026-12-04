import type { Page } from '@playwright/test';

/**
 * The facilitator console is a drawer during a surface step (the clutter budget, catalog
 * §1.4): collapsed to its summary so a participant's screen stays the board. A test that
 * drives the room opens it first — the same gesture a facilitator makes.
 */
export async function consoleClick(page: Page, testId: string): Promise<void> {
  const console = page.getByTestId('facilitator-console');
  if ((await console.count()) > 0) {
    const open = await console.evaluate((node) => (node as HTMLDetailsElement).open);
    if (!open) await console.locator('summary').click();
  }
  await page.getByTestId(testId).click();
}
