import { expect, test } from '@playwright/test';

import { agreeFrame, openHostRoom } from './helpers';

const SOURCE_DEFINITION = {
  id: 'x-e2e-sources',
  title: 'E2E Sources',
  summary: 'A small custom structure whose notes card asks for a source.',
  attribution: { authors: 'Ada' },
  invitation: 'Where does each card come from?',
  steps: [
    {
      id: 'evidence',
      title: 'Evidence',
      prompt: 'Write a claim and where it comes from.',
      grouping: { kind: 'solo' },
      durationMs: 60_000,
      artifacts: [
        {
          id: 'facts',
          kind: { kind: 'notes', sources: 'required' },
          label: 'Facts',
        },
      ],
      visibility: 'all',
    },
  ],
};

const SOURCE_STRING_FILE = {
  format: 'libcon.ls-string',
  version: '0.2',
  string: {
    id: 'sources-e2e',
    title: 'Sources e2e',
    summary: 'One sourced structure.',
    invitation: 'Where does each card come from?',
    steps: [{ structureId: 'x-e2e-sources', run: 'full', carryOver: [] }],
    structures: [SOURCE_DEFINITION],
  },
  structures: [
    {
      id: 'x-e2e-sources',
      title: 'E2E Sources',
      summary: 'A small custom structure whose notes card asks for a source.',
      invitation: 'Where does each card come from?',
      attribution: { authors: 'Ada' },
      steps: [
        {
          id: 'evidence',
          title: 'Evidence',
          prompt: 'Write a claim and where it comes from.',
          grouping: { kind: 'solo' },
          durationMs: 60_000,
          rounds: 1,
          timer: { pausable: true, extendable: true, skippable: true },
          visibility: 'all',
          artifacts: [
            {
              id: 'facts',
              kind: 'notes',
              scope: 'participant',
              carry: 'own',
              label: 'Facts',
              sources: 'required',
            },
          ],
        },
      ],
    },
  ],
};

test.describe('card sources (ADR 0074 §1)', () => {
  test('asks for a source only when declared, blocks a missing one, and renders a safe link without fetching it', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const requests: string[] = [];
    page.on('request', (request) => requests.push(request.url()));

    await openHostRoom(page);
    await page.getByTestId('builder-import-file').setInputFiles({
      name: 'sources.ls-string.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(SOURCE_STRING_FILE)),
    });
    await expect(page.getByTestId('builder-import-input')).toHaveValue(/x-e2e-sources/);
    await page.getByTestId('builder-import').click();
    const entry = page.locator('[data-testid="builder-entry"][data-structure="x-e2e-sources"]');
    await expect(entry).toHaveCount(1);
    await page.getByTestId('start-session').click();
    await agreeFrame([page]);
    await expect(page.getByTestId('step-title')).toHaveText('Evidence');

    const sourceFields = page.getByTestId('composer-source-fields');
    await expect(sourceFields).toBeVisible();
    await expect(sourceFields).toHaveAttribute('data-required', 'true');

    // A required board blocks the save until the card names a source.
    await page.getByTestId('note-input').fill('a sourced claim');
    await page.getByTestId('save-note').click();
    await expect(page.getByTestId('composer-source-error')).toHaveText(
      'this board asks where each card comes from',
    );
    await expect(page.getByTestId('artifact-value-card')).toHaveCount(0);

    // Insecure links get early feedback before anything is posted.
    await page.getByTestId('source-url-input').fill('http://example.org/report');
    await expect(page.getByTestId('composer-source-error')).toHaveText(
      'a source link must start with https://',
    );

    await page.getByTestId('source-url-input').fill('https://source.example/report');
    await page.getByTestId('source-cite-input').fill('their 2026 annual report');
    await page.getByTestId('save-note').click();

    const link = page.getByTestId('card-source-link');
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute('href', 'https://source.example/report');
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer nofollow');
    await expect(link).toHaveAttribute('referrerpolicy', 'no-referrer');
    await expect(link).toHaveText('their 2026 annual report');
    await expect(page.getByTestId('card-source-host')).toContainText('source.example');
    await expect(page.getByTestId('card-source')).toContainText('source.example');

    // Nothing in libcon fetches a source: only the reader's click ever would.
    expect(requests.filter((url) => url.includes('source.example'))).toEqual([]);
  });
});
