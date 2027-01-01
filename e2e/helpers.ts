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

/**
 * Every eligible person agrees the frame (ADR 0058), so the session's first structure starts.
 * Agents in a people room never answer it; pass only the people's pages.
 */
export async function agreeFrame(pages: readonly Page[]): Promise<void> {
  for (const page of pages) {
    await page.getByTestId('frame-answer-agree').click({ timeout: 30_000 });
  }
  for (const page of pages) {
    await expect(page.getByTestId('frame-panel')).toHaveCount(0, { timeout: 30_000 });
  }
}

/** A host's room, created from the home page, with the LS builder on its board before Start. */
export async function openHostRoom(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByTestId('home-name').fill('Hosty');
  await page.getByTestId('create-room').click();
  // Opening a room meets the relay: with many browsers at once that can take longer than a click.
  await expect(page.getByTestId('room-id')).toHaveText(/^r[A-Za-z0-9_-]{22}$/, {
    timeout: 20_000,
  });
  await expect(page.getByTestId('builder')).toBeVisible();
}

/** A page in its own browser context, with everything it logged, for failure messages. */
export interface Joiner {
  readonly page: Page;
  readonly context: BrowserContext;
  readonly logs: readonly string[];
}

async function loggedPage(browser: Browser, options: BrowserContextOptions): Promise<Joiner> {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  const logs: string[] = [];
  page.on('console', (message) => logs.push(`${message.type()}: ${message.text()}`));
  page.on('pageerror', (error) => logs.push(`pageerror: ${error.message}`));
  return { page, context, logs };
}

/** The room's host, with the invite link the guests open. */
export interface Host extends Joiner {
  readonly invite: string;
}

/**
 * A room created from the home page as Hosty, in a fresh context. `onPage` runs before the
 * first navigation, for listeners that must see the room's first socket (`watch`, net traces).
 */
export async function hostRoom(
  browser: Browser,
  options: { readonly onPage?: (page: Page) => void } = {},
): Promise<Host> {
  const host = await loggedPage(browser, {});
  options.onPage?.(host.page);
  await openHostRoom(host.page);
  const invite = (await host.page.getByTestId('invite-url').textContent()) ?? '';
  await expect(host.page.getByTestId('own-name')).toHaveText('Hosty');
  return { ...host, invite };
}

/** A guest page that has opened the invite link and knocked; it waits at the door. */
export async function knocker(
  browser: Browser,
  invite: string,
  name: string,
  options: BrowserContextOptions = {},
): Promise<Joiner> {
  const guest = await loggedPage(browser, options);
  await guest.page.goto(invite);
  await guest.page.getByTestId('display-name').fill(name);
  await guest.page.getByTestId('start-button').click();
  // A door run by a guest standing in for an away owner can take a while to answer.
  await expect(guest.page.getByTestId('lobby-wait')).toBeVisible({ timeout: 20_000 });
  return guest;
}

/**
 * Admits the named knock from the lobby list (the Lobby sheet once a session runs), granting
 * any extra `scopes` first. Several people may be waiting, so the row is picked by name.
 */
export async function admit(
  page: Page,
  name: string,
  scopes: readonly string[] = [],
): Promise<void> {
  if (await page.getByTestId('rail-lobby').count()) await openSheet(page, 'lobby');
  const row = page.getByTestId('lobby-list').getByRole('listitem').filter({ hasText: name });
  for (const scope of scopes) {
    await row.locator(`[data-testid="knock-scope-toggle"][data-cap="${scope}"]`).check();
  }
  await row.getByTestId('admit').click();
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
  const host = await hostRoom(browser);
  const { page, invite } = host;

  // The host builds the string on the room's board, before Start.
  await page.getByTestId('builder-picker-toggle').click();
  await page.locator(`[data-testid="builder-pick"][data-structure="${structureId}"]`).click();
  await expect(
    page.locator(`[data-testid="builder-entry"][data-structure="${structureId}"]`),
  ).toHaveCount(1);

  const guests: Joiner[] = [];
  for (const name of names) guests.push(await knocker(browser, invite, name, guestOptions));
  if (names.length > 0) await expect(page.getByTestId('knock')).toHaveCount(names.length);
  for (const name of names) await admit(page, name);
  for (const [index, guest] of guests.entries()) {
    await expect(guest.page.getByTestId('own-name')).toHaveText(names[index] as string);
  }
  await expect(page.getByTestId('flow-not-started')).toBeVisible();
  return {
    page,
    guests,
    close: async () => {
      for (const guest of guests) await guest.context.close();
      await host.context.close();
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

/** Posts a note card through the step's first composer and sees it on the poster's own board. */
export async function postNote(page: Page, text: string): Promise<void> {
  await page.getByTestId('note-input').first().fill(text);
  await page.getByTestId('note-input').first().press('Enter');
  await expect(page.locator('[data-testid="note-card"]').filter({ hasText: text })).toHaveCount(1);
}

/** The page's horizontal extent, for "no horizontal overflow at this width". */
export async function scrollWidth(page: Page): Promise<number> {
  return page.evaluate(() => document.documentElement.scrollWidth);
}

export async function advanceTo(room: Room, title: string): Promise<void> {
  await consoleClick(room.page, 'advance-step');
  await expect(room.page.getByTestId('step-title')).toHaveText(title);
}
