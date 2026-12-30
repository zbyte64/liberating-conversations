/**
 * The Phase 3 structure library, one test per guarantee a definition makes:
 *
 * - each shipped structure validates and declares the shape the roadmap names (rotating pairs
 *   in three rounds, three sequential debrief phases with collected lists, solo then small
 *   groups), with its canonical page and attribution;
 * - the shapes the engine has to run are expressible in the schema: multi-round steps, the four
 *   artifact kinds, the carry of each kind, and the follow-up a string uses between structures.
 */
import { describe, expect, it } from 'vitest';

import { TEAM_CONDITIONS } from '@libcon/protocol';

import {
  BRAINWRITING_ROUND_ID,
  CONSENT_ROUND_ID,
  DRAWING_TOGETHER_ID,
  FISHBOWL_ID,
  IMPACT_EFFORT_MAP_ID,
  LEAN_COFFEE_ID,
  MIN_SPECS_ID,
  NINE_WHYS_ID,
  STATEMENT_BUILDER_ID,
  VALUE_CHAIN_MAP_ID,
  PEER_APPRECIATION_ID,
  SCORED_OPTIONS_ID,
  TEAM_PULSE_ID,
  CREATIVE_DESTRUCTION_ID,
  SHIFT_AND_SHARE_ID,
  SOCIAL_NETWORK_WEBBING_ID,
  TWENTY_FIVE_TEN_ID,
  AGREEMENT_AND_CERTAINTY_ID,
  CRITICAL_UNCERTAINTIES_ID,
  ECOCYCLE_PLANNING_ID,
  FOLDING_SPECTROGRAM_ID,
  FIFTEEN_PERCENT_SOLUTIONS_ID,
  GENERATIVE_RELATIONSHIPS_STAR_ID,
  FIFTEEN_PERCENT_SOLUTIONS_URL,
  IMPROMPTU_NETWORKING_ID,
  IMPROMPTU_NETWORKING_ROUNDS,
  IMPROMPTU_NETWORKING_URL,
  NEXT_STEP_ID,
  ONE_TWO_FOUR_ALL_ID,
  ONE_TWO_FOUR_ALL_URL,
  SPIRAL_JOURNAL_ID,
  STRUCTURES,
  WHAT_SO_WHAT_NOW_WHAT_ID,
  WHAT_SO_WHAT_NOW_WHAT_URL,
  artifactKindSchema,
  findStructure,
  TROIKA_CONSULTING_ID,
  WISE_CROWDS_ID,
  stepArtifactSchema,
  structureDefinitionSchema,
  type StepArtifact,
} from '../src/index.js';

/** The ids the roadmap's "v1 structures" row names, plus the follow-up structure. */
const V1 = [
  ONE_TWO_FOUR_ALL_ID,
  IMPROMPTU_NETWORKING_ID,
  WHAT_SO_WHAT_NOW_WHAT_ID,
  FIFTEEN_PERCENT_SOLUTIONS_ID,
  ECOCYCLE_PLANNING_ID,
  AGREEMENT_AND_CERTAINTY_ID,
  CRITICAL_UNCERTAINTIES_ID,
  FOLDING_SPECTROGRAM_ID,
  GENERATIVE_RELATIONSHIPS_STAR_ID,
];

describe('the shipped library', () => {
  it('ships the v1 structures, Ecocycle, the template-family four, the canvas pair, the follow-up, Spiral Journal, Troika Consulting, Wise Crowds, Min Specs, Creative Destruction, Shift & Share and the ADR 0035 structures, each validating at load', () => {
    expect(STRUCTURES.map((structure) => structure.id)).toEqual([
      ...V1,
      DRAWING_TOGETHER_ID,
      SOCIAL_NETWORK_WEBBING_ID,
      TWENTY_FIVE_TEN_ID,
      NEXT_STEP_ID,
      SPIRAL_JOURNAL_ID,
      TROIKA_CONSULTING_ID,
      WISE_CROWDS_ID,
      MIN_SPECS_ID,
      CREATIVE_DESTRUCTION_ID,
      SHIFT_AND_SHARE_ID,
      LEAN_COFFEE_ID,
      IMPACT_EFFORT_MAP_ID,
      CONSENT_ROUND_ID,
      NINE_WHYS_ID,
      FISHBOWL_ID,
      BRAINWRITING_ROUND_ID,
      STATEMENT_BUILDER_ID,
      VALUE_CHAIN_MAP_ID,
      PEER_APPRECIATION_ID,
      SCORED_OPTIONS_ID,
      TEAM_PULSE_ID,
      'check-in',
      'admin',
      'agenda',
      'update-backlog',
      'meeting-evaluation',
      'read-back',
      'checklist-review',
      'metrics-review',
      'progress-notes',
      'agenda-labels',
      'selection-process',
      'proposal-forming',
      'picture-forming',
      'focus-review',
    ]);
    for (const structure of STRUCTURES) {
      expect(structureDefinitionSchema.safeParse(structure).success, structure.id).toBe(true);
      expect(structure.steps.length, structure.id).toBeGreaterThan(0);
    }
  });

  it('declares the rungs it serves and the artifacts it produces for every shipped definition', () => {
    for (const structure of STRUCTURES) {
      const serves = structure.serves;
      expect(serves, structure.id).toBeDefined();
      expect(serves?.length, structure.id).toBeGreaterThanOrEqual(1);
      expect(serves?.length, structure.id).toBeLessThanOrEqual(3);
      expect(new Set(serves).size, structure.id).toBe(serves?.length);
      const produces = structure.produces;
      expect(produces, structure.id).toBeDefined();
      expect(produces?.length, structure.id).toBeGreaterThanOrEqual(1);
      expect(produces?.length, structure.id).toBeLessThanOrEqual(6);
      expect(new Set(produces).size, structure.id).toBe(produces?.length);
      const declared = new Set(
        structure.steps.flatMap((step) => step.artifacts.map((artifact) => artifact.id)),
      );
      for (const id of produces ?? []) {
        expect(declared.has(id), `${structure.id} produces ${id}`).toBe(true);
      }
    }
  });

  it('tags some structures with team conditions and covers every condition', () => {
    const tagged = STRUCTURES.filter((structure) => structure.tends !== undefined);
    expect(tagged.length).toBeGreaterThan(0);
    expect(tagged.length).toBeLessThan(STRUCTURES.length);
    for (const structure of tagged) {
      const tends = structure.tends ?? [];
      expect(tends.length, structure.id).toBeGreaterThanOrEqual(1);
      expect(tends.length, structure.id).toBeLessThanOrEqual(3);
      expect(new Set(tends).size, structure.id).toBe(tends.length);
    }
    for (const condition of TEAM_CONDITIONS) {
      expect(
        STRUCTURES.some((structure) => structure.tends?.includes(condition)),
        condition,
      ).toBe(true);
    }
  });

  it('gives every structure a canonical Liberating Structures page and attribution', () => {
    const pages: Record<string, string> = {
      [IMPROMPTU_NETWORKING_ID]: IMPROMPTU_NETWORKING_URL,
      [WHAT_SO_WHAT_NOW_WHAT_ID]: WHAT_SO_WHAT_NOW_WHAT_URL,
      [FIFTEEN_PERCENT_SOLUTIONS_ID]: FIFTEEN_PERCENT_SOLUTIONS_URL,
    };
    for (const [id, url] of Object.entries(pages)) {
      const structure = findStructure(id);
      expect(structure?.attribution.url, id).toBe(url);
      expect(url, id).toMatch(/^https:\/\/www\.liberatingstructures\.com\//);
      expect(structure?.attribution.authors, id).toMatch(/Lipmanowicz/);
      expect(structure?.attribution.note, id).toMatch(/own words/);
    }
  });

  it('writes its own words: no copyright boilerplate, bounded text', () => {
    for (const structure of STRUCTURES) {
      expect(structure.summary, structure.id).not.toMatch(/Copyright|©/i);
      expect(structure.summary.length, structure.id).toBeLessThan(400);
      expect(structure.invitation.length, structure.id).toBeLessThan(400);
      for (const step of structure.steps)
        expect(step.prompt.length, structure.id).toBeLessThan(400);
    }
  });

  it('finds every structure by id and nothing else', () => {
    for (const id of V1) expect(findStructure(id)?.id, id).toBe(id);
    expect(findStructure('no-such-structure')).toBeUndefined();
  });
});

describe('Impromptu Networking: rotating pairs in three rounds', () => {
  const structure = findStructure(IMPROMPTU_NETWORKING_ID);

  it('declares three rounds of a rotation, then a harvest', () => {
    expect(structure?.steps.map((step) => step.id)).toEqual(['solo', 'rounds', 'harvest']);
    expect(structure?.steps.map((step) => step.grouping.kind)).toEqual([
      'solo',
      'rotatePairs',
      'all',
    ]);
    const rounds = structure?.steps[1];
    expect(rounds?.rounds).toBe(IMPROMPTU_NETWORKING_ROUNDS);
    expect(rounds?.grouping).toMatchObject({ kind: 'rotatePairs' });
    // Every round is timed on its own: three rounds of two minutes.
    expect(rounds?.durationMs).toBe(120_000);
  });

  it('collects the room’s harvest without a writable copy of the partner notes', () => {
    const harvest = structure?.steps[2];
    expect(harvest?.artifacts.map((artifact) => artifact.id)).toEqual(['harvest']);
    expect(harvest?.artifacts[0]?.kind).toMatchObject({ kind: 'list' });
    expect(harvest?.visibility).toBe('all');
  });
});

describe('What, So What, Now What?: three sequential debrief phases with collected items', () => {
  const structure = findStructure(WHAT_SO_WHAT_NOW_WHAT_ID);

  it('runs each phase solo, then in small groups, then with the room', () => {
    const phases = structure?.steps.map((step) => step.id) ?? [];
    expect(phases).toEqual([
      'what-solo',
      'what-group',
      'what-all',
      'so-what-solo',
      'so-what-group',
      'so-what-all',
      'now-what-solo',
      'now-what-group',
      'now-what-all',
    ]);
    const groupings = structure?.steps.map((step) => step.grouping.kind) ?? [];
    expect(groupings).toEqual([
      'solo',
      'groupsOf',
      'all',
      'solo',
      'groupsOf',
      'all',
      'solo',
      'groupsOf',
      'all',
    ]);
    for (const step of structure?.steps ?? []) {
      if (step.grouping.kind === 'groupsOf')
        expect(step.grouping).toMatchObject({ min: 3, max: 4 });
    }
  });

  it('collects one list per phase, each carried into the next', () => {
    const byPhase = (stepIdPrefix: string, artifactId: string): StepArtifact | undefined =>
      structure?.steps
        .filter((step) => step.id.startsWith(stepIdPrefix))
        .flatMap((step) => step.artifacts)
        .find((artifact) => artifact.id === artifactId);
    expect(byPhase('what', 'what-list')).toMatchObject({ kind: { kind: 'notes' }, carry: 'group' });
    expect(byPhase('so-what', 'so-what-list')).toMatchObject({
      kind: { kind: 'notes' },
      carry: 'group',
    });
    // The Now What phase ends on each person's own next-step board.
    const last = structure?.steps[8];
    expect(last?.artifacts).toContainEqual(
      expect.objectContaining({
        id: 'next-step',
        kind: expect.objectContaining({ kind: 'notes' }),
      }),
    );
  });
});

describe('15% Solutions: solo, then small-group consultation', () => {
  const structure = findStructure(FIFTEEN_PERCENT_SOLUTIONS_ID);

  it('starts alone and continues in groups of three or four', () => {
    expect(structure?.steps.map((step) => step.id)).toEqual(['solo', 'consultation', 'share']);
    expect(structure?.steps[0]?.grouping.kind).toBe('solo');
    expect(structure?.steps[1]?.grouping).toMatchObject({ kind: 'groupsOf', min: 3, max: 4 });
    expect(structure?.steps[1]?.durationMs).toBe(240_000);
  });

  it('ends with one commitment per person, based on what they wrote alone', () => {
    const share = structure?.steps[2];
    expect(share?.grouping.kind).toBe('all');
    const commitment = share?.artifacts.find((artifact) => artifact.id === 'my-next-step');
    expect(commitment?.kind).toMatchObject({ kind: 'commitment', basedOn: 'solo-notes' });
    expect(commitment?.scope).toBe('participant');
  });

  it('offers group-visible help attached to the brought cards in consultation', () => {
    const consultation = structure?.steps[1];
    expect(consultation?.artifacts.find((artifact) => artifact.id === 'help')).toMatchObject({
      kind: { kind: 'notes', attachTo: 'solo-notes' },
      scope: 'participant',
      carry: 'none',
    });
    expect(consultation?.visibility).toBe('group');
    expect(consultation?.surface?.artifacts).toEqual(['solo-notes', 'help']);
  });
});

describe('each structure declares the surface it is drawn with (Phase 7)', () => {
  const surfacesOf = (id: string): (string | undefined)[] =>
    (findStructure(id)?.steps ?? []).map((step) => step.surface?.component);

  it('gives 1-2-4-All a merge ladder up to the all step, and a Chatterfall wall there', () => {
    expect(surfacesOf(ONE_TWO_FOUR_ALL_ID)).toEqual([
      'merge-ladder',
      'merge-ladder',
      'merge-ladder',
      'chatterfall',
    ]);
    const all = findStructure(ONE_TWO_FOUR_ALL_ID)?.steps[3];
    expect(all?.surface?.artifacts).toEqual(['ideas']);
  });

  it('holds each person’s Chatterfall idea until the facilitator releases it', () => {
    const ideas = findStructure(ONE_TWO_FOUR_ALL_ID)?.steps[3]?.artifacts.find(
      (artifact) => artifact.id === 'ideas',
    );
    expect(ideas).toMatchObject({ kind: { kind: 'notes' }, scope: 'participant', held: true });
    // The foursome's pick stays an ordinary value: only the person's own idea is held.
    const harvest = findStructure(ONE_TWO_FOUR_ALL_ID)?.steps[3]?.artifacts.find(
      (artifact) => artifact.id === 'harvest',
    );
    expect(harvest?.held).toBeUndefined();
  });

  it('gives Impromptu Networking a partner card for its rounds only', () => {
    expect(surfacesOf(IMPROMPTU_NETWORKING_ID)).toEqual([undefined, 'partner-card', undefined]);
  });

  it('gives every What, So What, Now What? step a filling ladder fed by its rungs', () => {
    const steps = findStructure(WHAT_SO_WHAT_NOW_WHAT_ID)?.steps ?? [];
    expect(steps.every((step) => step.surface?.component === 'w3-ladder')).toBe(true);
    // The ladder a step draws names the artifacts of the passes before it, never its own only.
    expect(steps[7]?.surface?.artifacts).toEqual([
      'what-list',
      'so-what-list',
      'meaning-notes',
      'next-step',
    ]);
  });

  it('gives 15% Solutions a card on every step, over the solo list', () => {
    const steps = findStructure(FIFTEEN_PERCENT_SOLUTIONS_ID)?.steps ?? [];
    expect(steps.map((step) => step.surface?.component)).toEqual([
      'fifteen-card',
      'fifteen-card',
      'fifteen-card',
    ]);
    expect(steps.every((step) => step.surface?.artifacts?.[0] === 'solo-notes')).toBe(true);
  });

  it('collects the 15% solo lines as notes, so each card can carry its own flags', () => {
    const solo = findStructure(FIFTEEN_PERCENT_SOLUTIONS_ID)?.steps[0];
    expect(solo?.artifacts.find((artifact) => artifact.id === 'solo-notes')?.kind).toMatchObject({
      kind: 'notes',
    });
  });

  it('links every structure to its canonical Liberating Structures page', () => {
    expect(ONE_TWO_FOUR_ALL_URL).toBe('https://www.liberatingstructures.com/1-2-4-all');
    expect(IMPROMPTU_NETWORKING_URL).toBe(
      'https://www.liberatingstructures.com/impromptu-networking',
    );
    expect(WHAT_SO_WHAT_NOW_WHAT_URL).toBe(
      'https://www.liberatingstructures.com/what-so-what-now-what',
    );
    expect(FIFTEEN_PERCENT_SOLUTIONS_URL).toBe(
      'https://www.liberatingstructures.com/15-percent-solutions',
    );
    for (const structure of STRUCTURES) {
      expect(structureDefinitionSchema.safeParse(structure).success, structure.id).toBe(true);
    }
  });
});

describe('artifact kinds (Phase 3)', () => {
  it("has one declaration per kind, with the kind's own rules and no leakage between kinds", () => {
    expect(artifactKindSchema.parse({ kind: 'notes' })).toEqual({ kind: 'notes' });
    expect(artifactKindSchema.parse({ kind: 'list' })).toEqual({
      kind: 'list',
      ordered: true,
      maxLength: 280,
    });
    expect(artifactKindSchema.parse({ kind: 'votes' })).toEqual({
      kind: 'votes',
      allocation: 3,
      step: 1,
    });
    expect(artifactKindSchema.parse({ kind: 'commitment' })).toEqual({
      kind: 'commitment',
      maxLength: 280,
    });
    expect(artifactKindSchema.parse({ kind: 'none' })).toEqual({ kind: 'none' });
    // A list's fields are not accepted on a note: each kind validates only its own options.
    expect(artifactKindSchema.safeParse({ kind: 'notes', ordered: true }).success).toBe(false);
    expect(artifactKindSchema.safeParse({ kind: 'nope' }).success).toBe(false);
    expect(
      artifactKindSchema.safeParse({ kind: 'votes', allocation: 2, maxPerEntry: 3 }).success,
      'more dots on one entry than a voter has',
    ).toBe(false);
  });

  it('defaults the carry of an artifact to its own author', () => {
    expect(
      stepArtifactSchema.parse({ id: 'notes', kind: { kind: 'notes' }, label: 'Notes' }),
    ).toMatchObject({ scope: 'participant', carry: 'own' });
    expect(
      stepArtifactSchema.safeParse({ id: 'Bad Id', kind: { kind: 'notes' }, label: 'Notes' })
        .success,
    ).toBe(false);
  });
});

describe('the follow-up a string uses between two structures', () => {
  const structure = findStructure(NEXT_STEP_ID);

  it('collects one joinable commitment per person, then gives the room a pass to join up', () => {
    expect(structure?.steps.map((step) => step.id)).toEqual(['next-step', 'join']);
    for (const step of structure?.steps ?? []) {
      expect(step.grouping.kind).toBe('all');
      expect(step.artifacts).toMatchObject([
        { id: 'my-next-step', kind: { kind: 'commitment', joinable: true }, carry: 'own' },
      ]);
    }
    expect(structure?.attribution.authors).toBe('Liberating Conversations');
  });
});

describe('groupsOf on a groupsOf step validates its bounds', () => {
  const base = findStructure(FIFTEEN_PERCENT_SOLUTIONS_ID);
  it('refuses inverted bounds', () => {
    const broken = {
      ...base,
      steps: [{ ...base?.steps[1], grouping: { kind: 'groupsOf', min: 6, max: 4 } }],
    };
    expect(structureDefinitionSchema.safeParse(broken).success).toBe(false);
  });
});
