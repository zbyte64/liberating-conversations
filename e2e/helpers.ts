import {
  expect,
  type Browser,
  type BrowserContext,
  type BrowserContextOptions,
  type Locator,
  type Page,
} from '@playwright/test';

/**
 * The facilitator console is a pill over the board, collapsed to the timer and Next (catalog
 * §1.4): a test that needs a control in the expanded panel opens it first, the same gesture a
 * facilitator makes. Controls already on the pill are clicked directly.
 */
export async function consoleClick(page: Page, testId: string): Promise<void> {
  const target = page.getByTestId(testId);
  const toggle = page.getByTestId('console-toggle');
  if ((await toggle.count()) > 0 && !(await target.isVisible())) await toggle.click();
  // Next drops presses while a step settles (Console's NEXT_SETTLE_MS): a press made then is
  // a double-tap, so a helper waits the window out before it presses.
  if (testId === 'advance-step') await expect(target).not.toHaveAttribute('data-settling');
  await target.click();
  // A step whose setup is missing asks for a second press: the first opens the confirm, the
  // second advances anyway. Existing walks confirm so they keep moving past the warning.
  if (testId === 'advance-step') {
    const confirm = page.getByTestId('advance-confirm');
    if (await confirm.isVisible().catch(() => false)) await confirm.click();
  }
}

/** Finish the running structure: the Finish button now asks for a second confirming press. */
export async function finishStructure(page: Page): Promise<void> {
  await consoleClick(page, 'finish-structure');
  const confirm = page.getByTestId('finish-confirm');
  await expect(confirm).toBeVisible();
  await confirm.click();
}

/**
 * Ends the running timer from the facilitator's time pill: the pill opens the timer popover,
 * whose End timer button skips the step's timer. The popover is closed again afterwards.
 */
export async function endTimer(page: Page): Promise<void> {
  await page.getByTestId('time-left').click();
  const popover = page.locator('#timer-popover');
  await expect(popover).toBeVisible();
  const end = page.getByTestId('end-timer');
  if ((await end.count()) > 0) await end.click();
  if (await popover.isVisible()) await page.keyboard.press('Escape');
}

export type SheetName = 'chat' | 'lobby' | 'history' | 'instructions' | 'agent' | 'you' | 'view';

/** Opens a room sheet from the rail (or, on a phone, the Controls or name sheet). */
export async function openSheet(page: Page, name: SheetName): Promise<Locator> {
  const sheet = page.getByTestId(`sheet-${name}`);
  if (await sheet.isVisible()) return sheet;
  if (name === 'you') {
    await page.getByTestId('identity-chip').click();
  } else {
    const rail = page.getByTestId(`rail-${name}`);
    if ((await rail.count()) > 0 && (await rail.isVisible())) {
      await rail.click();
    } else if (name === 'agent' || name === 'lobby') {
      // On a phone the dock stays at five glyphs: Agent and Lobby live in Controls.
      const toggle = page.getByTestId('console-toggle');
      if ((await toggle.count()) > 0 && (await toggle.isVisible())) {
        if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
        await expect(page.getByTestId('facilitator-panel')).toBeVisible();
        await page.getByTestId(`panel-${name}`).click();
      } else {
        // A person without Controls reaches Agent or Lobby from the name sheet on a phone.
        await page.getByTestId('identity-chip').click();
        const you = page.getByTestId('sheet-you');
        await expect(you).toBeVisible();
        await you.getByTestId(`you-${name}`).click();
      }
    }
  }
  await expect(sheet).toBeVisible();
  return sheet;
}

/**
 * Expands the facilitator console. Once a session starts the roster and the groups live in
 * its expanded panel, so a test that reads them expands it first.
 */
export async function expandConsole(page: Page): Promise<void> {
  const toggle = page.getByTestId('console-toggle');
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
}

/** Closes the open sheet with Escape, which returns focus to the rail. */
export async function closeSheet(page: Page): Promise<void> {
  await page.keyboard.press('Escape');
}

/**
 * Picks Simple view in the View sheet, as a person does. Under 48rem the room defaults to the
 * column view, where a diagram becomes its zones; a test of the diagram itself on a phone turns
 * the column view off first.
 */
export async function setSimpleView(page: Page, choice: 'on' | 'off'): Promise<void> {
  const sheet = await openSheet(page, 'view');
  await sheet.getByTestId(`view-simple-${choice}`).check();
  await expect(page.locator('html')).toHaveAttribute('data-simple', choice);
  await closeSheet(page);
}

/** A host's room, created from the home page, with the LS builder on its board before Start. */
export async function openHostRoom(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByTestId('home-name').fill('Hosty');
  await page.getByTestId('create-room').click();
  await expect(page.getByTestId('room-id')).toHaveText(/^r[A-Za-z0-9_-]{22}$/);
  await expect(page.getByTestId('builder')).toBeVisible();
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
  const hostContext = await browser.newContext();
  const page = await hostContext.newPage();
  await openHostRoom(page);

  // The host builds the string on the room's board, before Start.
  await page.getByTestId('builder-picker-toggle').click();
  await page.locator(`[data-testid="builder-pick"][data-structure="${structureId}"]`).click();
  await expect(
    page.locator(`[data-testid="builder-entry"][data-structure="${structureId}"]`),
  ).toHaveCount(1);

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
