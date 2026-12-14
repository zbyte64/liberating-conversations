import {
  expect,
  type Browser,
  type BrowserContext,
  type BrowserContextOptions,
  type Locator,
  type Page,
} from '@playwright/test';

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

/** A guest page that has opened the room and knocked. */
export interface Joiner {
  readonly page: Page;
  readonly context: BrowserContext;
  readonly logs: readonly string[];
}

export async function knocker(
  browser: Browser,
  invite: string,
  name: string,
  options: BrowserContextOptions = {},
): Promise<Joiner> {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  const logs: string[] = [];
  page.on('console', (message) => logs.push(`${message.type()}: ${message.text()}`));
  page.on('pageerror', (error) => logs.push(`pageerror: ${error.message}`));
  await page.goto(invite);
  await page.getByTestId('display-name').fill(name);
  await page.getByTestId('join-button').click();
  await page.getByTestId('start-button').click();
  await expect(page.getByTestId('lobby-wait')).toBeVisible();
  return { page, context, logs };
}

/** A room whose host has built a one-structure string and admitted the named guests. */
export interface Room {
  readonly page: Page;
  readonly guests: readonly Joiner[];
  readonly close: () => Promise<void>;
}

export async function newRoom(
  browser: Browser,
  structureId: string,
  names: readonly string[],
  guestOptions: BrowserContextOptions = {},
): Promise<Room> {
  // The builder's draft is what the room starts on, so one structure is built there first.
  const hostContext = await browser.newContext();
  const page = await hostContext.newPage();
  await page.goto('/build');
  await page.getByTestId('builder-fresh').click();
  await page.getByTestId('builder-palette').selectOption(structureId);
  await expect(
    page.locator(`[data-testid="builder-entry"][data-structure="${structureId}"]`),
  ).toHaveCount(1);

  await page.goto('/');
  await page.getByTestId('home-name').fill('Hosty');
  await page.getByTestId('create-room').click();
  await expect(page.getByTestId('room-id')).toHaveText(/^r[A-Za-z0-9_-]{22}$/);
  const invite = (await page.getByTestId('invite-url').textContent()) ?? '';
  const guests: Joiner[] = [];
  for (const name of names) guests.push(await knocker(browser, invite, name, guestOptions));
  if (names.length > 0) await expect(page.getByTestId('knock')).toHaveCount(names.length);
  for (const name of names) {
    await page
      .getByTestId('lobby-list')
      .getByRole('listitem')
      .filter({ hasText: name })
      .getByTestId('admit')
      .click();
  }
  for (const [index, guest] of guests.entries()) {
    await expect(guest.page.getByTestId('own-name')).toHaveText(names[index] as string);
  }
  await expect(page.getByTestId('flow-not-started')).toBeVisible();
  return {
    page,
    guests,
    close: async () => {
      for (const guest of guests) await guest.context.close();
      await hostContext.close();
    },
  };
}

/** The centre of a laid-out element, in page pixels. */
export async function centreOf(locator: Locator): Promise<{ x: number; y: number }> {
  const box = await locator.boundingBox();
  if (!box) throw new Error('the element must be laid out');
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

export async function writeNote(page: Page, text: string): Promise<void> {
  await page.getByTestId('note-input').fill(text);
  await page.getByTestId('note-input').press('Enter');
}

export async function advanceTo(room: Room, title: string): Promise<void> {
  await consoleClick(room.page, 'advance-step');
  await expect(room.page.getByTestId('step-title')).toHaveText(title);
}
