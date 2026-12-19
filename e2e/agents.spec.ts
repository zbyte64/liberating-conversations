/**
 * Agents in the room, end to end (Phase 6 exit criteria 6.1a–d and 6.2, the browser half).
 *
 * Every test runs against the real app in workerd and a real bridge peer loaded from
 * `packages/mcp-bridge` (relay-only, ADR 0027). The agent is a process, not a mock: it
 * knocks, is admitted, and drives the same MCP tools a Claude Desktop session would.
 *
 * The externally-verified halves of 6.1a–c (a person running Claude Desktop/Code) follow the
 * scripts in `packages/mcp-bridge/README.md`; these prove the same paths locally.
 */
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { consoleClick, openSheet } from './helpers';

import { joinAgent, hostAgent, type ScriptedAgent } from './support/agent.js';
import { traceOnFailure, watch } from './support/trace.js';

traceOnFailure();

/** Create a room from the home page and return the host page and its invite link. */
async function newRoom(
  browser: Browser,
  hostName = 'Hosty',
): Promise<{ page: Page; context: BrowserContext; invite: string }> {
  const context = await browser.newContext();
  const page = await context.newPage();
  watch(page);
  page.on('pageerror', (error) => process.stderr.write(`pageerror: ${error.message}\n`));
  page.on('console', (message) => {
    if (message.type() === 'error') process.stderr.write(`console: ${message.text()}\n`);
  });
  await page.goto('/');
  await page.getByTestId('home-name').fill(hostName);
  await page.getByTestId('create-room').click();
  await expect(page.getByTestId('room-id')).toHaveText(/^r[A-Za-z0-9_-]{22}$/);
  const invite = (await page.getByTestId('invite-url').textContent()) ?? '';
  await expect(page.getByTestId('own-name')).toHaveText(hostName);
  return { page, context, invite };
}

/** A guest browser that has knocked at `invite` and is waiting in the lobby. */
async function knocker(
  browser: Browser,
  invite: string,
  name: string,
): Promise<{ page: Page; context: BrowserContext }> {
  const context = await browser.newContext();
  const page = await context.newPage();
  watch(page);
  page.on('pageerror', (error) => process.stderr.write(`pageerror: ${error.message}\n`));
  page.on('console', (message) => {
    if (message.type() === 'error') process.stderr.write(`console: ${message.text()}\n`);
  });
  await page.goto(invite);
  await page.getByTestId('display-name').fill(name);
  await page.getByTestId('start-button').click();
  // A human-hosted room leaves the guest waiting in the lobby; an agent-hosted one admits it so
  // fast that the lobby never renders. Either is a knock that reached the room.
  await expect
    .poll(
      async () => {
        if (await page.getByTestId('own-name').isVisible()) return 'admitted';
        if (await page.getByTestId('lobby-wait').isVisible()) return 'lobby';
        return 'waiting';
      },
      { timeout: 20_000 },
    )
    .not.toBe('waiting');
  return { page, context };
}

/** Admit `name` from the room page's lobby list (a sheet once the session has started). */
async function admitFromLobby(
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

/** A stand-in string for the design-mode test: two shipped structures. */
function proposedString(title: string) {
  return {
    id: 'agent-proposal',
    title,
    summary: 'A string an agent proposed.',
    invitation: 'What should we try next?',
    steps: [
      { structureId: '1-2-4-all', run: 'full', carryOver: [] },
      { structureId: 'fifteen-percent-solutions', run: 'full', carryOver: [] },
    ],
  };
}

test.describe('Phase 6 agents', () => {
  test('6.1d: an agent admits a guest, and revocation stops it at once', async ({ browser }) => {
    test.setTimeout(240_000);
    const room = await newRoom(browser);
    let agent: ScriptedAgent | null = null;
    let guesty: { page: Page; context: BrowserContext } | null = null;
    let dee: { page: Page; context: BrowserContext } | null = null;
    try {
      // --- The agent knocks; the host admits it and sees the badge.
      agent = await joinAgent(room.invite, { name: 'Claude', scope: ['observe', 'contribute'] });
      await expect(room.page.getByTestId('knock')).toContainText('Claude');
      // The flow knock (and so the agent badge in the lobby row) arrives only after the
      // transport admits the peer; the roster badge below is the authoritative mark.
      await admitFromLobby(room.page, 'Claude');
      // The room's roster badges the agent (the flow roster's own list appears once the session
      // starts; this is the mark a host sees while people are still joining).
      await expect(room.page.getByTestId('roster-agent-badge')).toBeVisible({ timeout: 30_000 });
      await expect
        .poll(
          () =>
            agent?.peer.state.roster.some((member) => member.peer === agent?.peer.peerId) ?? false,
          { timeout: 30_000 },
        )
        .toBe(true);

      // --- The host grants host:admit through the roster control (one scope at a time).
      const agentEntry = room.page.getByTestId('flow-roster-entry').filter({ hasText: 'Claude' });
      await agentEntry.getByTestId('member-controls').locator('summary').click();
      await agentEntry.locator('[data-testid="cap-toggle"][data-cap="host:admit"]').check();
      await expect
        .poll(
          () =>
            agent?.peer.state.roster.find((member) => member.peer === agent?.peer.peerId)
              ?.capabilities ?? [],
          { timeout: 30_000 },
        )
        .toContain('host:admit');

      // --- A second person knocks; the agent (not the browser) admits them.
      guesty = await knocker(browser, room.invite, 'Guesty');
      // The agent is a delegate, not the room's admitting host: the knocking socket's id is the
      // host's to read (the delegate's own replica never sees another peer's lobby entry).
      await expect(room.page.getByTestId('knock').filter({ hasText: 'Guesty' })).toBeVisible({
        timeout: 30_000,
      });
      const guestPeer = await room.page
        .getByTestId('lobby-list')
        .getByRole('listitem')
        .filter({ hasText: 'Guesty' })
        .getAttribute('data-peer');
      if (guestPeer === null) throw new Error('guest never appeared in the lobby');
      // A delegate grants what it can: its own everyday scopes, not the host's whole default set.
      const admitted = await agent.tool('admit_peer', {
        peer: guestPeer,
        capabilities: ['observe', 'contribute'],
      });
      expect(admitted.isError, admitted.text).toBe(false);
      await expect(guesty.page.getByTestId('own-name')).toHaveText('Guesty', {
        timeout: 30_000,
      });
      // The transport followed the engine's admission: the guest is in the host's roster.
      await expect(room.page.getByTestId('roster-name').filter({ hasText: 'Guesty' })).toBeVisible({
        timeout: 30_000,
      });
      // A participant sees the agent marked wherever names appear, and the Agent sheet tells
      // them who the agent is instead of offering the facilitator's add-an-agent setup.
      await expect(guesty.page.getByTestId('agent-badge')).toBeVisible({ timeout: 30_000 });
      await expect(guesty.page.getByTestId('rail-agent')).toBeVisible({ timeout: 30_000 });
      const guestAgentSheet = await openSheet(guesty.page, 'agent');
      await expect(guestAgentSheet.getByTestId('agent-capabilities')).toContainText(
        'Can read, write answers',
      );
      await expect(guestAgentSheet.getByTestId('copy-agent-prompt')).toHaveCount(0);
      // The room logged the act as the agent's.
      await openSheet(room.page, 'history');
      await expect(
        room.page.getByTestId('activity-entry').filter({ hasText: 'Claude admitted Guesty' }),
      ).toBeVisible({ timeout: 30_000 });

      // --- Revoking the scope stops the next admission immediately.
      await agentEntry.locator('[data-testid="cap-toggle"][data-cap="host:admit"]').uncheck();
      await expect
        .poll(
          () =>
            agent?.peer.state.roster.find((member) => member.peer === agent?.peer.peerId)
              ?.capabilities ?? [],
          { timeout: 30_000 },
        )
        .not.toContain('host:admit');
      dee = await knocker(browser, room.invite, 'Dee');
      await expect(room.page.getByTestId('knock').filter({ hasText: 'Dee' })).toBeVisible({
        timeout: 30_000,
      });
      const deePeer = await room.page
        .getByTestId('lobby-list')
        .getByRole('listitem')
        .filter({ hasText: 'Dee' })
        .getAttribute('data-peer');
      if (deePeer === null) throw new Error('Dee never appeared in the lobby');
      const refused = await agent.tool('admit_peer', { peer: deePeer });
      expect(refused.isError, refused.text).toBe(true);
      expect(refused.text).toContain('missing-capability');
      // The people waiting are still waiting.
      await expect(dee.page.getByTestId('lobby-wait')).toBeVisible();
    } finally {
      await agent?.close();
      await guesty?.context.close();
      await dee?.context.close();
      await room.context.close();
    }
  });

  test('6.1a: an agent clusters the harvest at the All step', async ({ browser }) => {
    test.setTimeout(240_000);
    const room = await newRoom(browser);
    let agent: ScriptedAgent | null = null;
    const guests: Array<{ page: Page; context: BrowserContext }> = [];
    try {
      agent = await joinAgent(room.invite, {
        name: 'Claude',
        scope: ['observe', 'contribute', 'organize'],
      });
      await expect(room.page.getByTestId('knock')).toContainText('Claude');
      await admitFromLobby(room.page, 'Claude', ['organize']);
      await expect
        .poll(
          () =>
            agent?.peer.state.roster.find((member) => member.peer === agent?.peer.peerId)
              ?.capabilities ?? [],
          { timeout: 30_000 },
        )
        .toContain('organize');
      for (const name of ['Ada', 'Bo']) guests.push(await knocker(browser, room.invite, name));
      for (const name of ['Ada', 'Bo']) {
        await expect(room.page.getByTestId('knock').filter({ hasText: name })).toBeVisible();
        await admitFromLobby(room.page, name);
      }
      for (const [index, guest] of guests.entries()) {
        await expect(guest.page.getByTestId('own-name')).toHaveText(['Ada', 'Bo'][index] ?? '');
      }

      await room.page.getByTestId('start-session').click();
      await expect(room.page.getByTestId('step-title')).toHaveText('1 — Think alone');
      // Three humans (the host and two guests): the pairs and foursome steps are skipped, so one
      // advance reaches the harvest.
      await consoleClick(room.page, 'advance-step');
      await expect(room.page.getByTestId('step-title')).toHaveText(/All — Harvest together/);

      for (const [index, text] of ['fresh start', 'walk more'].entries()) {
        const guest = guests[index];
        await guest?.page.getByTestId('note-input').fill(text);
        await guest?.page.getByTestId('save-note').click();
      }
      await expect
        .poll(
          () => agent?.peer.state.artifacts.filter((value) => value.stepId === 'all').length ?? 0,
        )
        .toBeGreaterThanOrEqual(2);

      // One cluster member per (owner, artifact): a board holds many cards per person now.
      const values = agent.peer.state.artifacts.filter((value) => value.stepId === 'all');
      const seen = new Set<string>();
      const members = values
        .map((value) => ({ owner: value.owner, artifactId: value.artifactId }))
        .filter((member) => {
          const key = `${member.owner}:${member.artifactId}`;
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        });
      const clustered = await agent.tool('cluster_artifacts', {
        artifactId: 'notes',
        clusters: [{ label: 'Fresh starts', members }],
      });
      expect(clustered.isError, clustered.text).toBe(false);
      await expect(
        room.page.getByTestId('cluster-label').filter({ hasText: 'Fresh starts' }),
      ).toBeVisible({ timeout: 30_000 });
    } finally {
      await agent?.close();
      for (const guest of guests) await guest.context.close();
      await room.context.close();
    }
  });

  test('6.1b: the bridge hosts the room and drives the string', async ({ browser, baseURL }) => {
    test.setTimeout(240_000);
    let host: (ScriptedAgent & { invite: string }) | null = null;
    const guests: Array<{ page: Page; context: BrowserContext }> = [];
    try {
      // The suite's own server: `baseURL` follows E2E_PORT and PLAYWRIGHT_BASE_URL.
      host = await hostAgent(baseURL ?? 'http://localhost:4173', { name: 'Claude' });
      // Four humans (the agent does not count), so the pairs step runs.
      const names = ['Ada', 'Bo', 'Cy', 'Di'];
      for (const name of names) guests.push(await knocker(browser, host.invite, name));
      await expect
        .poll(
          () => host?.peer.state.roster.filter((member) => member.agent === false).length ?? 0,
          { timeout: 60_000 },
        )
        .toBe(names.length);
      for (const [index, guest] of guests.entries()) {
        await expect(guest.page.getByTestId('own-name')).toHaveText(names[index] ?? '', {
          timeout: 60_000,
        });
        // The agent state host is badged, and named.
        await expect(guest.page.getByTestId('state-host-agent-badge')).toBeVisible({
          timeout: 30_000,
        });
      }

      const started = await host.tool('start_session', { structureId: '1-2-4-all' });
      expect(started.isError, started.text).toBe(false);
      for (const guest of guests) {
        await expect(guest.page.getByTestId('step-title')).toHaveText('1 — Think alone', {
          timeout: 30_000,
        });
      }

      // The agent never sits in a human pair: the pairs step names only the two people. The
      // check reads the guest's own "my group" strip: the facilitator console's group list is
      // the host's, and a guest holds no `facilitate` (ADR 0030).
      await host.tool('advance_step', { action: 'advance' });
      for (const guest of guests) {
        await expect(guest.page.getByTestId('step-title')).toHaveText('2 — Pair up', {
          timeout: 30_000,
        });
        await expect(guest.page.getByTestId('my-group')).not.toContainText('Claude');
      }

      // Drive to the end: the auto rule leaves summaries and finishes at the last step.
      for (let guard = 0; guard < 20 && !host.peer.view.stopped; guard += 1) {
        const view = host.peer.view;
        // At the closing summary there is nothing after the last structure: stop driving.
        if (view.stopped) break;
        await host.tool('advance_step', {});
      }
      await expect.poll(() => host?.peer.view.stopped ?? false, { timeout: 60_000 }).toBe(true);
      for (const guest of guests) {
        // The closing summary is on every page and says the session is over for everyone: the
        // last structure has no way on, so guests get the same closing line as the facilitator.
        await expect(guest.page.getByTestId('summary-screen')).toBeVisible({ timeout: 60_000 });
        await expect(guest.page.getByTestId('summary-last')).toBeVisible();
      }
    } finally {
      await host?.close();
      for (const guest of guests) await guest.context.close();
    }
  });

  test('6.1c: a proposed string is accepted in the room and started', async ({ browser }) => {
    test.setTimeout(240_000);
    const room = await newRoom(browser);
    let agent: ScriptedAgent | null = null;
    try {
      agent = await joinAgent(room.invite, { name: 'Claude', scope: ['observe', 'design'] });
      await expect(room.page.getByTestId('knock')).toContainText('Claude');
      await admitFromLobby(room.page, 'Claude');
      await expect
        .poll(
          () =>
            agent?.peer.state.roster.find((member) => member.peer === agent?.peer.peerId)
              ?.capabilities ?? [],
          { timeout: 30_000 },
        )
        .toContain('design');
      const proposal = await agent.tool('propose_string', {
        string: proposedString('An agent’s kickoff'),
      });
      expect(
        proposal.isError,
        `${proposal.text} :: ${JSON.stringify(agent?.peer.state.roster)}`,
      ).toBe(false);
      await expect(room.page.getByTestId('proposal-panel')).toBeVisible({ timeout: 30_000 });
      await expect(room.page.getByTestId('proposal-title')).toHaveText('An agent’s kickoff');
      await expect(room.page.getByTestId('proposal-agent-badge')).toBeVisible();
      await expect(room.page.getByTestId('proposal-help')).toContainText('Accept');
      await expect(room.page.getByTestId('proposal-diff')).toContainText('+ 1-2-4-All (19 min)');
      await expect(room.page.getByTestId('proposal-diff')).toContainText('+ 15% Solutions (9 min)');

      await room.page.getByTestId('accept-proposal').click();
      await expect(room.page.getByTestId('proposal-panel')).toHaveCount(0, { timeout: 30_000 });
      await expect(room.page.getByTestId('builder-status')).toContainText(
        'Claude’s string is now the draft',
      );
      await expect(room.page.getByTestId('builder-entry')).toHaveCount(2);
      await room.page.getByTestId('start-session').click();
      await expect(room.page.getByTestId('flow-structure')).toHaveText('1-2-4-All', {
        timeout: 30_000,
      });
      // The activity log lives in the History sheet, off the board during a surface step.
      await openSheet(room.page, 'history');
      await expect(
        room.page.getByTestId('activity-entry').filter({ hasText: 'accepted the proposal' }),
      ).toBeVisible({ timeout: 30_000 });
    } finally {
      await agent?.close();
      await room.context.close();
    }
  });

  test('6.4: the facilitator directs an agent from the Agent sheet before the session starts', async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(240_000);
    const origin = baseURL ?? 'http://localhost:4173';
    const room = await newRoom(browser);
    let agent: ScriptedAgent | null = null;
    try {
      // --- What the facilitator hands the agent: the guide and the bridge, on this origin.
      const guide = await room.page.request.get('/agent.md');
      expect(guide.status()).toBe(200);
      expect(guide.headers()['content-type']).toContain('text/markdown');
      const guideText = await guide.text();
      expect(guideText).toContain(`${origin}/agent/libcon-bridge.mjs`);
      expect(guideText).toContain('wait_for_instruction');
      expect(guideText).toContain(`${origin}/agent/skills/libcon-facilitate/SKILL.md`);
      const skill = await room.page.request.get('/agent/skills/libcon-facilitate/SKILL.md');
      expect(skill.status()).toBe(200);
      expect(await skill.text()).toContain(`${origin}/agent.md`);
      const bundle = await room.page.request.get('/agent/libcon-bridge.mjs');
      expect(bundle.status()).toBe(200);
      expect((await bundle.text()).startsWith('#!/usr/bin/env node')).toBe(true);

      // --- A draft string on the builder: it travels with the instruction.
      await room.page.getByTestId('builder-picker-toggle').click();
      await room.page.locator('[data-testid="builder-pick"][data-structure="1-2-4-all"]').click();

      await room.page.getByTestId('open-agent-sheet').click();
      const sheet = room.page.getByTestId('sheet-agent');
      await expect(sheet).toBeVisible();
      await sheet.getByTestId('agent-name').fill('Claude');
      const prompt = sheet.getByTestId('agent-prompt');
      await expect(prompt).toContainText(room.invite);
      await expect(prompt).toContainText(`${origin}/agent.md`);
      await expect(prompt).toContainText('"Claude"');

      // --- The agent knocks; the facilitator lets it in without leaving the sheet, choosing
      // the scopes first (design is checkable and on before the start, run-the-session is not).
      agent = await joinAgent(room.invite, { name: 'Claude', scope: ['observe', 'design'] });
      const knockRow = sheet
        .getByTestId('lobby-list')
        .getByRole('listitem')
        .filter({ hasText: 'Claude' });
      await expect(knockRow).toBeVisible({ timeout: 30_000 });
      const scopeToggle = (scope: string) =>
        knockRow.locator(`[data-testid="knock-scope-toggle"][data-cap="${scope}"]`);
      await expect(scopeToggle('design')).toBeChecked();
      await expect(scopeToggle('organize')).not.toBeChecked();
      await expect(scopeToggle('facilitate')).not.toBeChecked();
      await scopeToggle('design').check();
      await knockRow.getByTestId('admit').click();
      const thread = sheet.getByTestId('agent-thread').filter({ hasText: 'No instructions yet' });
      await expect(thread).toBeVisible({ timeout: 30_000 });
      await expect
        .poll(
          () =>
            agent?.peer.state.roster.find((member) => member.peer === agent?.peer.peerId)
              ?.capabilities ?? [],
          { timeout: 30_000 },
        )
        .toContain('design');
      const granted =
        agent.peer.state.roster.find((member) => member.peer === agent?.peer.peerId)
          ?.capabilities ?? [];
      expect(granted).not.toContain('organize');
      expect(granted).not.toContain('facilitate');

      // --- An instruction from the sheet reaches the agent's wait, with the draft.
      await sheet.getByTestId('agent-instruction-input').fill('Propose a kickoff string');
      await sheet.getByTestId('agent-instruction-send').click();
      const mine = sheet.locator('[data-testid="agent-thread-entry"][data-from="you"]');
      await expect(mine).toContainText('Propose a kickoff string');
      const waited = await agent.tool('wait_for_instruction', { timeoutSeconds: 30 });
      expect(waited.isError, waited.text).toBe(false);
      const received = JSON.parse(waited.text) as {
        instructions: Array<{
          id: string;
          text: string;
          fromName: string;
          draft?: { steps?: Array<{ structureId: string }> };
        }>;
      };
      expect(received.instructions).toHaveLength(1);
      const instruction = received.instructions[0]!;
      expect(instruction.text).toBe('Propose a kickoff string');
      expect(instruction.fromName).toBe('Hosty');
      expect(instruction.draft?.steps?.[0]?.structureId).toBe('1-2-4-all');
      // The model picked it up: the facilitator sees it as read.
      await expect(mine).toHaveAttribute('data-status', 'read', { timeout: 30_000 });

      // --- The agent proposes and answers; both land in the room.
      const proposal = await agent.tool('propose_string', {
        string: proposedString('A kickoff from the desk'),
      });
      expect(proposal.isError, proposal.text).toBe(false);
      const reply = await agent.tool('reply_to_facilitator', {
        text: 'Proposed a two-structure kickoff.',
        inReplyTo: instruction.id,
      });
      expect(reply.isError, reply.text).toBe(false);
      await expect(
        sheet.locator('[data-testid="agent-thread-entry"][data-from="agent"]'),
      ).toContainText('Proposed a two-structure kickoff.', { timeout: 30_000 });
      await expect(room.page.getByTestId('proposal-title')).toHaveText('A kickoff from the desk', {
        timeout: 30_000,
      });

      // --- Removing the agent keeps its thread visible, read-only, marked Removed.
      const agentRow = room.page.getByTestId('flow-roster-entry').filter({ hasText: 'Claude' });
      await agentRow.getByTestId('kick-member').click();
      await agentRow.getByTestId('kick-confirm').click();
      await expect(sheet.getByTestId('agent-removed-badge')).toHaveText('Removed', {
        timeout: 30_000,
      });
      await expect(sheet.getByTestId('agent-instruction-input')).toBeDisabled();
      await expect(sheet.getByTestId('agent-thread-entry').first()).toBeVisible();

      // --- A removed agent is shut out at every layer: its resources and tools refuse, and
      // ask_group cannot put a line in the room's chat.
      await expect.poll(() => agent?.peer.removed ?? false, { timeout: 30_000 }).toBe(true);
      let resourcesRefused = false;
      try {
        await agent.client.readResource({ uri: 'libcon://artifacts' });
      } catch {
        resourcesRefused = true;
      }
      expect(resourcesRefused).toBe(true);
      const asked = await agent.tool('ask_group', { text: 'still here after removal?' });
      expect(asked.isError, asked.text).toBe(true);
      expect(asked.text).toContain('removed this agent');
      const chat = await openSheet(room.page, 'chat');
      await expect(
        chat.getByTestId('message-text').filter({ hasText: 'still here after removal?' }),
      ).toHaveCount(0);
    } finally {
      await agent?.close();
      await room.context.close();
    }
  });

  test('6.4b: a new agent under the name of one that dropped takes over its desk', async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    const room = await newRoom(browser);
    const pageErrors: string[] = [];
    room.page.on('pageerror', (error) => pageErrors.push(error.message));
    let first: ScriptedAgent | null = null;
    let second: ScriptedAgent | null = null;
    try {
      await room.page.getByTestId('open-agent-sheet').click();
      const sheet = room.page.getByTestId('sheet-agent');
      const knockRow = sheet
        .getByTestId('lobby-list')
        .getByRole('listitem')
        .filter({ hasText: 'Claude' });

      // --- The first bridge is admitted, then drops without a rejoin claim (a new process
      // has a new seat). The room keeps its roster entry: nothing removes a departed member.
      first = await joinAgent(room.invite, { name: 'Claude', scope: ['observe', 'design'] });
      await expect(knockRow).toBeVisible({ timeout: 30_000 });
      await knockRow.getByTestId('admit').click();
      const firstPeer = first.peer.peerId;
      await expect
        .poll(() => first?.peer.state.roster.some((member) => member.peer === firstPeer), {
          timeout: 30_000,
        })
        .toBe(true);
      await first.close();
      first = null;

      // --- A second bridge with the same name: two roster members share it. The page must
      // settle on the newer one instead of looping (effect_update_depth_exceeded → 500 page).
      second = await joinAgent(room.invite, { name: 'Claude', scope: ['observe', 'design'] });
      await expect(knockRow).toBeVisible({ timeout: 30_000 });
      await knockRow.getByTestId('admit').click();
      const secondPeer = second.peer.peerId;
      await expect
        .poll(() => second?.peer.state.roster.some((member) => member.peer === secondPeer), {
          timeout: 30_000,
        })
        .toBe(true);
      await expect(room.page.getByTestId('error-status')).toHaveCount(0);

      // --- The desk addresses the newer socket: an instruction reaches the second bridge.
      await sheet.getByTestId('agent-instruction-input').fill('Still there?');
      await sheet.getByTestId('agent-instruction-send').click();
      const waited = await second.tool('wait_for_instruction', { timeoutSeconds: 30 });
      expect(waited.isError, waited.text).toBe(false);
      const received = JSON.parse(waited.text) as { instructions: Array<{ text: string }> };
      expect(received.instructions.map((entry) => entry.text)).toEqual(['Still there?']);
      expect(pageErrors).toEqual([]);
    } finally {
      await first?.close();
      await second?.close();
      await room.context.close();
    }
  });

  test('6.2: an agent without facilitate cannot advance the step', async ({ browser }) => {
    test.setTimeout(240_000);
    const room = await newRoom(browser);
    let agent: ScriptedAgent | null = null;
    try {
      agent = await joinAgent(room.invite, { name: 'Claude', scope: ['observe', 'contribute'] });
      await expect(room.page.getByTestId('knock')).toContainText('Claude');
      await admitFromLobby(room.page, 'Claude');
      await room.page.getByTestId('start-session').click();
      await expect(room.page.getByTestId('step-title')).toHaveText('1 — Think alone');

      const refused = await agent.tool('advance_step', {});
      expect(refused.isError, refused.text).toBe(true);
      expect(refused.text).toContain('missing-capability');
      // Nothing moved for anybody.
      await expect(room.page.getByTestId('step-title')).toHaveText('1 — Think alone');
    } finally {
      await agent?.close();
      await room.context.close();
    }
  });
});
