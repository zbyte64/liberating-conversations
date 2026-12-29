/**
 * The catalogue's client half in the engine (ADR 0072 §2): the keypair lives in room state as a
 * deterministic consequence of the visibility decision event, is dropped on hidden and handled
 * by ledger, cadence, snapshot and agent redaction; entry building comes only from the charter.
 */
import { describe, expect, it } from 'vitest';

import {
  catalogueEntryOf,
  cloneState,
  fixedClock,
  FlowHost,
  ledgerOf,
  onlineHumanCount,
  redactForAgent,
  SessionHost,
  type CatalogueKeypair,
  type Charter,
  type Command,
  type LsStringPlan,
  type StructurePlan,
} from '../src/index.js';
import { agreeFrame, oneStep } from './fixtures.js';

const NOW = 10_000;
const HOST_SCOPES = [
  'host:admit',
  'host:grant',
  'host:kick',
  'host:settings',
  'contribute',
  'organize',
  'facilitate',
  'design',
  'observe',
  'relay',
];

function consentPlan(): StructurePlan {
  return oneStep({
    id: 'catalogue-consent',
    steps: [
      {
        id: 'propose',
        title: 'Propose',
        prompt: 'Write a proposal.',
        grouping: { kind: 'all' },
        durationMs: 60_000,
        artifacts: [
          {
            id: 'proposals',
            kind: { kind: 'notes', versioned: true, charter: true, review: true },
            multiple: true,
            label: 'Proposal',
            scope: 'participant',
            carry: 'none',
          },
          {
            id: 'verdict',
            kind: {
              kind: 'choice',
              of: 'proposals',
              options: [
                { id: 'agree', label: 'Agree' },
                { id: 'not-yet', label: 'Not yet' },
                { id: 'object', label: 'Object' },
              ],
              consent: true,
            },
            label: 'Consent',
            scope: 'participant',
            carry: 'none',
          },
        ],
        visibility: 'all',
      },
      {
        id: 'decide',
        title: 'Decide',
        prompt: 'Record the decisions.',
        grouping: { kind: 'all' },
        durationMs: 60_000,
        recordDecisions: 'proposals',
        artifacts: [
          {
            id: 'proposals',
            kind: { kind: 'notes', versioned: true, charter: true, review: true },
            multiple: true,
            label: 'Proposal',
            scope: 'participant',
            carry: 'none',
          },
        ],
        visibility: 'all',
      },
    ],
  });
}

function stringOf(
  plan: StructurePlan,
  options: { readonly cadence?: boolean; readonly entries?: number } = {},
): LsStringPlan {
  return {
    id: `string-${plan.id}`,
    title: 'Catalogue test',
    summary: 'One fixture.',
    invitation: 'What shall we publish?',
    ...(options.cadence === true
      ? { cadence: { every: 'week' as const, start: 'hand' as const } }
      : {}),
    boards: [{ id: 'decisions', label: 'Decisions', prompt: 'What we decided', keep: true }],
    steps: Array.from({ length: options.entries ?? 1 }, () => ({
      structureId: plan.id,
      run: 'full' as const,
      carryOver: [],
    })),
    structures: [plan],
  };
}

function keypair(seed: number): CatalogueKeypair {
  return {
    publicKey: `public-key-${seed}`,
    privateKey: `private-key-${seed}`,
  };
}

function makeHost(
  options: {
    readonly cadence?: boolean;
    readonly entries?: number;
    readonly ledger?: ReturnType<typeof ledgerOf>;
  } = {},
) {
  const host = new SessionHost({
    sessionId: 'catalogue-room',
    stateHost: 'host',
    clock: fixedClock(NOW),
    rateLimit: { burst: 5000, perSecond: 5000 },
    generateCatalogueKey: async () => keypair(1),
  });
  host.addMember({
    peer: 'host',
    name: 'Host',
    capabilities: HOST_SCOPES,
    agent: false,
    joinedAt: 0,
  });
  host.addMember({
    peer: 'ada',
    name: 'Ada',
    capabilities: ['contribute'],
    agent: false,
    joinedAt: 1,
  });
  const started = host.run('host', {
    type: 'start',
    string: stringOf(consentPlan(), options),
    ...(options.ledger !== undefined ? { ledger: options.ledger } : {}),
  });
  if (!started.accepted) throw new Error(`${started.reason}: ${started.detail}`);
  agreeFrame(host);
  return host;
}

async function recordListed(host: SessionHost, value: 'listed' | 'hidden'): Promise<void> {
  const text = `We propose ${value}.`;
  const posted = host.run('host', {
    type: 'postNote',
    artifactId: 'proposals',
    text,
    charter: { field: 'visibility', value },
    review: '2027-01-01',
  });
  if (!posted.accepted) throw new Error(`${posted.reason}: ${posted.detail}`);
  const proposal = host.state.artifacts.find(
    (card) => card.artifactId === 'proposals' && card.text === text,
  );
  if (proposal?.noteId === undefined) throw new Error('proposal card missing');
  for (const peer of ['host', 'ada']) {
    const chosen = host.run(peer, {
      type: 'choose',
      artifactId: 'verdict',
      noteId: proposal.noteId,
      option: 'agree',
    });
    if (!chosen.accepted) throw new Error(`${chosen.reason}: ${chosen.detail}`);
  }
  const result = await host.runAsync('host', { type: 'advanceStep' });
  if (!result.accepted) throw new Error(`${result.reason}: ${result.detail}`);
}

/** A ledger carrying the other agreed charter fields (name, aim, languages, size, join rule). */
function charterLedger(overrides: Partial<Record<'name' | 'aim' | 'joinRule', string>> = {}) {
  return {
    format: 'libcon.ledger' as const,
    version: '0.1' as const,
    roomId: 'catalogue-room',
    exportedAt: NOW,
    boards: [
      {
        id: 'decisions',
        label: 'Decisions',
        entries: [
          {
            text: 'Name',
            by: { name: 'Host', peer: 'host' },
            at: NOW,
            review: '2027-01-01',
            charter: { field: 'name' as const, value: overrides.name ?? 'Garden Circle' },
          },
          {
            text: 'Aim',
            by: { name: 'Host', peer: 'host' },
            at: NOW,
            review: '2027-01-01',
            charter: {
              field: 'aim' as const,
              value: overrides.aim ?? 'Grow food together.',
            },
          },
          {
            text: 'Languages',
            by: { name: 'Host', peer: 'host' },
            at: NOW,
            review: '2027-01-01',
            charter: { field: 'languages' as const, value: ['en', 'fr-CA'] },
          },
          {
            text: 'Size',
            by: { name: 'Host', peer: 'host' },
            at: NOW,
            review: '2027-01-01',
            charter: { field: 'size' as const, value: 12 },
          },
          {
            text: 'Join rule',
            by: { name: 'Host', peer: 'host' },
            at: NOW,
            review: '2027-01-01',
            charter: {
              field: 'joinRule' as const,
              value: (overrides.joinRule ?? 'invite') as 'invite' | 'knock',
            },
          },
        ],
      },
    ],
    commitments: [],
  };
}

async function nextEntry(host: SessionHost): Promise<void> {
  const finished = host.run('host', { type: 'finishStructure' });
  if (!finished.accepted) throw new Error(`${finished.reason}: ${finished.detail}`);
  const next = host.run('host', { type: 'nextStructure' });
  if (!next.accepted) throw new Error(`${next.reason}: ${next.detail}`);
}

describe('catalogue keypair in room state (ADR 0072 §2)', () => {
  it('generates a keypair on a listed decision, carries it on the event, and drops it on hidden', async () => {
    const keys: CatalogueKeypair[] = [keypair(1), keypair(2)];
    let next = 0;
    const host = new SessionHost({
      sessionId: 'catalogue-room',
      stateHost: 'host',
      clock: fixedClock(NOW),
      rateLimit: { burst: 5000, perSecond: 5000 },
      generateCatalogueKey: async () => keys[next++] ?? keypair(99),
    });
    host.addMember({
      peer: 'host',
      name: 'Host',
      capabilities: HOST_SCOPES,
      agent: false,
      joinedAt: 0,
    });
    host.addMember({
      peer: 'ada',
      name: 'Ada',
      capabilities: ['contribute'],
      agent: false,
      joinedAt: 1,
    });
    host.run('host', {
      type: 'start',
      string: stringOf(consentPlan(), { entries: 3 }),
      ledger: charterLedger(),
    });
    agreeFrame(host);

    // A proposal card that mentions hidden changes nothing; no key exists yet.
    host.run('host', {
      type: 'postNote',
      artifactId: 'proposals',
      text: 'We could stay hidden.',
      charter: { field: 'visibility', value: 'hidden' },
      review: '2027-01-01',
    });
    expect(host.state.catalogue).toBeUndefined();

    // First listed decision: keypair 1, with the event carrying it.
    await recordListed(host, 'listed');
    expect(host.state.catalogue).toEqual(keypair(1));

    // A later hidden decision drops it.
    await nextEntry(host);
    await recordListed(host, 'hidden');
    expect(host.state.catalogue).toBeUndefined();

    // A new listed decision mints a new keypair (and therefore a new entry id).
    await nextEntry(host);
    await recordListed(host, 'listed');
    expect(host.state.catalogue).toEqual(keypair(2));
    expect(host.state.catalogue?.publicKey).not.toBe(keypair(1).publicKey);
  });

  it('puts the keypair on the decision event itself so reducers stay deterministic', async () => {
    const host = new SessionHost({
      sessionId: 'catalogue-room',
      stateHost: 'host',
      clock: fixedClock(NOW),
      rateLimit: { burst: 5000, perSecond: 5000 },
      generateCatalogueKey: async () => keypair(7),
    });
    host.addMember({
      peer: 'host',
      name: 'Host',
      capabilities: HOST_SCOPES,
      agent: false,
      joinedAt: 0,
    });
    host.addMember({
      peer: 'ada',
      name: 'Ada',
      capabilities: ['contribute'],
      agent: false,
      joinedAt: 1,
    });
    host.run('host', { type: 'start', string: stringOf(consentPlan()) });
    agreeFrame(host);
    const text = 'We list ourselves.';
    host.run('host', {
      type: 'postNote',
      artifactId: 'proposals',
      text,
      charter: { field: 'visibility', value: 'listed' },
      review: '2027-01-01',
    });
    const note = host.state.artifacts.find((card) => card.text === text)?.noteId as string;
    for (const peer of ['host', 'ada']) {
      host.run(peer, { type: 'choose', artifactId: 'verdict', noteId: note, option: 'agree' });
    }
    const result = await host.runAsync('host', { type: 'advanceStep' });
    expect(result.accepted).toBe(true);
    if (!result.accepted) return;
    const decision = result.events
      .map((entry) => entry.event)
      .find(
        (event): event is Extract<typeof event, { type: 'artifactPosted' }> =>
          event.type === 'artifactPosted' &&
          event.artifact.charter?.field === 'visibility' &&
          event.artifact.charter.value === 'listed',
      );
    expect(decision?.catalogueKey).toEqual(keypair(7));
    expect(host.state.catalogue).toEqual(keypair(7));
  });

  it('redacts the keypair from agents, the ledger, clones and carries it through cadence', async () => {
    const host = makeHost({ cadence: true, ledger: charterLedger() });
    await recordListed(host, 'listed');
    const keys = host.state.catalogue;
    expect(keys).toBeDefined();

    const agentView = redactForAgent(host.state, 'bot');
    expect(agentView.catalogue).toBeUndefined();

    const cloned = cloneState(host.state);
    expect(cloned.catalogue).toEqual(keys);
    expect(JSON.stringify(ledgerOf(host.state))).not.toContain(keys?.privateKey ?? 'never');

    // Cadence starts the next run from the ledger seed but keeps the room's keypair.
    host.run('host', { type: 'finishStructure' });
    host.run('host', { type: 'startNextRun' });
    agreeFrame(host);
    expect(host.state.catalogue).toEqual(keys);
  });

  it('never sends the catalogue keypair to an agent over the flow event stream', async () => {
    const sent: Array<{ readonly peer: string; readonly body: Record<string, unknown> }> = [];
    const flow = new FlowHost({
      sessionId: 'catalogue-rich',
      stateHost: 'host',
      transport: {
        send: (peer, body) => sent.push({ peer, body }),
        broadcast: (body) => sent.push({ peer: '*', body }),
      },
      clock: fixedClock(NOW),
    });
    flow.admitMember({
      peer: 'bot',
      name: 'Bot',
      capabilities: ['observe'],
      agent: true,
      joinedAt: 1,
    });
    flow.run('host', { type: 'start', string: stringOf(consentPlan()) });
    expect(flow.state.frame?.status).toBe('open');
    // Frame agreement by host only; the bot is an agent in a people room and does not answer.
    flow.run('host', { type: 'answerFrame', option: 'agree' });
    // Record a listed decision via the async host path.
    flow.run('host', {
      type: 'postNote',
      artifactId: 'proposals',
      text: 'We list.',
      charter: { field: 'visibility', value: 'listed' },
      review: '2027-01-01',
    });
    const note = flow.state.artifacts.find((card) => card.text === 'We list.')?.noteId as string;
    flow.run('host', { type: 'choose', artifactId: 'verdict', noteId: note, option: 'agree' });
    const advanced = await flow.runAsync('host', { type: 'advanceStep' });
    expect(advanced.accepted).toBe(true);
    expect(flow.state.catalogue).toBeDefined();
    const agentBodies = sent.filter((entry) => entry.peer === 'bot');
    expect(JSON.stringify(agentBodies)).not.toContain(flow.state.catalogue?.privateKey ?? '');
    expect(JSON.stringify(agentBodies)).not.toContain('catalogueKey');
    // The host's own snapshot still has the keypair; the agent's redacted snapshot does not.
    expect(flow.state.catalogue?.publicKey).toBeDefined();
  });
});

describe('catalogueEntryOf (ADR 0072 §2–§3)', () => {
  it('returns null unless the charter agrees listed, and builds only charter, roster and presence fields', async () => {
    const host = makeHost({ ledger: charterLedger() });
    expect(catalogueEntryOf(host.state, 2)).toBeNull();
    await recordListed(host, 'listed');
    const entry = catalogueEntryOf(host.state, 2);
    expect(entry).toEqual({
      name: 'Garden Circle',
      aim: 'Grow food together.',
      assembly: false,
      languages: ['en', 'fr-CA'],
      members: 2,
      cap: 12,
      joinRule: 'invite',
      online: 2,
    });

    // An agent member and an out-of-range online count never change the member count.
    host.knock({ peer: 'guest-1', name: 'Guest', agent: true });
    expect(catalogueEntryOf(host.state, 99)?.members).toBe(2);
    expect(catalogueEntryOf(host.state, 99)?.online).toBe(2);
  });

  it('requires the knock-only door for knock groups and labels agent assemblies', async () => {
    const host = makeHost({ ledger: charterLedger({ joinRule: 'knock' }) });
    await recordListed(host, 'listed');
    expect(catalogueEntryOf(host.state, 1)).toBeNull();
    const knock = { roomId: 'rAbCdEfGhIjKlMnOpQrStUv', knockKey: 'A'.repeat(43) };
    expect(catalogueEntryOf(host.state, 1, { knock })).toMatchObject({
      joinRule: 'knock',
      knock,
      assembly: false,
    });

    const assembly = makeHost({ ledger: charterLedger() });
    await recordListed(assembly, 'listed');
    const assemblyState = { ...assembly.state, assembly: 'agents' as const };
    expect(catalogueEntryOf(assemblyState, 1)?.assembly).toBe(true);
  });

  it('counts only connected human members online', () => {
    const host = makeHost();
    host.admitMember({
      peer: 'bot',
      name: 'Bot',
      capabilities: ['observe'],
      agent: true,
      joinedAt: 10,
    });
    const present = new Set(['host', 'bot']);
    expect(onlineHumanCount(host.state, (peer) => present.has(peer))).toBe(1);
    present.add('ada');
    expect(onlineHumanCount(host.state, (peer) => present.has(peer))).toBe(2);
  });
});
