import { expect, test, type Browser, type Page } from '@playwright/test';

import {
  admit,
  advanceTo,
  agreeFrame,
  finishStructure,
  hostRoom,
  knocker,
  openSheet,
  type Joiner,
  type Room,
} from './helpers';

/**
 * The public catalogue end to end (ADR 0072): a group agrees `visibility: listed` and
 * `joinRule: knock` through Consent Round charter cards, appears on `/groups` once the
 * listing panel's Turnstile check publishes it, a stranger asks to join through `/groups` and
 * lands in the ordinary lobby, is admitted, and a later `hidden` decision withdraws the listing.
 */

interface CharterProposal {
  readonly text: string;
  readonly field: 'name' | 'aim' | 'languages' | 'size' | 'joinRule' | 'visibility';
  readonly value: string;
}

async function proposeCharter(page: Page, proposal: CharterProposal): Promise<void> {
  const input = page.getByTestId('note-input').first();
  await input.fill(proposal.text);
  const toggle = page.getByTestId('proposal-charter-toggle');
  await toggle.check();
  const field = page.getByTestId('proposal-charter-field');
  await field.selectOption(proposal.field);
  switch (proposal.field) {
    case 'name':
      await page.getByTestId('proposal-charter-name').fill(proposal.value);
      break;
    case 'aim':
      await page.getByTestId('proposal-charter-aim').fill(proposal.value);
      break;
    case 'languages':
      await page.getByTestId('proposal-charter-languages').fill(proposal.value);
      break;
    case 'size':
      await page.getByTestId('proposal-charter-size').fill(proposal.value);
      break;
    case 'joinRule':
      await page.getByTestId('proposal-charter-join-rule').selectOption(proposal.value);
      break;
    case 'visibility':
      await page.getByTestId('proposal-charter-visibility').selectOption(proposal.value);
      break;
  }
  await page.getByTestId('save-note').click();
  await expect(input).toHaveValue('');
}

/** Everyone eligible agrees every proposal on the Consent Round verdict board. */
async function agreeAllProposals(pages: readonly Page[]): Promise<void> {
  for (const page of pages) {
    const cards = page.getByTestId('verdict-card');
    const count = await cards.count();
    expect(count).toBeGreaterThan(0);
    for (let index = 0; index < count; index += 1) {
      await cards.nth(index).locator('[data-testid="verdict-option"][data-option="agree"]').click();
    }
  }
}

/** A bare room handle for `advanceTo`, whose guests are not needed once admitted. */
function roomOf(page: Page): Room {
  return { page, guests: [], close: async () => {} };
}

test('a listed knock group appears on /groups, admits a stranger, and disappears when hidden', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const host = await hostRoom(browser);
  const hostPage = host.page;
  const { invite } = host;
  const ada = await knocker(browser, invite, 'Ada');
  await admit(hostPage, 'Ada');
  await expect(ada.page.getByTestId('own-name')).toHaveText('Ada');
  let stranger: Joiner | null = null;
  let observerContext: Awaited<ReturnType<typeof browser.newContext>> | null = null;
  try {
    // Two Consent Rounds: the first lists the group, the second later hides it.
    await hostPage.getByTestId('builder-picker-toggle').click();
    for (let index = 0; index < 2; index += 1) {
      await hostPage
        .locator('[data-testid="builder-pick"][data-structure="consent-round"]')
        .click();
      await expect(hostPage.getByTestId('builder-entry')).toHaveCount(index + 1);
    }

    await hostPage.getByTestId('start-session').click();
    await agreeFrame([hostPage, ada.page]);

    // --- First Consent Round: name, aim, languages, size, knock join rule and listed visibility.
    const proposals: readonly CharterProposal[] = [
      { text: 'the group is called Garden Circle', field: 'name', value: 'Garden Circle' },
      {
        text: 'we grow food together in the shared garden',
        field: 'aim',
        value: 'Grow food together in the shared garden.',
      },
      { text: 'we work in English and French', field: 'languages', value: 'en, fr' },
      { text: 'the group holds at most twelve people', field: 'size', value: '12' },
      { text: 'anyone with the knock link may ask to join', field: 'joinRule', value: 'knock' },
      { text: 'our group is listed publicly', field: 'visibility', value: 'listed' },
    ];
    await expect(hostPage.getByTestId('step-title')).toHaveText('Compose proposals');
    for (const proposal of proposals) await proposeCharter(hostPage, proposal);
    await advanceTo(roomOf(hostPage), 'Clarifying questions');
    await advanceTo(roomOf(hostPage), 'Quick reactions');
    await advanceTo(roomOf(hostPage), 'Consent round');
    await agreeAllProposals([hostPage, ada.page]);
    await advanceTo(roomOf(hostPage), 'Resolve objections');
    await advanceTo(roomOf(hostPage), 'Re-consent amended proposals');
    await advanceTo(roomOf(hostPage), 'Record decisions');

    // The listing panel in the Lobby sheet publishes after the always-pass Turnstile check.
    const lobby = await openSheet(hostPage, 'lobby');
    await expect(lobby.getByTestId('catalogue-panel')).toBeVisible();
    await expect(lobby.getByTestId('catalogue-entry-name')).toHaveText('Garden Circle', {
      timeout: 30_000,
    });
    await expect(lobby.getByTestId('catalogue-entry-aim')).toContainText('Grow food together');
    await expect(lobby.getByTestId('catalogue-entry-members')).toContainText('2 of 12 members');
    await expect(lobby.getByTestId('catalogue-operators-note')).toBeVisible();

    // --- A stranger finds the group on /groups, asks to join, and lands in the lobby.
    if (!stranger) stranger = await knockerFromCatalogue(browser);
    await stranger.page.goto('/groups');
    const entry = stranger.page.getByTestId('group-entry').filter({ hasText: 'Garden Circle' });
    await expect(entry).toHaveCount(1);
    await expect(entry.getByTestId('group-aim')).toContainText('Grow food together');
    await expect(entry.getByTestId('group-languages')).toContainText('en, fr');
    await entry.getByTestId('group-ask-join').click();
    await expect(stranger.page).toHaveURL(/#n=/, { timeout: 30_000 });
    expect(new URL(stranger.page.url()).hash).toContain('#n=');
    await stranger.page.getByTestId('display-name').fill('Stranger');
    await stranger.page.getByTestId('start-button').click();
    await expect(stranger.page.getByTestId('lobby-wait')).toBeVisible({ timeout: 30_000 });
    await admit(hostPage, 'Stranger');
    await expect(stranger.page.getByTestId('own-name')).toHaveText('Stranger', {
      timeout: 30_000,
    });
    await hostPage.keyboard.press('Escape');

    // --- Second Consent Round: the group decides hidden; the listing disappears.
    await finishStructure(hostPage);
    await expect(hostPage.getByTestId('summary-screen')).toBeVisible();
    await hostPage.getByTestId('next-structure').click();
    await expect(hostPage.getByTestId('flow-structure')).toHaveText('Consent Round');
    await expect(hostPage.getByTestId('step-title')).toHaveText('Compose proposals');
    await proposeCharter(hostPage, {
      text: 'our group is hidden from the public catalogue',
      field: 'visibility',
      value: 'hidden',
    });
    await advanceTo(roomOf(hostPage), 'Clarifying questions');
    await advanceTo(roomOf(hostPage), 'Quick reactions');
    await advanceTo(roomOf(hostPage), 'Consent round');
    await agreeAllProposals([hostPage, ada.page, stranger.page]);
    await advanceTo(roomOf(hostPage), 'Resolve objections');
    await advanceTo(roomOf(hostPage), 'Re-consent amended proposals');
    await advanceTo(roomOf(hostPage), 'Record decisions');
    const lobbyAgain = await openSheet(hostPage, 'lobby');
    await expect(lobbyAgain.getByTestId('catalogue-hidden')).toBeVisible({ timeout: 30_000 });

    // A fresh visitor sees no Garden Circle listing any more.
    observerContext = await browser.newContext();
    const observer = await observerContext.newPage();
    await observer.goto('/groups');
    await expect(observer.getByTestId('groups-empty')).toBeVisible();
    await expect(
      observer.getByTestId('group-entry').filter({ hasText: 'Garden Circle' }),
    ).toHaveCount(0);
  } finally {
    if (stranger) await stranger.context.close();
    if (observerContext) await observerContext.close();
    await ada.context.close();
    await host.context.close();
  }
});

test('Create a public group opens the builder on the public founding string', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('home-name').fill('Hosty');
  await page.getByTestId('create-public-group').click();
  await expect(page.getByTestId('room-id')).toHaveText(/^r[A-Za-z0-9_-]{22}$/);
  await expect(page.getByTestId('builder-title')).toHaveValue('Found a public group');
  await expect(page.getByTestId('builder-entry')).toHaveCount(6);
  await expect(page.getByTestId('builder-status')).toContainText(
    'Started from “Found a public group”',
  );
});

test('Create a public group shows an error when the browser blocks local storage', async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      get() {
        throw new DOMException('blocked', 'SecurityError');
      },
    });
  });
  await page.goto('/');
  await page.getByTestId('create-public-group').click();
  await expect(page.getByTestId('create-error')).toBeVisible();
  await expect(page.getByTestId('create-error')).toContainText('does not allow local storage');
  await expect(page).toHaveURL(/\/$/);
});

/** A fresh browser context that will arrive through /groups rather than an invite link. */
async function knockerFromCatalogue(browser: Browser): Promise<Joiner> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto('/groups');
  return { context, page, logs: [] };
}
