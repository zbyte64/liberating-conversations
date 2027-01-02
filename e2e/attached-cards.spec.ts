import { expect, test, type Page } from '@playwright/test';

import { agreeFrame, consoleClick, finishStructure, openHostRoom } from './helpers';

const OPTIONS = {
  id: 'options',
  kind: { kind: 'notes' },
  multiple: true,
  label: 'Option',
} as const;
const TESTS = {
  id: 'tests',
  kind: { kind: 'notes', attachTo: 'options' },
  multiple: true,
  label: 'First test',
} as const;
const STEP = {
  grouping: { kind: 'all' },
  durationMs: 60_000,
  rounds: 1,
  timer: { pausable: true, extendable: true, skippable: true },
  visibility: 'all',
} as const;

/** Options, one test hung on each, then dots on the tests: every card of the vote hangs on one. */
const DEFINITION = {
  id: 'x-e2e-hang',
  title: 'E2E Hanging cards',
  summary: 'A small custom structure that votes on cards hung on other cards.',
  attribution: { authors: 'Ada' },
  invitation: 'What could make each option worthless?',
  steps: [
    { ...STEP, id: 'options', title: 'Options', prompt: 'Write an option.', artifacts: [OPTIONS] },
    {
      ...STEP,
      id: 'tests',
      title: 'Tests',
      prompt: 'Hang a test on an option.',
      artifacts: [
        { ...OPTIONS, carry: 'group', readOnly: true },
        { ...TESTS, held: true, reveal: 'step-end' },
      ],
    },
    {
      ...STEP,
      id: 'dots',
      title: 'Dots',
      prompt: 'Dot the tests worth doing first.',
      artifacts: [
        { ...OPTIONS, carry: 'group', readOnly: true },
        { ...TESTS, carry: 'group', readOnly: true },
        { id: 'picks', kind: { kind: 'votes', of: 'tests', allocation: 2 }, label: 'First' },
      ],
    },
    {
      ...STEP,
      id: 'read',
      title: 'Read',
      prompt: 'Read the tests with the most dots.',
      artifacts: [
        { ...OPTIONS, carry: 'group', readOnly: true },
        { ...TESTS, carry: 'group', readOnly: true },
      ],
    },
  ],
};

const STRING_FILE = {
  string: {
    id: 'hang-e2e',
    title: 'Hanging cards e2e',
    summary: 'One custom structure, then next steps.',
    invitation: 'What could make each option worthless?',
    steps: [
      { structureId: 'x-e2e-hang', run: 'full', carryOver: [] },
      { structureId: 'next-step', run: 'full', carryOver: [] },
    ],
    structures: [DEFINITION],
  },
};

async function next(page: Page, title: string): Promise<void> {
  await consoleClick(page, 'advance-step');
  await expect(page.getByTestId('step-title')).toHaveText(title);
}

test('cards hung on other cards can be voted on, and a date in a next step is offered', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await openHostRoom(page);
  await page.getByTestId('builder-import-file').setInputFiles({
    name: 'hang.ls-string.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(STRING_FILE)),
  });
  await expect(page.getByTestId('builder-import-input')).toHaveValue(/x-e2e-hang/);
  await page.getByTestId('builder-import').click();
  await expect(page.getByTestId('builder-entry')).toHaveCount(2);
  await page.getByTestId('start-session').click();
  await agreeFrame([page]);

  await expect(page.getByTestId('step-title')).toHaveText('Options');
  const long = Array.from({ length: 12 }, () => 'one more reason to do this').join(', ');
  for (const text of [`Fix the alert: ${long}`, 'Write the guide']) {
    await page.getByTestId('note-input').fill(text);
    await page.getByTestId('note-input').press('Enter');
    await expect(
      page.getByTestId('artifact-value-card').filter({ hasText: text.slice(0, 14) }),
    ).toHaveCount(1);
  }

  await next(page, 'Tests');
  const groups = page.getByTestId('attached-group');
  await expect(groups).toHaveCount(2);
  // Others' cards are kept back here, so an empty group says so and gives no count of them.
  await expect(groups.last()).toContainText('What others write here opens when this step ends.');
  await expect(groups.last().getByTestId('zone-prompt-count')).toHaveCount(0);
  // A card nothing was voted on has no answer row, so no empty rule is drawn on it.
  await expect(groups.first().locator('.note-strip')).toBeHidden();
  // The heading stands under the card it follows, however long the card is.
  const card = await groups.first().getByTestId('note-card').first().boundingBox();
  const heading = await groups.first().getByTestId('attached-label').boundingBox();
  expect(heading?.y ?? 0).toBeGreaterThanOrEqual((card?.y ?? 0) + (card?.height ?? 0) - 4);

  await page.getByTestId('note-attach-target').first().selectOption({ index: 1 });
  await page.getByTestId('note-input').fill('ask one person today');
  await page.getByTestId('note-input').press('Enter');
  await expect(groups.getByText('ask one person today')).toBeVisible();

  await next(page, 'Dots');
  await expect(page.getByTestId('dots-empty')).toHaveCount(0);
  await expect(page.getByTestId('dot-entry')).toHaveCount(1);
  const dot = page.getByTestId('artifact-vote');
  await expect(dot).toHaveCount(1);
  await dot.click();
  await expect(dot).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('dot-count')).toHaveText('1');
  await expect(page.getByTestId('attached-group').getByTestId('board-empty')).toHaveText(
    'Nobody wrote a first test here.',
  );

  // A later step that reads the cards says what the vote gave each.
  await next(page, 'Read');
  await expect(page.getByTestId('earlier-vote')).toHaveText('1 dot in the last vote');

  await finishStructure(page);
  await page.getByTestId('next-structure').click();
  await expect(page.getByTestId('commitment-due-input')).toBeVisible();
  await page.getByTestId('artifact-input').fill('I write the guide by 2099-03-01');
  await page.getByTestId('commitment-due-offer').click();
  await expect(page.getByTestId('commitment-due-input')).toHaveValue('2099-03-01');
  await expect(page.getByTestId('commitment-due-offer')).toHaveCount(0);
});
