/**
 * Why a proposal the decide step did not record stayed open (`openBecause`): counts and a reason
 * on each unrecorded proposal card, absent on the recorded ones.
 */
import { describe, expect, it } from 'vitest';
import { build, type ConsentCardState } from '@libcon/engine';

import { FlowSession, planForStructure } from '../src/flow-session.js';
import type { FlowView } from '../src/view/types.js';
import { openBecauseOf } from '../src/verdict.js';
import { agreeFrame } from './frame.js';

function room(): Map<string, FlowSession> {
  const sessions = new Map<string, FlowSession>();
  for (const peer of ['host', 'ada', 'bo']) {
    sessions.set(
      peer,
      new FlowSession({
        role: peer === 'host' ? 'state-host' : 'participant',
        ownPeerId: peer,
        sessionId: 'open-because',
        transport: {
          send: (to: string, body: Record<string, unknown>) =>
            sessions.get(to)?.receive(peer, body),
          broadcast: (body: Record<string, unknown>) => {
            for (const [other, session] of sessions) {
              if (other !== peer) session.receive(peer, body);
            }
          },
        },
        now: () => 10_000,
      }),
    );
  }
  const host = sessions.get('host');
  if (!host) throw new Error('no host');
  host.admitPeer('ada', 'Ada', ['observe', 'contribute']);
  host.admitPeer('bo', 'Bo', ['observe', 'contribute']);
  sessions.get('ada')?.resync();
  sessions.get('bo')?.resync();
  host.command(build.startString(planForStructure('consent-round')));
  agreeFrame(host);
  return sessions;
}

function cardOf(view: FlowView, text: string) {
  return view.artifacts.find(
    (artifact) =>
      artifact.artifactId === 'proposals' && artifact.kind === 'notes' && artifact.text === text,
  );
}

describe('openBecause on the decide step', () => {
  it('says why an unrecorded proposal stayed open, and omits it on a recorded one', () => {
    const sessions = room();
    const host = sessions.get('host') as FlowSession;
    const ada = sessions.get('ada') as FlowSession;
    const bo = sessions.get('bo') as FlowSession;
    host.command({
      type: 'postNote',
      artifactId: 'proposals',
      text: 'We propose that we publish on Friday',
      relayFor: 'ada',
    });
    host.command({
      type: 'postNote',
      artifactId: 'proposals',
      text: 'We propose that we keep a written agenda',
      relayFor: 'bo',
    });
    // propose -> clarify -> reactions -> consent
    host.command(build.advance());
    host.command(build.advance());
    host.command(build.advance());

    const noteIdOf = (text: string): string => {
      const card = host.state.artifacts.find(
        (value) => value.artifactId === 'proposals' && value.text === text,
      );
      if (card?.noteId === undefined) throw new Error(`no card: ${text}`);
      return card.noteId;
    };
    const publish = noteIdOf('We propose that we publish on Friday');
    const agenda = noteIdOf('We propose that we keep a written agenda');
    // Everyone eligible agrees to the agenda card; Bo never answers the Friday card.
    for (const session of [host, ada]) {
      session.command(build.choose('verdict', publish, 'agree'));
    }
    for (const session of [host, ada, bo]) {
      session.command(build.choose('verdict', agenda, 'agree'));
    }
    host.command(build.advance());

    const decided = host.view();
    const unrecorded = cardOf(decided, 'We propose that we publish on Friday');
    expect(unrecorded?.openBecause).toEqual({
      status: 'waiting',
      agree: 2,
      notYet: 0,
      objects: 0,
      noAnswer: 1,
      reason: '1 person has not answered yet; silence is not consent.',
    });
    expect(
      cardOf(decided, 'We propose that we keep a written agenda')?.openBecause,
    ).toBeUndefined();
    // The same card reads the same way for every viewer: counts only, no names.
    expect(cardOf(ada.view(), 'We propose that we publish on Friday')?.openBecause).toEqual(
      unrecorded?.openBecause,
    );
  });
});

describe('openBecauseOf', () => {
  function cardWith(overrides: Partial<ConsentCardState>): ConsentCardState {
    return {
      noteId: 'n1',
      owner: 'ada',
      text: 'We propose that we meet monthly',
      version: 1,
      status: 'waiting',
      agree: [],
      notYet: [],
      objects: [],
      lazyConsent: [],
      noAnswer: [],
      reasons: {},
      priorObjectors: [],
      confirmed: true,
      deferred: false,
      superseded: [],
      ...overrides,
    };
  }

  it('is undefined for a card that reached consent', () => {
    expect(openBecauseOf(cardWith({ status: 'agreed', agree: ['ada'] }))).toBeUndefined();
  });

  it('names the count that kept the card open and never a name', () => {
    expect(
      openBecauseOf(cardWith({ status: 'objected', objects: ['bo'], notYet: ['cy', 'di'] })),
    ).toEqual({
      status: 'objected',
      agree: 0,
      notYet: 2,
      objects: 1,
      noAnswer: 0,
      reason: '1 objection; 2 people asked to be heard first.',
    });
    expect(openBecauseOf(cardWith({ status: 'clarify', notYet: ['bo'] }))?.reason).toBe(
      '1 person asks to be heard before consenting.',
    );
  });
});

describe('consentReasons on proposal cards', () => {
  it('shows a not-yet reason on the questions step after the ballot opens, never while held', () => {
    const sessions = room();
    const host = sessions.get('host') as FlowSession;
    const ada = sessions.get('ada') as FlowSession;
    const bo = sessions.get('bo') as FlowSession;
    host.command({
      type: 'postNote',
      artifactId: 'proposals',
      text: 'We propose that we publish on Friday',
      relayFor: 'ada',
    });
    for (let step = 0; step < 3; step += 1) host.command(build.advance());
    const publish =
      host.state.artifacts.find((value) => value.artifactId === 'proposals')?.noteId ?? '';
    bo.command(
      build.choose('verdict', publish, 'not-yet', undefined, 'Which Friday of the month?'),
    );
    for (const session of [host, ada]) session.command(build.choose('verdict', publish, 'agree'));
    // While the consent ballot is held, nobody's card shows Bo's reason.
    for (const session of [host, ada]) {
      expect(cardOf(session.view(), 'We propose that we publish on Friday')?.consentReasons).toBe(
        undefined,
      );
    }
    host.command(build.advance()); // not yet: back to questions
    expect(host.view().stepId).toBe('clarify');
    for (const session of [host, ada, bo]) {
      expect(
        cardOf(session.view(), 'We propose that we publish on Friday')?.consentReasons,
      ).toEqual([{ name: 'Bo', option: 'not-yet', reason: 'Which Friday of the month?' }]);
    }
  });
});
