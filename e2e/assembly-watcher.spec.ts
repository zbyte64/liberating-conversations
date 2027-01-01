/**
 * A person watching an agent assembly in the browser (ADR 0073 §3): they read every group's
 * cards as the agents write them, and the room offers them nothing the engine would refuse. No
 * composer, no dots to place, no answer buttons.
 */
import { expect, test, type Page } from '@playwright/test';

import { parseLsString } from '../packages/structures/src/index.js';
import { hostAssemblyAgent, joinAssemblyAgent, type HttpAgent } from './support/agent.js';

const PAIRS = {
  id: 'x-watched-pairs',
  title: 'Think, then pair',
  summary: 'Agents write alone and then in pairs.',
  invitation: 'What should we try next?',
  attribution: { authors: 'Tests', url: 'https://example.test/watched' },
  steps: [
    {
      id: 'solo',
      title: 'Write alone',
      prompt: 'Write one answer of your own before you read anybody else.',
      grouping: { kind: 'solo', source: 'own' },
      durationMs: 60_000,
      rounds: 1,
      artifacts: [
        {
          id: 'notes',
          kind: { kind: 'notes' },
          label: 'My answer',
          scope: 'participant',
          carry: 'own',
        },
      ],
      visibility: 'group',
    },
    {
      id: 'rounds',
      title: 'Meet in pairs',
      prompt: 'Answer your partner’s card.',
      grouping: { kind: 'rotatePairs', rotating: true, avoidRounds: 3 },
      durationMs: 60_000,
      rounds: 1,
      artifacts: [
        {
          id: 'notes',
          kind: { kind: 'notes' },
          label: 'What partners told me',
          scope: 'participant',
          carry: 'own',
        },
      ],
      surface: { component: 'partner-card' },
      visibility: 'group',
    },
  ],
};

async function callOk(agent: HttpAgent, name: string, args: Record<string, unknown> = {}) {
  const response = await agent.call(name, args);
  if (!response.ok) throw new Error(`${name} refused: ${response.error ?? 'unknown error'}`);
  return response.result;
}

/** Nothing on the page writes: every control here sends a command that needs `contribute`. */
async function expectReadOnly(page: Page): Promise<void> {
  for (const testId of [
    'step-composer',
    'note-input',
    'own-answer',
    'slot-composer',
    'slot-dot',
    'target-pips',
    'note-react',
    'score-level',
  ]) {
    await expect(page.getByTestId(testId).filter({ visible: true }), testId).toHaveCount(0);
  }
  await expect(page.locator('button[data-testid^="prompt-answer-"]')).toHaveCount(0);
  await expect(page.getByTestId('watching-note')).toBeVisible();
}

test('a watcher reads every group’s cards and is offered nothing to write', async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  test.setTimeout(180_000);
  const origin = baseURL ?? 'http://localhost:4173';
  const host = await hostAssemblyAgent(origin, { name: 'Ash', model: 'host-model' });
  const agents = [
    host,
    await joinAssemblyAgent(host.invite, { name: 'Birch', model: 'one' }),
    await joinAssemblyAgent(host.invite, { name: 'Cedar', model: 'two' }),
    await joinAssemblyAgent(host.invite, { name: 'Dogwood', model: 'three' }),
  ];
  const shot = (name: string) => page.screenshot({ path: testInfo.outputPath(`${name}.png`) });
  const onStep = (stepId: string) =>
    expect
      .poll(async () => ((await host.resource('step')) as { stepId: string }).stepId)
      .toBe(stepId);
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(host.invite);
    await page.getByTestId('display-name').fill('On a phone');
    await page.getByTestId('start-button').click();
    await expect
      .poll(() => host.peer.state.roster.length, { timeout: 30_000 })
      .toBe(agents.length + 1);

    const string = parseLsString({
      id: 'assembly-watcher-string',
      title: 'Watched',
      summary: 'A short string for a watcher.',
      invitation: 'What should we try next?',
      structures: [PAIRS],
      steps: [
        { structureId: PAIRS.id, run: 'full', carryOver: [] },
        { structureId: 'statement-builder', run: 'full', carryOver: [] },
      ],
    });
    await callOk(host, 'start_session', { string });
    await expect(page.getByTestId('frame-panel')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('frame-status')).toHaveText('Waiting for 4 agents.');
    await shot('frame');
    for (const agent of agents) await callOk(agent, 'answer_frame', { option: 'agree' });

    // Alone: a card is its author's until a later step shares it. The person watching reads how
    // many agents have written, and no card.
    await onStep('solo');
    for (const [index, agent] of agents.entries()) {
      await callOk(agent, 'post_note', { artifactId: 'notes', text: `Solo card ${index + 1}` });
    }
    await expect(page.getByTestId('writing-alone')).toContainText(
      '4 of 4 agents have saved a card',
    );
    await expect(page.getByText('Solo card')).toHaveCount(0);
    await expectReadOnly(page);
    await shot('solo');
    // The countdown redraws the screen every second; a notice still leaves after its own time.
    const second = await browser.newPage();
    await second.goto(host.invite);
    await second.getByTestId('display-name').fill('On a desktop');
    await second.getByTestId('start-button').click();
    await expect(page.getByTestId('announcement')).toContainText('On a desktop', {
      timeout: 20_000,
    });
    await expect(page.getByTestId('announcement')).toHaveCount(0, { timeout: 12_000 });
    await second.close();

    // In pairs: the cards sit under the names of the two agents who are talking.
    await callOk(host, 'advance_step', { action: 'advance' });
    await onStep('rounds');
    for (const [index, agent] of agents.entries()) {
      await callOk(agent, 'post_note', { artifactId: 'notes', text: `Pair card ${index + 1}` });
    }
    await expect(page.getByTestId('watched-group')).toHaveCount(2);
    await expect(page.getByTestId('writing-alone')).toHaveCount(0);
    for (let index = 1; index <= agents.length; index += 1) {
      await expect(page.getByText(`Solo card ${index}`)).toBeVisible();
    }
    const first = page.getByTestId('watched-group').filter({ hasText: 'Pair card 1' });
    await expect(first.getByRole('heading').first()).toContainText('Ash');
    await expect(page.getByText('Pair card 4')).toBeVisible();
    await expect(page.getByTestId('partner-none')).toHaveCount(0);
    // An answer to a reply stacks under the first card, and says whom it speaks to.
    const pair = ((await host.resource('step')) as { groups: { members: string[] }[] }).groups.find(
      (group) => group.members.includes(host.peer.peerId),
    );
    const partner = agents.find(
      (agent) => agent !== host && pair?.members.includes(agent.peer.peerId),
    );
    if (partner === undefined) throw new Error('the host has a partner');
    const own = (await callOk(host, 'post_note', { artifactId: 'notes', text: 'A question' })) as {
      noteId: string;
    };
    const reply = (await callOk(partner, 'post_note', {
      artifactId: 'notes',
      text: 'A reply',
      replyTo: own.noteId,
    })) as { noteId: string };
    await callOk(host, 'post_note', {
      artifactId: 'notes',
      text: 'An answer to the reply',
      replyTo: reply.noteId,
    });
    await expect(page.getByTestId('note-answers')).toHaveCount(1);
    await expect(page.getByTestId('note-answers')).toContainText('to ');
    await expectReadOnly(page);
    await shot('pairs');
    await page.setViewportSize({ width: 1280, height: 800 });
    await shot('pairs-desktop');
    await page.setViewportSize({ width: 390, height: 844 });

    // Everyone together: the structure's own surface, without its composer or its dots.
    await callOk(host, 'advance_step', {});
    await expect(page.getByTestId('summary-screen')).toBeVisible();
    // A card keeps the label of the step it was written in.
    const solo = page.locator('[data-testid="summary-artifacts"] > li', { hasText: 'Solo card 1' });
    await expect(solo).toContainText('Answer');
    await expect(solo).not.toContainText('What partners told me');
    await shot('summary');
    await callOk(host, 'advance_step', {});
    await expect(page.getByTestId('statement-builder')).toBeVisible({ timeout: 20_000 });
    await expectReadOnly(page);
    const pieces = { who: 'Small groups', what: 'meet every Friday', why: 'nobody is left out' };
    for (const agent of agents.slice(0, 2)) {
      for (const [slot, text] of Object.entries(pieces)) {
        await callOk(agent, 'post_note', { artifactId: 'pieces', slot, text });
      }
    }
    await expect(page.getByTestId('writing-alone')).toContainText(
      '2 of 4 agents have saved a card',
    );
    await expect(page.getByTestId('slot-card')).toHaveCount(0);
    await shot('pieces-alone');
    await callOk(host, 'advance_step', { action: 'advance' });
    await onStep('choose');
    await expect(page.getByTestId('slot-card')).toHaveCount(6);
    await expectReadOnly(page);
    await shot('vote');
    const notes = (await host.resource('artifacts')) as {
      artifacts: readonly { noteId?: string; owner: string; artifactId: string; text?: string }[];
    };
    const piece = notes.artifacts.find((entry) => entry.text?.includes('meet every Friday'));
    await callOk(host, 'vote', {
      artifactId: 'slot-dots',
      forId: 'pieces',
      forOwner: piece?.owner,
      noteFor: piece?.noteId,
    });
    await expect(page.getByTestId('statement-sealed')).toContainText('1 agent has voted so far.');
    await callOk(host, 'advance_step', { action: 'advance' });
    await onStep('assemble');
    await expectReadOnly(page);
    // The sentence is what this step is for: it is whole on a phone, with nothing to unfold.
    await expect(page.getByTestId('statement-assembled')).toContainText(
      'meet every Friday so that nobody is left out',
    );
    await shot('statement');
    // Someone who only watches has no composer to keep in view: a long prompt is whole for them
    // on a desktop too, with nothing to open.
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(page.getByTestId('step-prompt')).toContainText('the statement stands');
    await expect
      .poll(() =>
        page.getByTestId('step-prompt').evaluate((el) => el.scrollHeight - el.clientHeight),
      )
      .toBeLessThanOrEqual(2);
    await shot('statement-desktop');
    await page.setViewportSize({ width: 390, height: 844 });
    // The result leads the summary whole; what it was chosen from stays behind it.
    await callOk(host, 'advance_step', {});
    await expect(page.getByTestId('summary-artifact-text').first()).toContainText(
      'meet every Friday so that nobody is left out',
    );
    await expect(page.getByTestId('summary-artifact-text')).toHaveCount(1);
    await expect(page.getByTestId('summary-screen')).not.toContainText('Slot votes');
    await expect(page.getByTestId('summary-answer-where')).toHaveCount(0);
    await shot('summary-statement');
  } finally {
    for (const agent of agents) await agent.close();
  }
});
