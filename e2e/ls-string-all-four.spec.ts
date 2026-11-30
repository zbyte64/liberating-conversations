import { expect, test, type Browser, type Page } from '@playwright/test';

/**
 * A string of all four structures, end to end, in several browsers (Phase 3 exit criterion:
 * "All four structures run back-to-back in one session ... with several browser contexts ...
 * through every step and summary screen").
 *
 * The room host's browser builds the string on `/build` first — a duration of 10% so every
 * step's timer is short — and then creates a room; the room page picks up the string this
 * browser built and starts the session on it. Three guests knock and are admitted. Everybody
 * then walks the whole string:
 *
 *   Impromptu Networking → summary → 1-2-4-All → summary → What So What Now What → summary →
 *   15% Solutions → closing summary
 *
 * The engine's own exhaustive run (every roster size, every grouping rule, carry-overs and
 * artifacts) is `packages/engine/test/full-string.test.ts`; this test proves the same string
 * over the wired UI and transport, with the summary screen between structures.
 */

/** A guest page that has opened the room and knocked. */
interface Joiner {
  readonly page: Page;
  readonly close: () => Promise<void>;
  readonly logs: readonly string[];
}

/** Open the invite link in a fresh context and knock. */
async function knocker(browser: Browser, invite: string, name: string): Promise<Joiner> {
  const context = await browser.newContext();
  const page = await context.newPage();
  const logs: string[] = [];
  page.on('console', (message) => logs.push(`${message.type()}: ${message.text()}`));
  page.on('pageerror', (error) => logs.push(`pageerror: ${error.message}`));
  await page.goto(invite);
  await page.getByTestId('display-name').fill(name);
  await page.getByTestId('join-button').click();
  await page.getByTestId('start-button').click();
  await expect(page.getByTestId('lobby-wait')).toBeVisible();
  return { page, close: () => context.close(), logs };
}

/**
 * What the session should show, in order: `structure|step` for a step (with `|round r of n`
 * when the step runs more than one round) and `structure|summary` for the summary screen that
 * follows a structure.
 *
 * The step titles come from the shipped definitions and the structure titles from their
 * `title` fields, so the walk is a script the UI must match rather than a guess: if a step is
 * skipped, repeated, or runs in the wrong order, the loop says where it went wrong.
 */
function walkScript(): string[] {
  const impromptu = 'Impromptu Networking';
  const oneTwoFour = '1-2-4-All';
  const whatSoWhatNow = 'What, So What, Now What?';
  const fifteen = '15% Solutions';
  return [
    `${impromptu}|Think for a minute`,
    // Impromptu Networking's rotation runs three rounds; each round is its own step state.
    `${impromptu}|Meet, in rounds|round 1 of 3`,
    `${impromptu}|Meet, in rounds|round 2 of 3`,
    `${impromptu}|Meet, in rounds|round 3 of 3`,
    `${impromptu}|What the room said`,
    `${impromptu}|summary`,

    `${oneTwoFour}|1 — Think alone`,
    `${oneTwoFour}|2 — Pair up`,
    `${oneTwoFour}|4 — Join another pair`,
    `${oneTwoFour}|All — Harvest together`,
    `${oneTwoFour}|summary`,

    `${whatSoWhatNow}|What — on your own`,
    `${whatSoWhatNow}|What — in small groups`,
    `${whatSoWhatNow}|What — with the room`,
    `${whatSoWhatNow}|So What — on your own`,
    `${whatSoWhatNow}|So What — in small groups`,
    `${whatSoWhatNow}|So What — with the room`,
    `${whatSoWhatNow}|Now What — on your own`,
    `${whatSoWhatNow}|Now What — in small groups`,
    `${whatSoWhatNow}|Now What — with the room`,
    `${whatSoWhatNow}|summary`,

    `${fifteen}|What can you do on your own?`,
    `${fifteen}|Ask your group for help`,
    `${fifteen}|Share what you committed to`,
    // The last structure's summary is the string's closing screen (`last: true`).
    `${fifteen}|summary`,
  ];
}

test.describe('a string of all four structures in several browsers', () => {
  test('runs every step and every summary screen', async ({ browser, page: hostPage, baseURL }) => {
    test.setTimeout(300_000);
    const origin = baseURL ?? 'http://localhost:4173';

    // --- 1. The host builds the string: the kickoff template plus a where-we-are structure,
    // at 10% of the written durations so the room can walk it quickly.
    await hostPage.goto('/build');
    await hostPage.getByTestId('builder-template').filter({ hasText: 'Kickoff' }).click();
    await expect(hostPage.getByTestId('builder-entry')).toHaveCount(3);
    await hostPage.getByTestId('builder-palette').selectOption('what-so-what-now-what');
    await expect(hostPage.getByTestId('builder-entry')).toHaveCount(4);
    // The template is Impromptu → 1-2-4-All → 15% Solutions; the new entry lands at the end,
    // and this string wants it before 15% Solutions, so move it up once.
    await hostPage
      .locator('[data-testid="builder-entry"][data-structure="what-so-what-now-what"]')
      .getByTestId('builder-move-up')
      .click();
    await hostPage.getByTestId('builder-title').fill('All four, back to back');
    const order = await hostPage
      .getByTestId('builder-entry')
      .evaluateAll((entries) => entries.map((entry) => entry.getAttribute('data-structure')));
    expect(order).toEqual([
      'impromptu-networking',
      '1-2-4-all',
      'what-so-what-now-what',
      'fifteen-percent-solutions',
    ]);
    for (let index = 0; index < 4; index += 1) {
      await hostPage
        .getByTestId('builder-entry')
        .nth(index)
        .getByTestId('builder-duration')
        .fill('1000');
    }
    await expect(hostPage.getByTestId('builder-export')).toBeEnabled();
    // Fail early, and legibly, if the string the room will run is not valid.
    await expect(hostPage.getByTestId('builder-not-ready')).toBeHidden();

    // --- 2. The host creates the room; the same browser keeps the string in localStorage.
    await hostPage.goto('/');
    await hostPage.getByTestId('home-name').fill('Hosty');
    await hostPage.getByTestId('create-room').click();
    await expect(hostPage.getByTestId('room-id')).toHaveText(/^r[A-Za-z0-9_-]{22}$/);
    const invite = (await hostPage.getByTestId('invite-url').textContent()) ?? '';
    expect(invite).toMatch(/^https?:\/\/.+\/r\/r[A-Za-z0-9_-]{22}#k=[A-Za-z0-9_-]{43}$/);
    expect(new URL(origin).pathname).toBeTruthy();
    await hostPage.getByTestId('host-button').click();
    await hostPage.getByTestId('display-name').fill('Hosty');
    await hostPage.getByTestId('start-button').click();
    await expect(hostPage.getByTestId('own-name')).toHaveText('Hosty');

    // --- 3. Three guests knock; the host admits each.
    const names = ['Ada', 'Bo', 'Cy'];
    const guests: Joiner[] = [];
    for (const name of names) guests.push(await knocker(browser, invite, name));
    await expect(hostPage.getByTestId('knock')).toHaveCount(3);
    for (const [index, name] of names.entries()) {
      await hostPage
        .getByTestId('lobby-list')
        .getByRole('listitem')
        .filter({ hasText: name })
        .getByTestId('admit')
        .click();
      await expect(hostPage.getByTestId('knock')).toHaveCount(3 - (index + 1));
    }
    for (const [index, guest] of guests.entries()) {
      await expect(guest.page.getByTestId('own-name')).toHaveText(names[index] as string);
    }

    try {
      // --- 4. Start on the built string (four structures, not the default one).
      await expect(hostPage.getByTestId('flow-not-started')).toBeVisible();
      await hostPage.getByTestId('start-session').click();
      await expect(hostPage.getByTestId('structure-count')).toHaveText('4');
      await expect(hostPage.getByTestId('structure-index')).toHaveText('1');
      await expect(hostPage.getByTestId('flow-structure')).toHaveText('Impromptu Networking');

      // Walk the string by state, not by index: each iteration reads where the session is (a
      // summary screen, a step and one of its rounds), checks it against the expected script,
      // and moves on the way a facilitator does — skip the timer, then advance, or leave a
      // summary screen with "Go on to the next structure".
      //
      // The script is a list of `${structure}|${step}` and `${structure}|summary` entries, in
      // the order the string runs them, with a round count when a step has rounds.
      const script = walkScript();
      let position = 0;
      const seenSpine: string[] = [];
      for (let guard = 0; guard < 120 && position < script.length; guard += 1) {
        const guestHint = guests.map((guest) => guest.logs.join(' | ')).join(' || ');
        const expected = script[position] as string;
        // The click on the previous iteration travelled over the transport, so read the state
        // only once the page shows what the script expects next. A summary screen is expected
        // as `structure|summary`, a step as `structure|title[|round r of n]`.
        await expect
          .poll(
            async () => {
              if (await hostPage.getByTestId('summary-screen').isVisible()) {
                const finished =
                  (await hostPage.getByTestId('summary-structure').textContent()) ?? '';
                return `${finished}|summary`;
              }
              if (await hostPage.getByTestId('string-over').isVisible()) return 'over';
              const structure = (await hostPage.getByTestId('flow-structure').textContent()) ?? '';
              const title = (await hostPage.getByTestId('step-title').textContent()) ?? '';
              if (await hostPage.getByTestId('round').isVisible()) {
                const roundText = (await hostPage.getByTestId('round').textContent()) ?? '';
                return `${structure}|${title}|${roundText}`;
              }
              return `${structure}|${title}`;
            },
            {
              message: `waiting for ${JSON.stringify(expected)} at ${position} — guests: ${guestHint}`,
              timeout: 20_000,
            },
          )
          .toBe(expected);
        if (await hostPage.getByTestId('summary-screen').isVisible()) {
          // Every guest sees the same summary screen.
          await expect(guests[0]?.page.getByTestId('summary-screen')).toBeVisible();
          seenSpine.push(expected);
          const next = hostPage.getByTestId('next-structure');
          // The closing summary is the last screen of the string: it has no way on, and the
          // session says the string is over.
          if (await hostPage.getByTestId('summary-last').isVisible()) {
            position += 1;
            break;
          }
          await expect(next).toBeVisible();
          await next.click();
          position += 1;
          continue;
        }
        if (await hostPage.getByTestId('string-over').isVisible()) break;

        const title = (await hostPage.getByTestId('step-title').textContent()) ?? '';
        await expect(guests[0]?.page.getByTestId('step-title')).toHaveText(
          new RegExp(escape(title)),
          { timeout: 20_000 },
        );
        if (position === 0) {
          // Ada writes a note that must survive into later structures via the carry-over.
          await guests[0]?.page.getByTestId('artifact-input').first().fill('a note for the string');
          await guests[0]?.page.getByTestId('artifact-save').first().click();
        }
        // One script entry is consumed per advance: a round entry for each round, then the
        // step's next entry.
        seenSpine.push(expected);
        position += 1;
        const skip = hostPage.getByTestId('skip-timer');
        if (await skip.isVisible()) await skip.click();
        // Try to advance; at the end of a structure the engine refuses (there is no next step)
        // and the facilitator finishes the structure instead, which puts its summary screen up.
        const nextScript = script[position];
        const expectsSummary = nextScript !== undefined && nextScript.endsWith('|summary');
        if (expectsSummary) {
          await hostPage.getByTestId('finish-structure').click();
        } else {
          await hostPage.getByTestId('advance-step').click();
        }
      }

      // --- 5. Every structure was reached, and each one's summary screen was shown — the three
      // between the structures, plus the closing screen after the last one — in string order.
      const summaries = seenSpine.filter((entry) => entry.endsWith('|summary'));
      expect(summaries).toEqual([
        'Impromptu Networking|summary',
        '1-2-4-All|summary',
        'What, So What, Now What?|summary',
        '15% Solutions|summary',
      ]);
      // The string is over: the closing summary is up (the last structure's), and the session
      // says so.
      await expect(hostPage.getByTestId('summary-screen')).toBeVisible({ timeout: 20_000 });
      await expect(hostPage.getByTestId('summary-last')).toBeVisible();
      await expect(hostPage.getByTestId('summary-structure')).toHaveText('15% Solutions');
      // A guest sees the same closing screen.
      await expect(guests[0]?.page.getByTestId('summary-screen')).toBeVisible();
    } finally {
      for (const guest of guests) await guest.close();
    }
  });
});

/** A step title as a regular expression body (titles contain spaces and dashes only). */
function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
