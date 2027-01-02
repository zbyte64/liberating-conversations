import { describe, expect, it } from 'vitest';
import type { FlowView } from '@libcon/agent-peer';

import {
  pictogramsOf,
  pictogramsOfPlanStep,
  type Pictogram,
  type PictogramPlanStep,
} from '../src/lib/pictograms';
import { composerAudience } from '#lib/surfaces/audience';

/** Only the fields the pictograms read; the rest of FlowView is irrelevant here. */
function viewOf(fields: Record<string, unknown>): FlowView {
  return fields as unknown as FlowView;
}

function ids(pictograms: readonly Pictogram[]): string[] {
  return pictograms.map((pictogram) => pictogram.id);
}

describe('pictogramsOf', () => {
  it('a solo write step: alone, write, time', () => {
    const view = viewOf({
      structureId: '1-2-4-all',
      groupingKind: 'solo',
      myGroup: { id: 'g', names: ['Ada'], members: ['ada'] },
      artifacts: [{ artifactId: 'notes', kind: 'notes' }],
      visibility: 'agents-excluded',
      timerRunning: false,
      timerPaused: false,
      remainingMs: 0,
    });
    const planStep: PictogramPlanStep = {
      grouping: { kind: 'solo' },
      durationMs: 300_000,
      visibility: 'agents-excluded',
      artifacts: [{ kind: 'notes' }],
    };
    const pictograms = pictogramsOf(view, planStep);
    expect(ids(pictograms)).toEqual(['alone', 'write', 'time']);
    expect(pictograms.map((pictogram) => pictogram.role)).toEqual(['people', 'action', 'describe']);
    expect(pictograms[0]?.label).toBe('On your own');
    expect(pictograms[2]?.detail).toBe('5 min');
  });

  it('a pair step with nothing to write talks: with 1, talk', () => {
    const view = viewOf({
      structureId: 'impromptu-networking',
      groupingKind: 'pairs',
      myGroup: { id: 'g', names: ['Ada', 'Ben'], members: ['ada', 'ben'] },
      artifacts: [{ artifactId: 'notes', kind: 'notes', readOnly: true }],
      visibility: 'group',
      timerRunning: true,
      timerPaused: false,
      remainingMs: 120_000,
    });
    const pictograms = pictogramsOf(view);
    expect(ids(pictograms)).toEqual(['pair', 'talk', 'time']);
    expect(pictograms[0]?.label).toBe('With 1');
    expect(pictograms[1]?.label).toBe('Talk');
    expect(pictograms[2]?.detail).toBe('2 min');
  });

  it('an all-room vote: everyone, vote, time', () => {
    const view = viewOf({
      structureId: '25-10-crowdsourcing',
      groupingKind: 'all',
      myGroup: { id: 'g', names: ['Ada', 'Ben', 'Cy'], members: ['ada', 'ben', 'cy'] },
      artifacts: [{ artifactId: 'votes', kind: 'votes', jar: 3 }],
      visibility: 'all',
      timerRunning: false,
      timerPaused: false,
      remainingMs: 0,
    });
    const planStep: PictogramPlanStep = {
      grouping: { kind: 'all' },
      durationMs: 300_000,
      visibility: 'all',
      artifacts: [{ kind: 'votes' }],
    };
    const pictograms = pictogramsOf(view, planStep);
    expect(ids(pictograms)).toEqual(['room', 'vote', 'time']);
    expect(pictograms[0]?.label).toBe('Everyone');
    expect(pictograms[1]?.label).toBe('Vote');
    expect(pictograms[0]?.role).toBe('people');
    expect(pictograms[1]?.role).toBe('action');
  });

  it('a held or group-solo step says only you can see it', () => {
    const view = viewOf({
      structureId: '1-2-4-all',
      groupingKind: 'solo',
      myGroup: { id: 'g', names: ['Ada'], members: ['ada'] },
      artifacts: [{ artifactId: 'notes', kind: 'notes', held: true }],
      visibility: 'group',
      timerRunning: false,
      timerPaused: false,
      remainingMs: 0,
    });
    const planStep: PictogramPlanStep = {
      grouping: { kind: 'solo' },
      durationMs: 240_000,
      visibility: 'group',
      artifacts: [{ kind: 'notes', held: true }],
    };
    const pictograms = pictogramsOf(view, planStep);
    expect(ids(pictograms)).toEqual(['alone', 'write', 'private', 'time']);
    expect(pictograms[2]?.label).toBe('Only you');
    expect(pictograms.map((pictogram) => pictogram.role)).toEqual([
      'people',
      'action',
      'describe',
      'describe',
    ]);
    expect(pictograms.length).toBeLessThanOrEqual(4);
  });

  it('a custom structure with no plan lookup falls back to its own facts', () => {
    const view = viewOf({
      structureId: 'x-my-structure',
      groupingKind: 'custom-fold',
      myGroup: { id: 'g', names: ['Ada', 'Ben'], members: ['ada', 'ben'] },
      artifacts: [{ artifactId: 'notes', kind: 'notes' }],
      visibility: 'group',
      timerRunning: true,
      timerPaused: false,
      remainingMs: 180_000,
    });
    const pictograms = pictogramsOf(view);
    expect(ids(pictograms)).toEqual(['pair', 'write', 'time']);
    expect(pictograms[2]?.detail).toBe('3 min');
  });

  it('a plan step without grouping still gives what and how long', () => {
    const pictograms = pictogramsOfPlanStep({
      artifacts: [{ kind: 'notes' }],
      durationMs: 300_000,
    });
    expect(ids(pictograms)).toEqual(['write', 'time']);
  });

  it('a held vote with writable topics keeps vote under the cap', () => {
    const view = viewOf({
      structureId: 'lean-coffee',
      groupingKind: 'all',
      myGroup: { id: 'g', names: ['Ada'], members: ['ada'] },
      artifacts: [
        { artifactId: 'topics', kind: 'notes' },
        { artifactId: 'dots', kind: 'votes', jar: 3, held: true },
      ],
      visibility: 'all',
      timerRunning: false,
      timerPaused: false,
      remainingMs: 0,
    });
    const planStep: PictogramPlanStep = {
      grouping: { kind: 'all' },
      durationMs: 120_000,
      visibility: 'all',
      artifacts: [{ kind: 'notes' }, { kind: 'votes', held: true }],
    };
    const pictograms = pictogramsOf(view, planStep);
    // The notes stay shared with the room; only the held ballot is private, so the step as a
    // whole does not claim "Only you", and the vote and write both fit the cap.
    expect(ids(pictograms)).toEqual(['room', 'vote', 'write', 'time']);
  });

  it('never says "Only you" beside a shared cue for any grouping × visibility', () => {
    const groupings = ['solo', 'pairs', 'groupsOf', 'all', 'merge'];
    const visibilities = ['group', 'all', 'agents-excluded'] as const;
    for (const groupingKind of groupings) {
      for (const visibility of visibilities) {
        const planStep: PictogramPlanStep = {
          grouping: { kind: groupingKind },
          visibility,
          artifacts: [{ kind: 'notes' }],
        };
        const pictograms = pictogramsOfPlanStep(planStep);
        const cue = composerAudience({ held: false, visibility, groupingKind });
        const onlyYou = pictograms.some((pictogram) => pictogram.label.startsWith('Only you'));
        expect(onlyYou, `${groupingKind} × ${visibility}`).toBe(cue.audience === 'you');
        expect(cue.label.startsWith('Shared with')).toBe(!onlyYou);
      }
    }
  });

  it('a held ballot beside shared notes stays out of the step "Only you" pictogram', () => {
    const pictograms = pictogramsOfPlanStep({
      grouping: { kind: 'all' },
      visibility: 'all',
      artifacts: [{ kind: 'notes' }, { kind: 'votes', held: true, reveal: 'step-end' }],
    });
    expect(ids(pictograms)).not.toContain('private');
    expect(composerAudience({ held: false, visibility: 'all', groupingKind: 'all' }).label).toBe(
      'Shared with the whole room.',
    );
    // A step whose only writing is held still says "Only you".
    const heldOnly = pictogramsOfPlanStep({
      grouping: { kind: 'all' },
      visibility: 'all',
      artifacts: [{ kind: 'notes', held: true, reveal: 'step-end' }],
    });
    expect(ids(heldOnly)).toContain('private');
    expect(composerAudience({ held: true, reveal: 'step-end', visibility: 'all' }).label).toBe(
      'Only you until this step ends; then the whole room sees it.',
    );
  });

  it('the step that records decisions asks for reading, not writing', () => {
    const pictograms = pictogramsOfPlanStep({
      grouping: { kind: 'all' },
      visibility: 'all',
      artifacts: [{ kind: 'notes' }, { kind: 'notes' }],
      recordDecisions: 'proposals',
    });
    expect(ids(pictograms)).toContain('read');
    expect(ids(pictograms)).not.toContain('write');
  });

  it('a private pad beside a shared pad does not mark the step "Only you"', () => {
    const pictograms = pictogramsOfPlanStep({
      grouping: { kind: 'groupsOf' },
      visibility: 'group',
      artifacts: [{ kind: 'notes' }, { kind: 'notes', held: true, reveal: 'never' }],
    });
    expect(ids(pictograms)).not.toContain('private');
    expect(
      composerAudience({ held: false, visibility: 'group', groupingKind: 'groupsOf' }).label,
    ).toBe('Shared with your group.');
  });

  it('an observer on a spotlight listens', () => {
    const view = viewOf({
      structureId: 'wise-crowds',
      groupingKind: 'groupsOf',
      myGroup: { id: 'g', names: ['Ada', 'Ben', 'Cy'], members: ['ada', 'ben', 'cy'] },
      role: 'observer',
      artifacts: [],
      visibility: 'group',
      timerRunning: true,
      timerPaused: false,
      remainingMs: 300_000,
    });
    const pictograms = pictogramsOf(view);
    expect(ids(pictograms)).toEqual(['group', 'listen', 'time']);
  });
});
