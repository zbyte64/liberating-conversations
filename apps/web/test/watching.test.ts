/**
 * A person watching an agent assembly (ADR 0073 §3): what counts as watching, whose cards sit
 * under which heading, and the words the step and the writer's audience line use.
 */
import { describe, expect, it } from 'vitest';

import type { ArtifactView, FlowView } from '@libcon/agent-peer';

import { pictogramsOf, pictogramsOfPlanStep } from '#lib/pictograms';
import {
  isWatching,
  seatBound,
  watchedGroups,
  watchedLabel,
  writingAloneText,
} from '#lib/room/watching';
import { stepAudience } from '#lib/surfaces/audience';

const artifact = (owner: string, text: string): ArtifactView =>
  ({ artifactId: 'notes', kind: 'notes', owner, text, entries: [] }) as unknown as ArtifactView;

describe('watching', () => {
  it('is a person in an assembly who may not contribute', () => {
    const view = { assembly: 'agents', agent: false, capabilities: ['observe'] } as const;
    expect(isWatching(view)).toBe(true);
    expect(isWatching({ ...view, capabilities: ['observe', 'contribute'] })).toBe(false);
    expect(isWatching({ ...view, agent: true })).toBe(false);
    expect(isWatching({ ...view, assembly: null })).toBe(false);
  });

  it('reads a label without its “My”, which belongs to whoever takes part', () => {
    const view = { assembly: 'agents', agent: false, capabilities: ['observe'] } as const;
    expect(watchedLabel(view, 'My placement')).toBe('Placement');
    expect(watchedLabel(view, 'Priority dots')).toBe('Priority dots');
    expect(watchedLabel({ ...view, agent: true }, 'My placement')).toBe('My placement');
  });

  it('gathers each conversation’s cards under the names of its members', () => {
    const groups = [
      { id: 'g1', names: ['Ash', 'Birch'], members: ['a', 'b'], client: undefined },
      { id: 'g2', names: ['Cedar', 'Dogwood', 'Elm'], members: ['c', 'd', 'e'], client: undefined },
    ] as unknown as FlowView['groups'];
    const cards = [artifact('a', 'one'), artifact('c', 'two'), artifact('g1', 'ours')];
    const watched = watchedGroups({ groupingKind: 'pairs', groups, surface: undefined }, cards);
    expect(watched.map((group) => group.label)).toEqual([
      'Ash and Birch',
      'Cedar, Dogwood and Elm',
    ]);
    expect(watched[0]?.artifacts.map((card) => card.text)).toEqual(['one', 'ours']);
    expect(watched[1]?.artifacts.map((card) => card.text)).toEqual(['two']);
    expect(watchedGroups({ groupingKind: 'all', groups, surface: undefined }, cards)).toEqual([]);
  });

  it('keeps a surface that shows everybody’s cards, and drops one drawn from a seat', () => {
    expect(seatBound({ groupingKind: 'pairs', surface: { component: 'partner-card' } })).toBe(true);
    expect(seatBound({ groupingKind: 'solo', surface: { component: 'statement-builder' } })).toBe(
      false,
    );
    expect(seatBound({ groupingKind: 'all', surface: { component: 'w3-ladder' } })).toBe(false);
  });

  it('says what the agents do, never "With 1" or "Only you"', () => {
    const plan = {
      grouping: { kind: 'solo' },
      durationMs: 60_000,
      visibility: 'group',
      artifacts: [{ kind: 'notes' }],
    };
    const view = {
      assembly: 'agents',
      agent: false,
      capabilities: ['observe'],
      groupingKind: 'solo',
      artifacts: [],
      visibility: 'group',
      timerRunning: false,
      timerPaused: false,
      remainingMs: 0,
    } as unknown as FlowView;
    expect(pictogramsOf(view, plan).map((pictogram) => pictogram.label)).toEqual([
      'Each alone',
      'Write',
      'Time',
    ]);
    expect(
      pictogramsOfPlanStep({ ...plan, grouping: { kind: 'rotatePairs' } }, true)[0]?.label,
    ).toBe('In pairs');
  });

  it('asks for no writing on cards the room has settled', () => {
    const view = {
      assembly: null,
      agent: false,
      capabilities: ['contribute'],
      groupingKind: 'all',
      artifacts: [{ artifactId: 'pieces', kind: 'notes', readOnly: true }],
      visibility: 'all',
      timerRunning: false,
      timerPaused: false,
      remainingMs: 0,
    } as unknown as FlowView;
    const plan = {
      grouping: { kind: 'all' },
      artifacts: [
        { id: 'pieces', kind: 'notes' },
        { id: 'fit', kind: 'score' },
      ],
    };
    expect(pictogramsOf(view, plan).map((pictogram) => pictogram.id)).toEqual(['room', 'score']);
  });

  it('says how many agents have written alone, never what', () => {
    expect(writingAloneText({ written: 0, of: 4 })).toBe(
      '4 agents writing alone. Nobody has saved a card yet. A card opens to you once a later step shares it.',
    );
    expect(writingAloneText({ written: 1, of: 4 })).toContain('1 of 4 agents has saved a card.');
    expect(writingAloneText({ written: 3, of: 4 })).toContain('3 of 4 agents have saved a card.');
  });

  it('tells a writer in an assembly when the people watching read the card too', () => {
    const step = { visibility: 'group', assembly: 'agents' } as const;
    expect(stepAudience({ ...step, groupingKind: 'pairs' }).label).toBe(
      'Shared with your group and the people watching.',
    );
    expect(stepAudience({ ...step, groupingKind: 'solo' }).label).toBe('Only you, in this step.');
  });
});
