/**
 * Recs 9 and 10: the engine's role-writer gates on Proposal forming's tuner draft and the
 * Focus-person review's self cards, reviewer reveal, sum-up and plan, plus the ADR 0055 seat
 * binding (`roles.sameAs`) and the guest zone on `postNote`.
 */
import { describe, expect, it } from 'vitest';

import {
  advanceHold,
  advanceWarning,
  consentStateOf,
  currentStep,
  DEFAULT_MEMBER_CAPABILITIES,
  fixedClock,
  HOST_CAPABILITIES,
  invitedPeerId,
  roleHoldersOf,
  seatHash,
  SessionHost,
  type StepPlan,
} from '../src/index.js';
import { agreeFrame, startOf } from './fixtures.js';

const HOST_SCOPES = [...HOST_CAPABILITIES, ...DEFAULT_MEMBER_CAPABILITIES];
const GUEST_SECRET = 'ab'.repeat(32);
const GUEST_SEAT = seatHash(GUEST_SECRET);
const GUEST_PEER = invitedPeerId(GUEST_SEAT);

function room(structureId: string): SessionHost {
  const host = new SessionHost({
    sessionId: `forming-review-${structureId}`,
    stateHost: 'p0',
    clock: fixedClock(10_000),
    rateLimit: { burst: 1000, perSecond: 1000 },
  });
  host.addMember({
    peer: 'p0',
    name: 'P0',
    capabilities: HOST_SCOPES,
    agent: false,
    joinedAt: 0,
  });
  for (const peer of ['p1', 'p2']) {
    host.knock({ peer, name: peer.toUpperCase() });
    const admitted = host.run('p0', { type: 'admit', peer });
    if (!admitted.accepted) throw new Error(`${peer}: ${admitted.reason}`);
  }
  const started = host.run('p0', startOf(structureId));
  agreeFrame(host);
  if (!started.accepted) throw new Error(`start: ${started.reason}`);
  return host;
}

function stepOf(host: SessionHost, id: string): StepPlan {
  const structure = host.state.string.structures.find(
    (candidate) => candidate.id === host.state.current?.structureId,
  );
  const step = structure?.steps.find((candidate) => candidate.id === id);
  if (!step) throw new Error(`no step ${id}`);
  return step;
}

function advance(host: SessionHost): void {
  const result = host.run('p0', { type: 'advanceStep' });
  if (!result.accepted) throw new Error(`advance: ${result.reason}: ${result.detail}`);
}

describe('Proposal forming: tuner draft gates', () => {
  it('keeps the board visible read-only and lets only seated tuners write proposals', () => {
    const host = room('proposal-forming');

    advance(host); // driver-choose
    advance(host); // driver-sentence
    advance(host); // driver-consent
    advance(host); // information
    expect(
      host.run('p1', { type: 'postNote', artifactId: 'info', text: 'We have no budget yet.' })
        .accepted,
    ).toBe(true);
    advance(host); // questions
    advance(host); // ideas
    advance(host); // draft
    expect(currentStep(host.state)?.id).toBe('draft');

    // The information card traveled into the draft step for everyone to read.
    expect(
      host.state.artifacts.some(
        (artifact) =>
          artifact.stepId === 'draft' &&
          artifact.artifactId === 'info' &&
          artifact.text === 'We have no budget yet.',
      ),
    ).toBe(true);
    // The board is frozen in the draft step: even the facilitator cannot add to it.
    expect(
      host.run('p0', { type: 'postNote', artifactId: 'info', text: 'extra fact' }),
    ).toMatchObject({ accepted: false, reason: 'invalid' });
    expect(
      host.run('p1', { type: 'postNote', artifactId: 'info', text: 'extra fact' }),
    ).toMatchObject({ accepted: false, reason: 'invalid' });

    const draftStep = stepOf(host, 'draft');
    expect(roleHoldersOf(host.state, draftStep)).toEqual([]);
    // The facilitator is refused too: the draft is the tuners' to write.
    expect(
      host.run('p0', { type: 'postNote', artifactId: 'proposals', text: 'facilitator draft' }),
    ).toMatchObject({ accepted: false, reason: 'missing-capability' });
    expect(
      host.run('p2', { type: 'postNote', artifactId: 'proposals', text: 'unseated draft' }),
    ).toMatchObject({ accepted: false, reason: 'missing-capability' });

    // p1 takes a tuner seat themselves; nobody seats them.
    expect(host.run('p1', { type: 'takeSeat' }).accepted).toBe(true);
    expect(roleHoldersOf(host.state, stepOf(host, 'draft'))).toEqual(['p1']);
    expect(
      host.run('p1', {
        type: 'postNote',
        artifactId: 'proposals',
        text: 'We propose that the group meets weekly.',
        review: '2027-03-01',
      }).accepted,
    ).toBe(true);
    // Another tuner may join the open seats; the facilitator still cannot write.
    expect(host.run('p2', { type: 'takeSeat' }).accepted).toBe(true);
    expect([...roleHoldersOf(host.state, stepOf(host, 'draft'))].sort()).toEqual(['p1', 'p2']);
    expect(
      host.run('p0', { type: 'postNote', artifactId: 'proposals', text: 'facilitator rewrite' }),
    ).toMatchObject({ accepted: false, reason: 'missing-capability' });

    // Everyone can read the draft; it is not held.
    const draft = host.state.artifacts.find(
      (artifact) => artifact.stepId === 'draft' && artifact.artifactId === 'proposals',
    );
    expect(draft?.text).toBe('We propose that the group meets weekly.');
    expect(draft?.held).not.toBe(true);
  });

  it('warns only about setup the step being left can still fix', () => {
    const folding = room('folding-spectrogram');
    expect(advanceWarning(folding.state)).toBe('No statement set yet — participants are waiting.');
    const posted = folding.run('p0', {
      type: 'postNote',
      artifactId: 'statement-1',
      text: 'KEEP 1-0 KDUB',
    });
    expect(posted.accepted).toBe(true);
    advance(folding); // fold-1: statement 1 is on screen; place-2's statement is not written yet
    expect(currentStep(folding.state)?.id).toBe('fold-1');
    expect(advanceWarning(folding.state)).toBeUndefined();

    const proposal = room('proposal-forming');
    advance(proposal); // driver-choose
    advance(proposal); // driver-sentence (driver is writable and missing)
    expect(advanceWarning(proposal.state)).toBe(
      'No driver sentence set yet — participants are waiting.',
    );
    advance(proposal); // driver-consent (driver is read-only here, so nothing to fix)
    expect(currentStep(proposal.state)?.id).toBe('driver-consent');
    expect(advanceWarning(proposal.state)).toBeUndefined();
  });

  it('loops an objected draft back to the tuner step, versions the edit and waits for confirmation', () => {
    const host = room('proposal-forming');
    advance(host); // driver-choose
    advance(host); // driver-sentence
    advance(host); // driver-consent
    advance(host); // information
    advance(host); // questions
    advance(host); // ideas
    advance(host); // draft
    expect(host.run('p1', { type: 'takeSeat' }).accepted).toBe(true);
    expect(
      host.run('p1', {
        type: 'postNote',
        artifactId: 'proposals',
        text: 'We propose that the group meets weekly.',
      }).accepted,
    ).toBe(true);
    const card = host.state.artifacts.find(
      (artifact) => artifact.stepId === 'draft' && artifact.artifactId === 'proposals',
    );
    if (!card?.noteId) throw new Error('the draft proposal exists');
    advance(host); // consent
    expect(currentStep(host.state)?.id).toBe('consent');
    expect(
      host.run('p2', {
        type: 'choose',
        artifactId: 'draft-consent',
        noteId: card.noteId,
        option: 'object',
      }).accepted,
    ).toBe(true);
    advance(host); // loop back to draft
    expect(currentStep(host.state)?.id).toBe('draft');
    expect(
      host.run('p0', {
        type: 'editNote',
        artifactId: 'proposals',
        noteId: card.noteId,
        text: 'facilitator rewrite',
      }),
    ).toMatchObject({ accepted: false, reason: 'missing-capability' });
    expect(
      host.run('p1', {
        type: 'editNote',
        artifactId: 'proposals',
        noteId: card.noteId,
        text: 'We propose that the group meets every other week.',
      }).accepted,
    ).toBe(true);
    const amended = host.state.artifacts.find(
      (artifact) =>
        artifact.stepId === 'draft' &&
        artifact.artifactId === 'proposals' &&
        artifact.noteId === card.noteId,
    );
    expect(amended?.version).toBe(2);
    expect(
      host.run('p1', {
        type: 'confirmProposal',
        artifactId: 'proposals',
        noteId: card.noteId,
        version: 2,
      }).accepted,
    ).toBe(true);
    advance(host); // consent again
    for (const peer of ['p0', 'p1', 'p2']) {
      expect(
        host.run(peer, {
          type: 'choose',
          artifactId: 'draft-consent',
          noteId: card.noteId,
          option: 'agree',
        }).accepted,
      ).toBe(true);
    }
    const structure = host.state.string.structures.find(
      (candidate) => candidate.id === 'proposal-forming',
    );
    if (!structure) throw new Error('the proposal-forming plan');
    expect(
      consentStateOf(host.state, structure, 0, 'proposals').cards.find(
        (candidate) => candidate.noteId === card.noteId,
      )?.status,
    ).toBe('agreed');
  });
});

describe('Focus-person review: focus seat and role writers', () => {
  it('reveals self cards first, holds reviewer cards (guests too), and lets only the seated focus person sum up and draft the plan', () => {
    const host = room('focus-review');
    expect(currentStep(host.state)?.id).toBe('self');

    // Nobody can write the focus person's self cards before they take the single open seat.
    expect(
      host.run('p1', { type: 'postNote', artifactId: 'self-feedback', text: 'too early' }),
    ).toMatchObject({ accepted: false, reason: 'missing-capability' });
    expect(
      host.run('p0', { type: 'postNote', artifactId: 'self-feedback', text: 'facilitator card' }),
    ).toMatchObject({ accepted: false, reason: 'missing-capability' });

    expect(host.run('p1', { type: 'takeSeat' }).accepted).toBe(true);
    expect(roleHoldersOf(host.state, stepOf(host, 'self'))).toEqual(['p1']);
    expect(
      host.run('p1', {
        type: 'postNote',
        artifactId: 'self-feedback',
        text: 'I kept the meetings focused.',
      }).accepted,
    ).toBe(true);
    const selfCard = host.state.artifacts.find(
      (artifact) =>
        artifact.stepId === 'self' &&
        artifact.artifactId === 'self-feedback' &&
        artifact.text === 'I kept the meetings focused.',
    );
    expect(selfCard?.held).toBe(true);
    advance(host); // reviewers

    // Self cards opened at step end and carry read-only into the reviewer step.
    expect(
      host.state.artifacts.some(
        (artifact) =>
          artifact.stepId === 'reviewers' &&
          artifact.artifactId === 'self-feedback' &&
          artifact.text === 'I kept the meetings focused.' &&
          artifact.held !== true,
      ),
    ).toBe(true);
    expect(
      host.run('p1', { type: 'postNote', artifactId: 'self-feedback', text: 'edit after reveal' }),
    ).toMatchObject({ accepted: false, reason: 'invalid' });

    // Reviewers write held cards; a guest respondent may be invited to the same notes artifact.
    expect(
      host.run('p2', {
        type: 'postNote',
        artifactId: 'feedback',
        text: 'Clear in every call.',
        zone: 'did-well',
      }).accepted,
    ).toBe(true);
    expect(
      host.run('p0', {
        type: 'inviteGuest',
        name: 'Guest',
        seat: GUEST_SEAT,
        stepId: 'reviewers',
        artifactId: 'feedback',
      }).accepted,
    ).toBe(true);
    expect(host.run(GUEST_PEER, { type: 'giveConsent' }).accepted).toBe(true);
    expect(
      host.run(GUEST_PEER, {
        type: 'postNote',
        artifactId: 'feedback',
        text: 'Could hand off action items sooner.',
        zone: 'could-improve',
      }).accepted,
    ).toBe(true);
    const reviewerCard = host.state.artifacts.find(
      (artifact) =>
        artifact.stepId === 'reviewers' &&
        artifact.artifactId === 'feedback' &&
        artifact.owner === 'p2',
    );
    expect(reviewerCard?.held).toBe(true);
    expect(reviewerCard?.zone).toBe('did-well');
    const guestCard = host.state.artifacts.find(
      (artifact) =>
        artifact.stepId === 'reviewers' &&
        artifact.artifactId === 'feedback' &&
        artifact.owner === GUEST_PEER,
    );
    expect(guestCard?.external).toBe(true);
    expect(guestCard?.zone).toBe('could-improve');
    advance(host); // sum-up

    // Reviewer cards open together when the step ends and carry into the sum-up step.
    expect(
      host.state.artifacts.some(
        (artifact) =>
          artifact.stepId === 'sum-up' &&
          artifact.artifactId === 'feedback' &&
          artifact.text === 'Could hand off action items sooner.' &&
          artifact.held !== true,
      ),
    ).toBe(true);

    const sumUpStep = stepOf(host, 'sum-up');
    expect(roleHoldersOf(host.state, sumUpStep)).toEqual([]);
    // The sum-up seat is bound to whoever held the self seat when it ended: p2 cannot sit.
    expect(host.run('p2', { type: 'takeSeat' })).toMatchObject({
      accepted: false,
      reason: 'invalid',
    });
    for (const peer of ['p0', 'p2']) {
      expect(
        host.run(peer, { type: 'postNote', artifactId: 'sum-up', text: 'someone else sums up' }),
      ).toMatchObject({ accepted: false, reason: 'missing-capability' });
      expect(
        host.run(peer, {
          type: 'postNote',
          artifactId: 'proposals',
          text: 'We propose that I try something.',
        }),
      ).toMatchObject({ accepted: false, reason: 'missing-capability' });
    }
    expect(host.run('p1', { type: 'takeSeat' }).accepted).toBe(true);
    expect(roleHoldersOf(host.state, stepOf(host, 'sum-up'))).toEqual(['p1']);
    // A facilitator cannot free a seat on this role-written step; the focus person leaves it.
    expect(host.run('p0', { type: 'leaveSeat', peer: 'p1' })).toMatchObject({
      accepted: false,
      reason: 'invalid',
    });
    expect(host.run('p1', { type: 'leaveSeat' }).accepted).toBe(true);
    expect(host.run('p1', { type: 'takeSeat' }).accepted).toBe(true);
    expect(
      host.run('p1', {
        type: 'postNote',
        artifactId: 'sum-up',
        text: 'I heard: keep focusing meetings; improve handoffs.',
      }).accepted,
    ).toBe(true);
    expect(
      host.run('p1', {
        type: 'postNote',
        artifactId: 'proposals',
        text: 'We propose that I hand off action items in the same call.',
        review: '2027-02-01',
      }).accepted,
    ).toBe(true);
    const plan = host.state.artifacts.find(
      (artifact) =>
        artifact.stepId === 'sum-up' &&
        artifact.artifactId === 'proposals' &&
        artifact.noteId !== undefined,
    );
    expect(plan?.text).toBe('We propose that I hand off action items in the same call.');
    expect(plan?.review).toBe('2027-02-01');

    // The focus person owns the plan card: a programme-led edit by someone else is refused.
    expect(
      host.run('p0', {
        type: 'editNote',
        artifactId: 'proposals',
        noteId: plan?.noteId as string,
        text: 'facilitator rewrite',
      }),
    ).toMatchObject({ accepted: false, reason: 'missing-capability' });
    expect(
      host.run('p1', {
        type: 'editNote',
        artifactId: 'proposals',
        noteId: plan?.noteId as string,
        text: 'We propose that I hand off action items before the end of each call.',
      }).accepted,
    ).toBe(true);
  });

  it('refuses leaving the self step while its seat is empty, but lets the bound structure finish', () => {
    const host = room('focus-review');
    expect(host.run('p0', { type: 'advanceStep' })).toMatchObject({
      accepted: false,
      reason: 'invalid',
    });
    // The console shows the bound-seat refusal as a hold on Next, so the room can see why it
    // must wait (and the facilitator can still finish the structure).
    expect(advanceHold(host.state)).toMatch(/self seat/);
    expect(host.run('p1', { type: 'takeSeat' }).accepted).toBe(true);
    expect(advanceHold(host.state)).toBeUndefined();
    expect(host.run('p1', { type: 'leaveSeat' }).accepted).toBe(true);
    expect(host.run('p0', { type: 'advanceStep' })).toMatchObject({
      accepted: false,
      reason: 'invalid',
    });
    expect(advanceHold(host.state)).toMatch(/self seat/);
    expect(host.run('p1', { type: 'takeSeat' }).accepted).toBe(true);
    advance(host); // reviewers
    advance(host); // sum-up, with the focus person not yet seated
    // Leaving the bound structure remains possible while the bound seat is empty.
    expect(host.run('p0', { type: 'finishStructure' }).accepted).toBe(true);
  });

  it('lets a consented process skip leave the bound step with nothing written while the bound seat is empty', () => {
    const host = room('focus-review');
    expect(host.run('p1', { type: 'takeSeat' }).accepted).toBe(true);
    expect(
      host.run('p1', {
        type: 'postNote',
        artifactId: 'self-feedback',
        text: 'I opened the review.',
      }).accepted,
    ).toBe(true);
    advance(host); // reviewers
    advance(host); // sum-up; the focus person has not re-seated
    expect(host.run('p1', { type: 'proposeProcessChange', kind: 'skip' }).accepted).toBe(true);
    const changeId = host.state.processChanges?.at(-1)?.id;
    if (changeId === undefined) throw new Error('the skip change exists');
    for (const peer of ['p0', 'p1', 'p2']) {
      expect(
        host.run(peer, { type: 'answerProcessChange', changeId, option: 'agree' }).accepted,
      ).toBe(true);
    }
    expect(currentStep(host.state)?.id).toBe('consent');
    expect(host.state.processChanges?.at(-1)?.status).toBe('applied');
    expect(
      host.state.artifacts.some(
        (artifact) => artifact.artifactId === 'proposals' && artifact.deleted !== true,
      ),
    ).toBe(false);
  });

  it('keeps the closed self seat bound to the focus person across a rekey', () => {
    const host = room('focus-review');
    expect(host.run('p1', { type: 'takeSeat' }).accepted).toBe(true);
    expect(
      host.run('p1', {
        type: 'postNote',
        artifactId: 'self-feedback',
        text: 'I opened the review.',
      }).accepted,
    ).toBe(true);
    advance(host); // reviewers — the self step ends and its seat holders are recorded
    expect(host.state.openSeats.find((entry) => entry.stepId === 'self')?.closed).toEqual(['p1']);
    expect(host.rekey('p1', 'p9')).not.toBeNull();
    expect(host.state.openSeats.find((entry) => entry.stepId === 'self')?.closed).toEqual(['p9']);
    advance(host); // sum-up
    expect(host.run('p2', { type: 'takeSeat' })).toMatchObject({
      accepted: false,
      reason: 'invalid',
    });
    expect(host.run('p9', { type: 'takeSeat' }).accepted).toBe(true);
    expect(roleHoldersOf(host.state, stepOf(host, 'sum-up'))).toEqual(['p9']);
  });

  it('loops an objected plan back to the same focus seat and requires the focus person’s confirmation', () => {
    const host = room('focus-review');
    expect(host.run('p1', { type: 'takeSeat' }).accepted).toBe(true);
    expect(
      host.run('p1', {
        type: 'postNote',
        artifactId: 'self-feedback',
        text: 'I ran clear meetings.',
      }).accepted,
    ).toBe(true);
    advance(host); // reviewers
    advance(host); // sum-up
    expect(host.run('p1', { type: 'takeSeat' }).accepted).toBe(true);
    expect(
      host.run('p1', {
        type: 'postNote',
        artifactId: 'proposals',
        text: 'We propose that I share agendas in advance.',
      }).accepted,
    ).toBe(true);
    const plan = host.state.artifacts.find(
      (artifact) =>
        artifact.stepId === 'sum-up' &&
        artifact.artifactId === 'proposals' &&
        artifact.noteId !== undefined,
    );
    if (!plan?.noteId) throw new Error('the plan card exists');
    advance(host); // consent
    expect(
      host.run('p2', {
        type: 'choose',
        artifactId: 'plan-consent',
        noteId: plan.noteId,
        option: 'object',
      }).accepted,
    ).toBe(true);
    advance(host); // loop back to sum-up
    expect(currentStep(host.state)?.id).toBe('sum-up');
    expect(host.run('p2', { type: 'takeSeat' })).toMatchObject({
      accepted: false,
      reason: 'invalid',
    });
    expect(
      host.run('p1', {
        type: 'editNote',
        artifactId: 'proposals',
        noteId: plan.noteId,
        text: 'We propose that I share agendas a day in advance.',
      }).accepted,
    ).toBe(true);
    expect(
      host.run('p1', {
        type: 'confirmProposal',
        artifactId: 'proposals',
        noteId: plan.noteId,
        version: 2,
      }).accepted,
    ).toBe(true);
    advance(host); // consent again
    for (const peer of ['p0', 'p1', 'p2']) {
      expect(
        host.run(peer, {
          type: 'choose',
          artifactId: 'plan-consent',
          noteId: plan.noteId,
          option: 'agree',
        }).accepted,
      ).toBe(true);
    }
    const structure = host.state.string.structures.find(
      (candidate) => candidate.id === 'focus-review',
    );
    if (!structure) throw new Error('the focus-review plan');
    expect(
      consentStateOf(host.state, structure, 0, 'proposals').cards.find(
        (candidate) => candidate.noteId === plan.noteId,
      )?.status,
    ).toBe('agreed');
  });
});
