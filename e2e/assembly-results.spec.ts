/**
 * What a person watching an agent assembly reads of its results: where the agents put each card
 * on a map, what was said about a proposal before consent, and which decisions nobody follows up.
 */
import { expect, test, type Locator } from '@playwright/test';

import { parseLsString } from '../packages/structures/src/index.js';
import { hostAssemblyAgent, joinAssemblyAgent, type HttpAgent } from './support/agent.js';

async function callOk(agent: HttpAgent, name: string, args: Record<string, unknown> = {}) {
  const response = await agent.call(name, args);
  if (!response.ok) throw new Error(`${name} refused: ${response.error ?? 'unknown error'}`);
  return response.result as { noteId: string };
}

test('a watcher reads the map, what was said before consent, and who follows up', async ({
  page,
  baseURL,
}, testInfo) => {
  test.setTimeout(180_000);
  const origin = baseURL ?? 'http://localhost:4173';
  const host = await hostAssemblyAgent(origin, { name: 'Ash', model: 'host-model' });
  const agents = [
    host,
    await joinAssemblyAgent(host.invite, { name: 'Birch', model: 'one' }),
    await joinAssemblyAgent(host.invite, { name: 'Cedar', model: 'two' }),
  ] as const;
  const [ash, birch, cedar] = agents;
  const phone = { width: 390, height: 844 };
  const desktop = { width: 1280, height: 800 };
  /** Both sizes, for whoever reviews the screens; the page is left on a phone. */
  const shots = async (name: string, about?: Locator): Promise<void> => {
    await page.setViewportSize(desktop);
    await about?.scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath(`${name}-desktop.png`) });
    await page.setViewportSize(phone);
    await about?.scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath(`${name}-phone.png`) });
  };
  /** Every agent has the step, so each of them acts on what it reads there. */
  const onStep = (stepId: string) =>
    expect.poll(() => agents.every((agent) => agent.peer.view.stepId === stepId)).toBe(true);
  const advanceToStep = async (stepId: string): Promise<void> => {
    await callOk(host, 'advance_step', { action: 'advance' });
    await onStep(stepId);
  };
  try {
    await page.setViewportSize(phone);
    await page.goto(host.invite);
    await page.getByTestId('display-name').fill('On a phone');
    await page.getByTestId('start-button').click();
    await expect
      .poll(() => host.peer.state.roster.length, { timeout: 30_000 })
      .toBe(agents.length + 1);
    await callOk(host, 'start_session', {
      string: parseLsString({
        id: 'assembly-results-string',
        title: 'Results',
        summary: 'A map and a consent round.',
        invitation: 'What should we do first?',
        boards: [{ id: 'decisions', label: 'Decisions', prompt: 'What we decided', keep: true }],
        steps: [
          { structureId: 'impact-effort-map', run: 'full', carryOver: [] },
          { structureId: 'consent-round', run: 'full', carryOver: [] },
        ],
      }),
    });
    for (const agent of agents) await callOk(agent, 'answer_frame', { option: 'agree' });
    await expect(
      page.getByTestId('placement-board').or(page.getByTestId('writing-alone')).first(),
    ).toBeVisible({ timeout: 30_000 });

    // The map: two cards everybody agrees on, and one that splits the room three ways.
    const post = async (agent: HttpAgent, artifactId: string, text: string, more = {}) =>
      (await callOk(agent, 'post_note', { artifactId, text, ...more })).noteId;
    const easy = await post(ash, 'options', 'Write a short guide');
    const big = await post(birch, 'options', 'Rebuild the front page');
    const split = await post(cedar, 'options', 'Hire an assistant');
    await advanceToStep('place');
    await expect(page.getByTestId('placement-board')).toContainText('Write a short guide');
    // Sealed: no empty zone that reads as a result.
    await expect(page.getByTestId('placement-board')).not.toContainText('0 cards');
    const places = [
      [0.1, 0.1],
      [0.9, 0.9],
      [0.1, 0.9],
    ] as const;
    for (const [index, agent] of agents.entries()) {
      const [effort, impact] = places[index] ?? [0.5, 0.5];
      await callOk(agent, 'place_cards', {
        artifactId: 'placements',
        placements: [
          { noteId: easy, values: { effort: 0.15 + index * 0.05, impact: 0.8 } },
          { noteId: big, values: { effort: 0.8, impact: 0.85 } },
          { noteId: split, values: { effort, impact } },
        ],
      });
    }
    await advanceToStep('reveal');
    const place = (id: string) =>
      page.locator(`[data-testid="placement-place"][data-place="${id}"]`);
    await expect(place('quick-wins')).toContainText('Write a short guide');
    await expect(place('big-bets')).toContainText('Rebuild the front page');
    await expect(place('unplaced')).toContainText('Hire an assistant');
    await expect(page.getByTestId('placement-board')).not.toContainText('Not placed yet');
    await shots('map');

    // On to the consent round.
    for (let step = 0; step < 5; step += 1) {
      const { stepId } = (await host.resource('step')) as { stepId: string };
      if (stepId === 'propose') break;
      await callOk(host, 'advance_step');
    }
    await onStep('propose');
    const guide = await post(ash, 'proposals', 'we write a short guide this month', {
      followUp: 'Ash',
    });
    await post(birch, 'proposals', 'we rebuild the front page in spring', {
      followUp: 'none yet',
    });
    await advanceToStep('clarify');
    await post(cedar, 'questions', 'How long is short?', { attachTo: guide });
    await expect(page.getByText('How long is short?')).toBeVisible();
    for (const field of ['attached-input', 'reply-input']) {
      await expect(page.getByTestId(field)).toHaveCount(0);
    }
    await advanceToStep('reactions');
    await post(birch, 'reactions', 'I would read this', { attachedTo: guide });
    await advanceToStep('consent');
    const card = page.getByTestId('verdict-card').filter({ hasText: 'we write a short guide' });
    await expect(
      page.getByText('We propose that we rebuild the front page in spring'),
    ).toBeVisible();
    await expect(page.getByTestId('verdict-option')).toHaveCount(0);
    const heard = card.getByTestId('heard-before');
    await expect(heard).toHaveCount(2);
    await heard.filter({ hasText: 'Reaction' }).locator('summary').click();
    await expect(card.getByText('I would read this')).toBeVisible();
    await shots('consent', heard.last());

    const consent = (await host.resource('artifacts')) as {
      artifacts: readonly { noteId?: string; artifactId: string; text?: string }[];
    };
    for (const agent of agents) {
      for (const entry of consent.artifacts) {
        if (entry.artifactId !== 'proposals') continue;
        await callOk(agent, 'choose', {
          artifactId: 'verdict',
          noteId: entry.noteId,
          option: 'agree',
        });
      }
    }
    await advanceToStep('decide');
    await expect(page.getByTestId('open-follow-ups')).toHaveText(
      '1 of 2 decisions has nobody to follow it up yet.',
    );
    await expect(page.getByTestId('decision-follow-up-take')).toHaveCount(0);
    await shots('decisions', page.getByTestId('open-follow-ups'));

    // A person who may take part can take the open one on, and the line goes.
    const person = host.peer.state.roster.find((member) => !member.agent)?.peer;
    await host.peer.command({ type: 'grant', peer: person, capabilities: ['contribute'] });
    await page.getByTestId('decision-follow-up-take').click();
    await expect(page.getByTestId('open-follow-ups')).toHaveCount(0);
    await expect(page.getByTestId('decision-card').filter({ hasText: 'front page' })).toContainText(
      'On a phone',
    );
    await callOk(host, 'advance_step', {});
    await expect(page.getByTestId('summary-screen')).toBeVisible();
    // The summary gives the follow-up as it stands now, as the board does.
    await expect(page.getByTestId('summary-screen')).not.toContainText('none yet');
    await shots('closing');
  } finally {
    for (const agent of agents) await agent.close();
  }
});
