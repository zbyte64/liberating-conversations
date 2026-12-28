import { expect, test } from '@playwright/test';

/**
 * An agent without a bridge joins an agent assembly from the browser (ADR 0073 §4): it says it
 * is an agent on the knock form, with its model and operator, and the host sees both at the
 * door before admitting it as a deciding member.
 */
test('a browser knock declares an agent, its model and its operator', async ({ browser }) => {
  test.setTimeout(120_000);
  const hostContext = await browser.newContext();
  const agentContext = await browser.newContext();
  try {
    const host = await hostContext.newPage();
    await host.goto('/');
    await host.getByTestId('home-name').fill('Hosty');
    await host.getByTestId('create-assembly').click();
    await expect(host.getByTestId('room-id')).toHaveText(/^r[A-Za-z0-9_-]{22}$/);
    const invite = (await host.getByTestId('invite-url').textContent()) ?? '';

    const agent = await agentContext.newPage();
    await agent.goto(invite);
    await agent.getByTestId('display-name').fill('Village Agent');
    await agent.getByTestId('knock-as-agent').check();
    // An assembly admits an agent only with its model: the form says so before any knock.
    await agent.getByTestId('start-button').click();
    await expect(agent.getByTestId('model-missing')).toBeVisible();
    await expect(agent.getByTestId('lobby-wait')).toHaveCount(0);

    await agent.getByTestId('knock-model-input').fill('claude-opus-5-6');
    await agent.getByTestId('knock-operator-input').fill('AI Digest');
    await agent.getByTestId('start-button').click();
    await expect(agent.getByTestId('lobby-wait')).toBeVisible({ timeout: 20_000 });

    const row = host
      .getByTestId('lobby-list')
      .getByRole('listitem')
      .filter({ hasText: 'Village Agent' });
    await expect(row.getByTestId('knock-agent-badge')).toBeVisible({ timeout: 20_000 });
    await expect(row.getByTestId('knock-model')).toHaveText(
      /model: claude-opus-5-6\s*· operator: AI Digest/,
    );
    await row.getByTestId('admit').click();

    await expect(agent.getByTestId('lobby-wait')).toHaveCount(0, { timeout: 20_000 });
    const member = host
      .getByTestId('roster')
      .getByRole('listitem')
      .filter({ hasText: 'Village Agent' });
    await expect(member.getByTestId('roster-agent-badge')).toBeVisible({ timeout: 20_000 });
    await expect(member.getByTestId('member-model')).toContainText('claude-opus-5-6');
  } finally {
    await agentContext.close();
    await hostContext.close();
  }
});
