/**
 * Sources on cards and `part-of` bundles (ADR 0074): a notes artifact that declares `sources`
 * takes an https link and/or a short citation on each card, kept and hidden with the card; a
 * links artifact with a `wholes` zone lets one part belong to many bundles.
 */
import { describe, expect, it } from 'vitest';

import {
  bundlesOf,
  DEFAULT_MEMBER_CAPABILITIES,
  fixedClock,
  HOST_CAPABILITIES,
  linesOf,
  redactEventForViewer,
  redactStateForViewer,
  SessionHost,
  type Artifact,
  type Command,
  type LsStringPlan,
  type SessionMember,
  type StructurePlan,
} from '../src/index.js';
import { agreeFrame, oneStep } from './fixtures.js';

function member(peer: string, name: string, agent = false): SessionMember {
  return {
    peer,
    name,
    capabilities: [...HOST_CAPABILITIES, ...DEFAULT_MEMBER_CAPABILITIES],
    agent,
    joinedAt: 0,
  };
}

function hostFor(plan: StructurePlan): SessionHost {
  const host = new SessionHost({
    sessionId: 'sources-bundles',
    stateHost: 'host',
    clock: fixedClock(10_000),
    rateLimit: { burst: 1000, perSecond: 1000 },
  });
  host.addMember(member('host', 'Host'));
  host.addMember({ ...member('ada', 'Ada'), capabilities: [...DEFAULT_MEMBER_CAPABILITIES] });
  host.addMember({ ...member('bo', 'Bo'), capabilities: [...DEFAULT_MEMBER_CAPABILITIES] });
  host.addMember({
    peer: 'agent',
    name: 'Agent',
    capabilities: ['observe', 'contribute', 'relay', 'facilitate'],
    agent: true,
    joinedAt: 1,
  });
  const string: LsStringPlan = {
    id: plan.id,
    title: plan.title,
    summary: plan.summary,
    invitation: plan.invitation,
    steps: [{ structureId: plan.id, run: 'full', carryOver: [] }],
    structures: [plan],
  };
  const started = host.run('host', { type: 'start', structureId: plan.id, string });
  if (!started.accepted) throw new Error(`start refused: ${started.reason}`);
  agreeFrame(host);
  return host;
}

function accept(host: SessionHost, from: string, command: Command) {
  const result = host.run(from, command);
  if (!result.accepted)
    throw new Error(`${command.type} refused: ${result.reason} ${result.detail}`);
  return result;
}

function refusal(host: SessionHost, from: string, command: Command): string {
  const result = host.run(from, command);
  if (result.accepted) throw new Error(`${command.type} was accepted`);
  expect(result.reason).toBe('invalid');
  return result.detail ?? '';
}

function cardBy(host: SessionHost, owner: string, text: string): Artifact {
  const card = host.state.artifacts.find(
    (value) => value.owner === owner && value.text === text && value.noteId !== undefined,
  );
  if (card === undefined) throw new Error(`no card ${text}`);
  return card;
}

const SOURCED = (sources: 'optional' | 'required', held = false): StructurePlan =>
  oneStep({
    id: `sourced-${sources}${held ? '-held' : ''}`,
    steps: [
      {
        id: 'evidence',
        title: 'Evidence',
        prompt: 'Write what you know and where it comes from.',
        grouping: { kind: 'solo' },
        durationMs: 60_000,
        artifacts: [
          {
            id: 'facts',
            kind: { kind: 'notes', sources },
            label: 'Facts',
            scope: 'participant',
            carry: 'own',
            ...(held ? { held: true } : {}),
          },
          {
            id: 'plain',
            kind: { kind: 'notes' },
            label: 'Plain',
            scope: 'participant',
            carry: 'none',
          },
        ],
        visibility: 'all',
      },
      {
        id: 'review',
        title: 'Review',
        prompt: 'Read them back.',
        grouping: { kind: 'solo' },
        durationMs: 60_000,
        artifacts: [
          {
            id: 'facts',
            kind: { kind: 'notes', sources },
            label: 'Facts',
            scope: 'participant',
            carry: 'own',
          },
        ],
        visibility: 'all',
      },
    ],
  });

describe('card sources', () => {
  it('stores an https link and a citation, the parsed href kept', () => {
    const host = hostFor(SOURCED('optional'));
    accept(host, 'ada', {
      type: 'postNote',
      artifactId: 'facts',
      text: 'Rivals ship in 3 days',
      source: { url: ' https://example.org/report#p2 ', cite: ' their 2026 annual report ' },
    });
    expect(cardBy(host, 'ada', 'Rivals ship in 3 days').source).toEqual({
      url: 'https://example.org/report#p2',
      cite: 'their 2026 annual report',
    });
    accept(host, 'ada', {
      type: 'postNote',
      artifactId: 'facts',
      text: 'Tenants want a hall',
      source: { cite: 'tenant interview, 12 Dec' },
    });
    expect(cardBy(host, 'ada', 'Tenants want a hall').source).toEqual({
      cite: 'tenant interview, 12 Dec',
    });
  });

  it('refuses other schemes, credentials, long links, bad cites and empty sources', () => {
    const host = hostFor(SOURCED('optional'));
    const post = (source: { url?: string; cite?: string }): string =>
      refusal(host, 'ada', { type: 'postNote', artifactId: 'facts', text: 'claim', source });
    for (const url of [
      'http://example.org/',
      'javascript:alert(1)',
      'data:text/html,hi',
      'ftp://example.org/file',
      'example.org',
    ]) {
      expect(post({ url })).toMatch(/https/);
    }
    expect(post({ url: 'https://user:pw@example.org/' })).toMatch(/user name or password/);
    expect(post({ url: 'https://user@example.org/' })).toMatch(/user name or password/);
    expect(post({ url: `https://example.org/${'a'.repeat(500)}` })).toMatch(/at most 500/);
    expect(post({ cite: 'c'.repeat(121) })).toMatch(/at most 120/);
    expect(post({ cite: 'two\nlines' })).toMatch(/one line/);
    expect(post({})).toMatch(/needs a link, a citation, or both/);
    expect(post({ url: '  ', cite: '' })).toMatch(/needs a link, a citation, or both/);
    expect(host.state.artifacts.filter((value) => value.artifactId === 'facts')).toHaveLength(0);
  });

  it('refuses a source on an artifact that does not declare sources', () => {
    const host = hostFor(SOURCED('optional'));
    expect(
      refusal(host, 'ada', {
        type: 'postNote',
        artifactId: 'plain',
        text: 'claim',
        source: { cite: 'somewhere' },
      }),
    ).toMatch(/does not take a source/);
    accept(host, 'ada', { type: 'postNote', artifactId: 'plain', text: 'plain claim' });
    const plain = cardBy(host, 'ada', 'plain claim');
    expect(
      refusal(host, 'ada', {
        type: 'editNote',
        artifactId: 'plain',
        noteId: plain.noteId as string,
        text: 'plain claim',
        source: { cite: 'somewhere' },
      }),
    ).toMatch(/does not take a source/);
  });

  it('refuses a card without a source on a required board, and clearing it there', () => {
    const host = hostFor(SOURCED('required'));
    expect(refusal(host, 'ada', { type: 'postNote', artifactId: 'facts', text: 'unsourced' })).toBe(
      'this board asks where each card comes from',
    );
    accept(host, 'ada', {
      type: 'postNote',
      artifactId: 'facts',
      text: 'sourced',
      source: { cite: 'the minutes' },
    });
    const card = cardBy(host, 'ada', 'sourced');
    expect(
      refusal(host, 'ada', {
        type: 'editNote',
        artifactId: 'facts',
        noteId: card.noteId as string,
        text: 'sourced',
        source: null,
      }),
    ).toBe('this board asks where each card comes from');
  });

  it('edits, keeps and clears a source with editNote', () => {
    const host = hostFor(SOURCED('optional'));
    accept(host, 'ada', {
      type: 'postNote',
      artifactId: 'facts',
      text: 'claim',
      source: { cite: 'first' },
    });
    const noteId = cardBy(host, 'ada', 'claim').noteId as string;
    accept(host, 'ada', { type: 'editNote', artifactId: 'facts', noteId, text: 'claim, edited' });
    expect(cardBy(host, 'ada', 'claim, edited').source).toEqual({ cite: 'first' });
    accept(host, 'ada', {
      type: 'editNote',
      artifactId: 'facts',
      noteId,
      text: 'claim, edited',
      source: { url: 'https://example.org/second' },
    });
    expect(cardBy(host, 'ada', 'claim, edited').source).toEqual({
      url: 'https://example.org/second',
    });
    accept(host, 'ada', {
      type: 'editNote',
      artifactId: 'facts',
      noteId,
      text: 'claim, edited',
      source: null,
    });
    expect(cardBy(host, 'ada', 'claim, edited').source).toBeUndefined();
  });

  it('lets a relayer edit a source for the author, never an agent on its own for another', () => {
    const host = hostFor(SOURCED('optional'));
    accept(host, 'agent', {
      type: 'postNote',
      artifactId: 'facts',
      text: 'relayed claim',
      source: { cite: 'what Ada said' },
      relayFor: 'ada',
    });
    const relayed = cardBy(host, 'ada', 'relayed claim');
    expect(relayed.source).toEqual({ cite: 'what Ada said' });
    accept(host, 'agent', {
      type: 'editNote',
      artifactId: 'facts',
      noteId: relayed.noteId as string,
      text: 'relayed claim',
      source: { cite: 'what Ada said, corrected' },
      relayFor: 'ada',
    });
    expect(cardBy(host, 'ada', 'relayed claim').source).toEqual({
      cite: 'what Ada said, corrected',
    });
    expect(
      refusal(host, 'agent', {
        type: 'postNote',
        artifactId: 'facts',
        text: 'for Bo',
        forOwner: 'bo',
        source: { cite: 'the agent’s guess' },
      }),
    ).toMatch(/agent never adds a source/);
    // An agent may still write for somebody without a source.
    accept(host, 'agent', {
      type: 'postNote',
      artifactId: 'facts',
      text: 'for Bo',
      forOwner: 'bo',
    });
    expect(cardBy(host, 'bo', 'for Bo').source).toBeUndefined();
  });

  it('carries the source to the next step with the card', () => {
    const host = hostFor(SOURCED('optional'));
    accept(host, 'ada', {
      type: 'postNote',
      artifactId: 'facts',
      text: 'carried claim',
      source: { url: 'https://example.org/', cite: 'the site' },
    });
    accept(host, 'host', { type: 'advanceStep' });
    const carried = host.state.artifacts.find(
      (value) => value.stepId === 'review' && value.text === 'carried claim',
    );
    expect(carried?.source).toEqual({ url: 'https://example.org/', cite: 'the site' });
  });

  it('hides a held card’s source from everyone but its author', () => {
    const host = hostFor(SOURCED('optional', true));
    const posted = accept(host, 'ada', {
      type: 'postNote',
      artifactId: 'facts',
      text: 'held claim',
      source: { url: 'https://example.org/secret', cite: 'a secret' },
    });
    const event = posted.events?.[0]?.event;
    if (event === undefined || event.type !== 'artifactPosted') throw new Error('no event');
    const forBo = redactEventForViewer(host.state, event, 'bo');
    if (forBo.type !== 'artifactPosted') throw new Error('wrong event');
    expect(forBo.artifact.text).toBe('');
    expect(forBo.artifact.source).toBeUndefined();
    const forAda = redactEventForViewer(host.state, event, 'ada');
    if (forAda.type !== 'artifactPosted') throw new Error('wrong event');
    expect(forAda.artifact.source).toEqual({ url: 'https://example.org/secret', cite: 'a secret' });
    const boState = redactStateForViewer(host.state, 'bo');
    expect(JSON.stringify(boState)).not.toContain('example.org/secret');
    const adaState = redactStateForViewer(host.state, 'ada');
    expect(JSON.stringify(adaState)).toContain('example.org/secret');
  });

  it('hides everything an author wrote beside a held card’s words, not just the source', () => {
    const host = hostFor(SOURCED('optional', true));
    const root = accept(host, 'ada', { type: 'postNote', artifactId: 'facts', text: 'root' });
    const rootEvent = root.events?.[0]?.event;
    if (rootEvent?.type !== 'artifactPosted') throw new Error('no event');
    const reply = accept(host, 'ada', {
      type: 'postNote',
      artifactId: 'facts',
      text: 'held reply',
      ink: 3,
      replyTo: rootEvent.artifact.noteId,
    });
    const event = reply.events?.[0]?.event;
    if (event?.type !== 'artifactPosted') throw new Error('no event');
    expect(event.artifact).toMatchObject({ ink: 3, replyTo: rootEvent.artifact.noteId });
    const forBo = redactEventForViewer(host.state, event, 'bo');
    if (forBo.type !== 'artifactPosted') throw new Error('wrong event');
    expect(forBo.artifact).toMatchObject({ text: '', held: true, owner: 'ada' });
    expect(forBo.artifact.noteId).toBe(event.artifact.noteId);
    expect(forBo.artifact.ink).toBeUndefined();
    expect(forBo.artifact.replyTo).toBeUndefined();
    const forAda = redactEventForViewer(host.state, event, 'ada');
    expect(forAda).toEqual(event);
  });

  it('reads a source in readable lines as cite and host', () => {
    const plan = SOURCED('optional');
    const host = hostFor(plan);
    accept(host, 'ada', {
      type: 'postNote',
      artifactId: 'facts',
      text: 'with both',
      source: { url: 'https://reports.example.org/2026', cite: 'annual report' },
    });
    accept(host, 'ada', {
      type: 'postNote',
      artifactId: 'facts',
      text: 'link only',
      source: { url: 'https://example.net/a' },
    });
    accept(host, 'ada', {
      type: 'postNote',
      artifactId: 'facts',
      text: 'cite only',
      source: { cite: 'a phone call' },
    });
    const step = plan.steps[0];
    const declared = step?.artifacts.find((artifact) => artifact.id === 'facts');
    if (step === undefined || declared === undefined) throw new Error('no plan');
    const values = host.state.artifacts.filter((value) => value.artifactId === 'facts');
    expect(linesOf(host.state, declared, values, values, step.artifacts)).toEqual([
      'with both (source: annual report, reports.example.org)',
      'link only (source: example.net)',
      'cite only (source: a phone call)',
    ]);
  });
});

const BUNDLES: StructurePlan = oneStep({
  id: 'bundling',
  steps: [
    {
      id: 'bundle',
      title: 'Bundle',
      prompt: 'Bundle value fragments into offerings.',
      grouping: { kind: 'all' },
      durationMs: 60_000,
      artifacts: [
        {
          id: 'values',
          kind: {
            kind: 'notes',
            sources: 'optional',
            zones: [
              { id: 'fragments', label: 'Fragments' },
              { id: 'offerings', label: 'Offerings' },
            ],
          },
          label: 'Values',
          scope: 'participant',
          carry: 'own',
        },
        {
          id: 'bundling',
          kind: { kind: 'links', between: 'values', relations: ['part-of'], wholes: 'offerings' },
          label: 'Bundles',
          scope: 'group',
          carry: 'group',
        },
      ],
      visibility: 'all',
    },
  ],
});

function card(host: SessionHost, from: string, text: string, zone: string): string {
  accept(host, from, { type: 'postNote', artifactId: 'values', text, zone });
  return cardBy(host, from, text).noteId as string;
}

function partOf(from: string, to: string): Command {
  return { type: 'link', artifactId: 'bundling', from, to, relation: 'part-of' };
}

describe('part-of bundles', () => {
  it('links a part outside the wholes zone to a whole inside it, and nothing else', () => {
    const host = hostFor(BUNDLES);
    const smaller = card(host, 'ada', 'smaller', 'fragments');
    const lighter = card(host, 'bo', 'lighter', 'fragments');
    const anywhere = card(host, 'ada', 'play anywhere', 'offerings');
    const travel = card(host, 'bo', 'travel kit', 'offerings');
    accept(host, 'bo', partOf(smaller, anywhere));
    // Link identity is unordered: two cards can never each be part of the other.
    expect(refusal(host, 'ada', partOf(anywhere, smaller))).toMatch(/already linked/);
    expect(refusal(host, 'ada', partOf(smaller, lighter))).toMatch(/bundle/);
    expect(refusal(host, 'ada', partOf(travel, anywhere))).toMatch(/bundle/);
    // One fragment backs two offerings: the many-to-many case.
    accept(host, 'ada', partOf(smaller, travel));
    accept(host, 'ada', partOf(lighter, travel));
    expect(refusal(host, 'ada', partOf(smaller, travel))).toMatch(/already linked/);
    const links = host.state.artifacts.filter((value) => value.artifactId === 'bundling');
    expect(links.map((value) => value.owner)).toEqual(['bo', 'ada', 'ada']);
    const cards = host.state.artifacts.filter((value) => value.artifactId === 'values');
    const bundles = bundlesOf(links, cards);
    expect(bundles.map((bundle) => [bundle.whole.text, bundle.parts.map((p) => p.text)])).toEqual([
      ['play anywhere', ['smaller']],
      ['travel kit', ['smaller', 'lighter']],
    ]);
  });

  it('refuses a 13th part on one whole', () => {
    const host = hostFor(BUNDLES);
    const whole = card(host, 'ada', 'offering', 'offerings');
    for (let index = 1; index <= 12; index += 1) {
      accept(host, 'ada', partOf(card(host, 'ada', `part ${index}`, 'fragments'), whole));
    }
    const thirteenth = card(host, 'ada', 'part 13', 'fragments');
    expect(refusal(host, 'ada', partOf(thirteenth, whole))).toBe('a bundle holds at most 12 parts');
    // The part itself may still join another whole.
    accept(host, 'ada', partOf(thirteenth, card(host, 'ada', 'second offering', 'offerings')));
  });

  it('refuses moves that would turn a bundle into a fragment or a part into a bundle', () => {
    const host = hostFor(BUNDLES);
    const part = card(host, 'ada', 'smaller', 'fragments');
    const whole = card(host, 'ada', 'play anywhere', 'offerings');
    const loose = card(host, 'ada', 'loose', 'fragments');
    const link = accept(host, 'bo', partOf(part, whole));
    const move = (noteId: string, zone: string): Command => ({
      type: 'moveNote',
      artifactId: 'values',
      noteId,
      zone,
    });
    expect(refusal(host, 'ada', move(whole, 'fragments'))).toMatch(/unlink its parts first/);
    expect(refusal(host, 'ada', move(part, 'offerings'))).toMatch(/unlink it from its bundles/);
    // A card with no links moves freely, and a position-only move of a whole is fine.
    accept(host, 'ada', move(loose, 'offerings'));
    accept(host, 'ada', { type: 'moveNote', artifactId: 'values', noteId: whole, x: 0.5, y: 0.5 });
    // Unlinking frees both.
    const linkEvent = link.events?.[0]?.event;
    if (linkEvent === undefined || linkEvent.type !== 'artifactPosted') throw new Error('no link');
    accept(host, 'bo', {
      type: 'deleteNote',
      artifactId: 'bundling',
      noteId: linkEvent.artifact.noteId as string,
    });
    accept(host, 'ada', move(whole, 'fragments'));
    accept(host, 'ada', move(part, 'offerings'));
  });

  it('skips links with a torn-off end in readable lines and bundles', () => {
    const host = hostFor(BUNDLES);
    const smaller = card(host, 'ada', 'smaller', 'fragments');
    const lighter = card(host, 'ada', 'lighter', 'fragments');
    const whole = card(host, 'bo', 'travel kit', 'offerings');
    accept(host, 'bo', partOf(smaller, whole));
    accept(host, 'bo', partOf(lighter, whole));
    accept(host, 'ada', { type: 'deleteNote', artifactId: 'values', noteId: lighter });
    const step = BUNDLES.steps[0];
    const declared = step?.artifacts.find((artifact) => artifact.id === 'bundling');
    if (step === undefined || declared === undefined) throw new Error('no plan');
    const links = host.state.artifacts.filter((value) => value.artifactId === 'bundling');
    expect(links).toHaveLength(2);
    expect(linesOf(host.state, declared, links, host.state.outputs, step.artifacts)).toEqual([
      '“smaller” part-of “travel kit”',
    ]);
    const cards = host.state.artifacts.filter((value) => value.artifactId === 'values');
    expect(bundlesOf(links, cards).map((bundle) => bundle.parts.map((p) => p.text))).toEqual([
      ['smaller'],
    ]);
  });
});

describe('plan validation', () => {
  it('refuses wholes without part-of, or naming a zone the between artifact lacks', () => {
    const steps = (kind: Record<string, unknown>) => [
      {
        id: 'bundle',
        title: 'Bundle',
        prompt: 'Bundle.',
        grouping: { kind: 'all' as const },
        durationMs: 60_000,
        artifacts: [
          {
            id: 'values',
            kind: { kind: 'notes' as const, zones: [{ id: 'offerings', label: 'Offerings' }] },
            label: 'Values',
            scope: 'participant' as const,
            carry: 'own' as const,
          },
          {
            id: 'bundling',
            kind: kind as never,
            label: 'Bundles',
            scope: 'group' as const,
            carry: 'group' as const,
          },
        ],
        visibility: 'all' as const,
      },
    ];
    expect(() =>
      oneStep({
        steps: steps({
          kind: 'links',
          between: 'values',
          relations: ['knows'],
          wholes: 'offerings',
        }),
      }),
    ).toThrow(/part-of/);
    expect(() =>
      oneStep({
        steps: steps({ kind: 'links', between: 'values', relations: ['part-of'], wholes: 'nope' }),
      }),
    ).toThrow(/not a zone/);
  });
});
