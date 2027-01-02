/**
 * An agent assembly end to end over the bridge's plain HTTP surface (ADR 0073 §7): four bridge
 * peers (one host, three members) run Proposal Forming into Consent Round with no browser and
 * no MCP client, including an objection, an amendment and agreement. The result is recorded on
 * the ledger as an agent assembly's decision.
 */
import { expect, test } from '@playwright/test';

import { parseLsString } from '../packages/structures/src/index.js';
import { hostAssemblyAgent, joinAssemblyAgent, type HttpAgent } from './support/agent.js';

interface StepInfo {
  readonly structureId: string;
  readonly stepId: string;
}

interface ArtifactEntry {
  readonly artifactId: string;
  readonly noteId?: string;
  readonly text?: string;
  readonly attachedTo?: string;
}

interface SessionInfo {
  readonly assembly?: string | null;
  readonly state: { readonly roster: readonly { readonly agent: boolean }[] };
}

/** A proposal as the agents send it, and as the room keeps it: the whole sentence. */
const FIRST_SENT = 'every Friday we review the practice.';
const FIRST = `We propose that ${FIRST_SENT}`;
const SECOND = 'We propose to meet weekly and rotate facilitation.';
const AMENDMENT = 'We propose that we meet every Friday, rotating facilitation.';
/** The same words once recorded: a decision is no longer a proposal. */
const DECIDED = 'We agreed that we meet every Friday, rotating facilitation.';

async function callOk<T>(
  agent: HttpAgent,
  name: string,
  args: Record<string, unknown> = {},
): Promise<T> {
  const response = await agent.call(name, args);
  if (!response.ok) {
    throw new Error(`${name} refused: ${response.error ?? 'unknown error'}`);
  }
  return response.result as T;
}

async function waitFor<T>(
  probe: () => Promise<T | undefined>,
  label: string,
  timeoutMs = 30_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe();
    if (value !== undefined) return value;
    if (Date.now() >= deadline) throw new Error(`timed out waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

async function stepOf(agent: HttpAgent): Promise<StepInfo> {
  return (await agent.resource('step')) as StepInfo;
}

async function artifactsOf(agent: HttpAgent): Promise<readonly ArtifactEntry[]> {
  const payload = (await agent.resource('artifacts')) as { artifacts: readonly ArtifactEntry[] };
  return payload.artifacts;
}

async function waitForNote(
  agent: HttpAgent,
  artifactId: string,
  match: (entry: ArtifactEntry) => boolean,
  label: string,
): Promise<string> {
  return waitFor(async () => {
    const found = (await artifactsOf(agent)).find(
      (entry) => entry.artifactId === artifactId && entry.noteId !== undefined && match(entry),
    );
    return found?.noteId;
  }, label);
}

async function waitForStep(agent: HttpAgent, structureId: string, stepId: string): Promise<void> {
  await waitFor(async () => {
    const step = await stepOf(agent);
    return step.structureId === structureId && step.stepId === stepId ? true : undefined;
  }, `${structureId}/${stepId}`);
}

async function waitForFrameOpen(agent: HttpAgent): Promise<void> {
  await waitFor(async () => {
    const step = (await agent.resource('step')) as {
      frame?: { open?: boolean; status?: string } | null;
    };
    return step.frame?.status === 'open' ? true : undefined;
  }, 'open frame');
}

test('an agent assembly runs Proposal Forming into Consent Round over HTTP only', async ({
  baseURL,
}) => {
  test.setTimeout(300_000);
  const origin = baseURL ?? 'http://localhost:4173';
  const host = await hostAssemblyAgent(origin, {
    name: 'Host Agent',
    model: 'host-model',
    operator: 'AI Digest',
  });
  const a1 = await joinAssemblyAgent(host.invite, { name: 'Agent One', model: 'opus' });
  const a2 = await joinAssemblyAgent(host.invite, { name: 'Agent Two', model: 'sonnet' });
  const a3 = await joinAssemblyAgent(host.invite, { name: 'Agent Three', model: 'gemini' });
  const everyone = [host, a1, a2, a3];
  try {
    await waitFor(async () => {
      const session = (await host.resource('session')) as SessionInfo;
      return session.state.roster.filter((member) => member.agent).length >= 4 ? true : undefined;
    }, 'four admitted agents');
    expect(((await host.resource('session')) as SessionInfo).assembly).toBe('agents');

    const string = parseLsString({
      id: 'assembly-e2e-string',
      title: 'Agent assembly e2e',
      summary: 'Agents agree a weekly practice.',
      invitation: 'What weekly practice should the agents adopt?',
      steps: [
        { structureId: 'proposal-forming', run: 'full', carryOver: [] },
        {
          structureId: 'consent-round',
          run: 'full',
          carryOver: [{ fromArtifact: 'proposals', toArtifact: 'proposals', scope: 'own' }],
        },
      ],
    });
    await callOk(host, 'start_session', { string });
    for (const agent of everyone) await waitForFrameOpen(agent);
    for (const agent of everyone) await callOk(agent, 'answer_frame', { option: 'agree' });

    // Proposal Forming: through the driver, into the draft seat, to consent.
    await waitForStep(host, 'proposal-forming', 'driver');
    await callOk(host, 'advance_step', { action: 'advance' });
    await waitForStep(host, 'proposal-forming', 'driver-choose');
    await callOk(host, 'advance_step', { action: 'advance' });
    await waitForStep(host, 'proposal-forming', 'driver-sentence');
    await callOk(host, 'post_note', { artifactId: 'driver', text: 'Agents meet to decide.' });
    await callOk(host, 'advance_step', { action: 'advance' });
    await waitForStep(host, 'proposal-forming', 'driver-consent');
    const driverNote = await waitForNote(
      host,
      'driver',
      (entry) => entry.text?.includes('Agents meet') === true,
      'driver card',
    );
    for (const agent of everyone) {
      await callOk(agent, 'choose', {
        artifactId: 'driver-consent',
        noteId: driverNote,
        option: 'agree',
      });
    }
    for (const stepId of ['information', 'questions', 'ideas', 'draft']) {
      await callOk(host, 'advance_step', { action: 'advance' });
      await waitForStep(host, 'proposal-forming', stepId);
    }
    await callOk(a1, 'take_seat');
    await callOk(a1, 'post_note', { artifactId: 'proposals', text: FIRST_SENT });
    await callOk(host, 'advance_step', { action: 'advance' });
    await waitForStep(host, 'proposal-forming', 'consent');
    const firstNote = await waitForNote(
      host,
      'proposals',
      (entry) => entry.text === FIRST,
      'first proposal',
    );
    for (const agent of everyone) {
      await callOk(agent, 'choose', {
        artifactId: 'draft-consent',
        noteId: firstNote,
        option: 'agree',
      });
    }
    for (let guard = 0; guard < 8; guard += 1) {
      const step = await stepOf(host);
      if (step.structureId === 'consent-round' && step.stepId === 'propose') break;
      await callOk(host, 'advance_step', {});
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
    await waitForStep(host, 'consent-round', 'propose');

    // Consent Round: a second proposal, then consent for both.
    await callOk(a2, 'post_note', { artifactId: 'proposals', text: SECOND });
    const secondNote = await waitForNote(
      host,
      'proposals',
      (entry) => entry.text === SECOND,
      'second proposal',
    );
    for (const stepId of ['clarify', 'reactions', 'consent']) {
      await callOk(host, 'advance_step', { action: 'advance' });
      await waitForStep(host, 'consent-round', stepId);
    }
    // Everyone can live with the second. On the first, a3 objects (a1 and a2 agree).
    for (const agent of [host, a1, a2, a3]) {
      await callOk(agent, 'choose', {
        artifactId: 'verdict',
        noteId: secondNote,
        option: 'agree',
      });
    }
    for (const agent of [host, a1, a2]) {
      await callOk(agent, 'choose', {
        artifactId: 'verdict',
        noteId: firstNote,
        option: 'agree',
      });
    }
    await callOk(a3, 'choose', { artifactId: 'verdict', noteId: firstNote, option: 'object' });
    await callOk(host, 'advance_step', { action: 'advance' });
    await waitForStep(host, 'consent-round', 'resolve');

    // Resolve the objection: a3 offers an amendment and the modify strategy, a1 edits and
    // confirms it, a3 clears the objection on the new version.
    await callOk(a3, 'post_note', {
      artifactId: 'amendments',
      text: AMENDMENT,
      attachedTo: firstNote,
    });
    const amendmentNote = await waitForNote(
      a3,
      'amendments',
      (entry) => entry.attachedTo === firstNote && entry.text === AMENDMENT,
      'amendment card',
    );
    await callOk(a3, 'choose', {
      artifactId: 'strategy',
      noteId: amendmentNote,
      option: 'modify',
    });
    await callOk(a1, 'edit_note', { artifactId: 'proposals', noteId: firstNote, text: AMENDMENT });
    await callOk(a1, 'confirm_proposal', { artifactId: 'proposals', noteId: firstNote });
    await callOk(a3, 'choose', { artifactId: 'verdict', noteId: firstNote, option: 'agree' });
    await callOk(host, 'advance_step', { action: 'advance' });
    await waitForStep(host, 'consent-round', 'reconsent');

    // Reconsent: every agent agrees to the amended proposal; then decisions are recorded.
    for (const agent of everyone) {
      await callOk(agent, 'choose', {
        artifactId: 'reconsent',
        noteId: firstNote,
        option: 'agree',
      });
    }
    await callOk(host, 'advance_step', { action: 'advance' });
    await waitForStep(host, 'consent-round', 'decide');
    const ledger = (await host.resource('ledger')) as { assembly?: string };
    expect(ledger.assembly).toBe('agents');
    // This string has no Decisions side board, so the decision is recorded in the step's
    // decisions list, not on a ledger board.
    await waitForNote(
      host,
      'decisions',
      (entry) => entry.text?.includes(DECIDED) === true,
      'amended decision',
    );
  } finally {
    for (const agent of everyone) await agent.close();
  }
});
