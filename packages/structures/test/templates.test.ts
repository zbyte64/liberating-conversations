/**
 * Starter templates (Phase 3): the two strings the roadmap names, built from the shipped
 * definitions, valid against the string schema, with carry-overs that point at artifacts the
 * structures really collect.
 */
import { describe, expect, it } from 'vitest';

import {
  BLAMELESS_REVIEW_TEMPLATE_ID,
  BRAINWRITING_ROUND_ID,
  BRING_ALIGNMENT_TEMPLATE_ID,
  CHOOSE_IDEAS_TEMPLATE_ID,
  CONSENT_ROUND_ID,
  CIRCLE_MEETING_TEMPLATE_ID,
  CREATIVE_DESTRUCTION_ID,
  DECIDE_TEMPLATE_ID,
  FIFTEEN_PERCENT_SOLUTIONS_ID,
  FISHBOWL_ID,
  FOCUS_REVIEW_TEMPLATE_ID,
  FOUND_A_WORKING_GROUP_HELP,
  FOUND_A_WORKING_GROUP_TEMPLATE_ID,
  FOUND_A_PUBLIC_GROUP_TEMPLATE_ID,
  GET_UNSTUCK_TEMPLATE_ID,
  PROPOSAL_FORMING_ID,
  SELECTION_PROCESS_ID,
  GROUP_STORY_TEMPLATE_ID,
  HEAR_THE_SPREAD_TEMPLATE_ID,
  IMPACT_EFFORT_MAP_ID,
  IMPROMPTU_NETWORKING_ID,
  KICKOFF_TEMPLATE_ID,
  LEAN_COFFEE_ID,
  MIN_SPECS_ID,
  NINE_WHYS_ID,
  ONE_TWO_FOUR_ALL_ID,
  PEER_HELP_TEMPLATE_ID,
  PICTURE_FORMING_TEMPLATE_ID,
  PROPOSAL_FORMING_TEMPLATE_ID,
  PURPOSE_TEMPLATE_ID,
  RETROSPECTIVE_TEMPLATE_ID,
  RISK_CHECK_TEMPLATE_ID,
  SHIFT_AND_SHARE_ID,
  SHIPPED_BOARDS,
  SHOWCASE_TEMPLATE_ID,
  SPIRAL_JOURNAL_ID,
  TEAM_PULSE_ID,
  CRITICAL_UNCERTAINTIES_ID,
  STATEMENT_BUILDER_ID,
  STRATEGY_CHECK_TEMPLATE_ID,
  TACTICAL_MEETING_TEMPLATE_ID,
  TEAM_AGREEMENTS_TEMPLATE_ID,
  TEAM_RETRO_TEMPLATE_ID,
  TEMPLATES,
  VALUE_CHAIN_MAP_ID,
  WHAT_SO_WHAT_NOW_WHAT_ID,
  buildTemplate,
  checkCarryOvers,
  defaultCarryOver,
  findStructure,
  findTemplate,
  kickoffString,
  lsStringSchema,
  plansFor,
  retrospectiveString,
} from '../src/index.js';

const resolve = findStructure;

describe('starter templates', () => {
  it('offers kickoff, retrospective and the situation recipes, by id', () => {
    expect(TEMPLATES.map((template) => template.id)).toEqual([
      KICKOFF_TEMPLATE_ID,
      RETROSPECTIVE_TEMPLATE_ID,
      GET_UNSTUCK_TEMPLATE_ID,
      RISK_CHECK_TEMPLATE_ID,
      CHOOSE_IDEAS_TEMPLATE_ID,
      TEAM_AGREEMENTS_TEMPLATE_ID,
      HEAR_THE_SPREAD_TEMPLATE_ID,
      PEER_HELP_TEMPLATE_ID,
      STRATEGY_CHECK_TEMPLATE_ID,
      SHOWCASE_TEMPLATE_ID,
      DECIDE_TEMPLATE_ID,
      PURPOSE_TEMPLATE_ID,
      TEAM_RETRO_TEMPLATE_ID,
      BRING_ALIGNMENT_TEMPLATE_ID,
      BLAMELESS_REVIEW_TEMPLATE_ID,
      GROUP_STORY_TEMPLATE_ID,
      CIRCLE_MEETING_TEMPLATE_ID,
      TACTICAL_MEETING_TEMPLATE_ID,
      PROPOSAL_FORMING_TEMPLATE_ID,
      PICTURE_FORMING_TEMPLATE_ID,
      FOCUS_REVIEW_TEMPLATE_ID,
      FOUND_A_WORKING_GROUP_TEMPLATE_ID,
      FOUND_A_PUBLIC_GROUP_TEMPLATE_ID,
    ]);
    for (const id of [
      KICKOFF_TEMPLATE_ID,
      RETROSPECTIVE_TEMPLATE_ID,
      GET_UNSTUCK_TEMPLATE_ID,
      TEAM_RETRO_TEMPLATE_ID,
      BRING_ALIGNMENT_TEMPLATE_ID,
      BLAMELESS_REVIEW_TEMPLATE_ID,
      GROUP_STORY_TEMPLATE_ID,
    ]) {
      expect(findTemplate(id), id).toBeDefined();
    }
    expect(findTemplate('nope')).toBeUndefined();
  });

  it('builds "Kickoff: Impromptu Networking → 1-2-4-All → 15% Solutions"', () => {
    const string = kickoffString();
    expect(string.title).toBe('Kickoff: Impromptu Networking → 1-2-4-All → 15% Solutions');
    expect(string.steps.map((step) => step.structureId)).toEqual([
      IMPROMPTU_NETWORKING_ID,
      ONE_TWO_FOUR_ALL_ID,
      FIFTEEN_PERCENT_SOLUTIONS_ID,
    ]);
    expect(lsStringSchema.safeParse(string).success).toBe(true);
    // The planner's own question and both structures' invitations survive into the entries.
    expect(string.invitation.length).toBeGreaterThan(0);
    expect(string.steps[0]?.invitation).toMatch(/What do you want/);
    expect(string.steps[2]?.invitation).toMatch(/smallest first move/);
  });

  it('builds "Retrospective: What So What Now What → Lean Coffee → 15% Solutions"', () => {
    const string = retrospectiveString();
    expect(string.title).toBe('Retrospective: What So What Now What → Lean Coffee → 15% Solutions');
    expect(string.steps.map((step) => step.structureId)).toEqual([
      WHAT_SO_WHAT_NOW_WHAT_ID,
      LEAN_COFFEE_ID,
      FIFTEEN_PERCENT_SOLUTIONS_ID,
    ]);
    expect(lsStringSchema.safeParse(string).success).toBe(true);
  });

  it('maps carry-overs between structures, and every mapping names a real artifact', () => {
    for (const string of [kickoffString(), retrospectiveString()]) {
      const plans = plansFor(string, resolve);
      expect(checkCarryOvers(string, plans), string.id).toEqual([]);
      // The first entry carries nothing: there is nothing before it.
      expect(string.steps[0]?.carryOver).toEqual([]);
      for (const [index, step] of string.steps.entries()) {
        if (index === 0) continue;
        for (const carry of step.carryOver) expect(carry.scope).toBe('own');
      }
    }
  });

  it('carries only the previous structure’s harvest output into the next one', () => {
    // Kickoff: Impromptu Networking's harvest is spoken, so 1-2-4-All starts empty; 15%
    // Solutions starts from the released wall of ideas, not every raw note of 1-2-4-All.
    const kickoff = kickoffString();
    expect(kickoff.steps[1]?.carryOver).toEqual([]);
    expect(kickoff.steps[2]?.carryOver).toEqual([
      { fromArtifact: 'ideas', toArtifact: 'solo-notes', scope: 'own' },
    ]);
    // Retrospective: the Now What commitments seed Lean Coffee's topics, whose cards feed
    // 15% Solutions' first cards.
    expect(retrospectiveString().steps[1]?.carryOver).toEqual([
      { fromArtifact: 'next-step', toArtifact: 'topics', scope: 'own' },
    ]);
    expect(retrospectiveString().steps[2]?.carryOver).toEqual([
      { fromArtifact: 'topics', toArtifact: 'solo-notes', scope: 'own' },
    ]);
    // The same pair produces the same default mapping from the library helper.
    expect(defaultCarryOver(ONE_TWO_FOUR_ALL_ID, FIFTEEN_PERCENT_SOLUTIONS_ID)).toEqual({
      fromArtifact: 'ideas',
      toArtifact: 'solo-notes',
      scope: 'own',
    });
    expect(defaultCarryOver(WHAT_SO_WHAT_NOW_WHAT_ID, FIFTEEN_PERCENT_SOLUTIONS_ID)).toEqual({
      fromArtifact: 'next-step',
      toArtifact: 'solo-notes',
      scope: 'own',
    });
    // A structure whose first step is facilitator framing is not seeded with earlier notes.
    expect(defaultCarryOver(SPIRAL_JOURNAL_ID, CREATIVE_DESTRUCTION_ID)).toBeUndefined();
    expect(defaultCarryOver(SHIFT_AND_SHARE_ID, MIN_SPECS_ID)).toBeUndefined();
  });

  it('refuses a template that moves an artifact the earlier structure never collects', () => {
    const broken = {
      id: 'broken',
      title: 'Broken',
      summary: 'Moves something nobody writes.',
      entries: [
        { structureId: FIFTEEN_PERCENT_SOLUTIONS_ID },
        {
          structureId: ONE_TWO_FOUR_ALL_ID,
          carries: [{ from: 'not-collected', to: 'notes' }],
        },
      ],
    };
    expect(() => buildTemplate(broken)).toThrow(/collects no not-collected/);
  });

  it('refuses a template that moves an artifact into a structure that does not collect it', () => {
    const broken = {
      id: 'broken',
      title: 'Broken',
      summary: 'Moves something into the wrong artifact id.',
      entries: [
        { structureId: IMPROMPTU_NETWORKING_ID },
        {
          structureId: FIFTEEN_PERCENT_SOLUTIONS_ID,
          carries: [{ from: 'notes', to: 'not-collected-either' }],
        },
      ],
    };
    expect(() => buildTemplate(broken)).toThrow(/collects no not-collected-either/);
  });

  it('ends each template on a structure that says what happens next', () => {
    for (const string of [kickoffString(), retrospectiveString()]) {
      const last = string.steps[string.steps.length - 1];
      const structure = findStructure(last?.structureId ?? '');
      expect(structure?.summaryScreen, string.id).toBeDefined();
    }
  });

  it('validates every situation recipe against the schema and the carry-over rules', () => {
    for (const template of TEMPLATES) {
      const string = buildTemplate(template);
      expect(lsStringSchema.safeParse(string).success, template.id).toBe(true);
      expect(checkCarryOvers(string, plansFor(string, resolve)), template.id).toEqual([]);
      // Every recipe carries a title, a one-line situation and a session question.
      expect(template.title.length, template.id).toBeGreaterThan(0);
      expect(template.summary.length, template.id).toBeGreaterThan(0);
      expect(string.invitation.length, template.id).toBeGreaterThan(0);
      expect(string.summary.length, template.id).toBeLessThanOrEqual(400);
      // Every step names the invitation the room hears for it.
      for (const step of string.steps) {
        expect(step.invitation, `${template.id}: ${step.structureId}`).toBeTruthy();
      }
      // Carry-overs only connect neighbouring structures, and none sits on the first step.
      expect(string.steps[0]?.carryOver, template.id).toEqual([]);
      for (const step of string.steps) {
        for (const carry of step.carryOver) expect(carry.scope, template.id).toBe('own');
      }
    }
  });

  it('scales the two long strategy-check structures to 70%', () => {
    const template = findTemplate(STRATEGY_CHECK_TEMPLATE_ID);
    if (!template) throw new Error('strategy-check template missing');
    const string = buildTemplate(template);
    expect(string.steps.map((step) => step.durationMs)).toEqual([undefined, 700, 700, undefined]);
  });

  it('wires the recipes’ carry-overs where the string hands work on', () => {
    const getUnstuckTemplate = findTemplate(GET_UNSTUCK_TEMPLATE_ID);
    if (!getUnstuckTemplate) throw new Error('get-unstuck template missing');
    const getUnstuck = buildTemplate(getUnstuckTemplate);
    expect(getUnstuck.steps[1]?.carryOver).toEqual([
      { fromArtifact: 'whys', toArtifact: 'notes', scope: 'own' },
    ]);
    expect(getUnstuck.steps[2]?.carryOver).toEqual([
      { fromArtifact: 'notes', toArtifact: 'solo-notes', scope: 'own' },
    ]);
    expect(getUnstuck.steps[3]?.carryOver).toEqual([
      { fromArtifact: 'my-next-step', toArtifact: 'my-next-step', scope: 'own' },
    ]);
    const chooseTemplate = findTemplate(CHOOSE_IDEAS_TEMPLATE_ID);
    if (!chooseTemplate) throw new Error('choose-ideas template missing');
    const choose = buildTemplate(chooseTemplate);
    expect(choose.steps[1]?.carryOver).toEqual([
      { fromArtifact: 'ideas', toArtifact: 'options', scope: 'own' },
      { fromArtifact: 'builds', toArtifact: 'options', scope: 'own' },
    ]);
    expect(choose.steps[2]?.carryOver).toEqual([
      { fromArtifact: 'options', toArtifact: 'solo-notes', scope: 'own' },
    ]);
  });

  it('offers the three shipped side boards in every recipe', () => {
    expect(SHIPPED_BOARDS.map((board) => board.id)).toEqual([
      'parking-lot',
      'agreements',
      'decisions',
    ]);
    for (const template of TEMPLATES) {
      const boards = buildTemplate(template).boards ?? [];
      if (template.id === CIRCLE_MEETING_TEMPLATE_ID) {
        expect(boards, template.id).toEqual(
          SHIPPED_BOARDS.map((board) => ({ ...board, keep: true })),
        );
      } else {
        expect(boards, template.id).toEqual(SHIPPED_BOARDS);
      }
    }
  });

  it('ships the second-batch starter strings with real structures and carry-overs', () => {
    const structuresOf = (id: string): string[] => {
      const template = findTemplate(id);
      if (!template) throw new Error(`missing template ${id}`);
      return buildTemplate(template).steps.map((step) => step.structureId);
    };
    expect(structuresOf(TEAM_RETRO_TEMPLATE_ID)).toEqual([
      TEAM_PULSE_ID,
      LEAN_COFFEE_ID,
      FIFTEEN_PERCENT_SOLUTIONS_ID,
    ]);
    expect(structuresOf(BRING_ALIGNMENT_TEMPLATE_ID)).toEqual([
      NINE_WHYS_ID,
      MIN_SPECS_ID,
      CONSENT_ROUND_ID,
    ]);
    expect(structuresOf(BLAMELESS_REVIEW_TEMPLATE_ID)).toEqual([
      WHAT_SO_WHAT_NOW_WHAT_ID,
      FIFTEEN_PERCENT_SOLUTIONS_ID,
    ]);
    expect(structuresOf(GROUP_STORY_TEMPLATE_ID)).toEqual([
      CRITICAL_UNCERTAINTIES_ID,
      STATEMENT_BUILDER_ID,
    ]);
    const teamRetro = findTemplate(TEAM_RETRO_TEMPLATE_ID);
    const blameless = findTemplate(BLAMELESS_REVIEW_TEMPLATE_ID);
    if (!teamRetro || !blameless) throw new Error('second-batch templates missing');
    expect(buildTemplate(teamRetro).steps[1]?.carryOver).toEqual([
      { fromArtifact: 'actions', toArtifact: 'topics', scope: 'own' },
    ]);
    expect(buildTemplate(blameless).steps[1]?.carryOver).toEqual([
      { fromArtifact: 'next-step', toArtifact: 'solo-notes', scope: 'own' },
    ]);
  });

  it('ships found-a-public-group with membership cards proposing knock and listed', () => {
    const template = findTemplate(FOUND_A_PUBLIC_GROUP_TEMPLATE_ID);
    if (!template) throw new Error('found-a-public-group template missing');
    const string = buildTemplate(template, { languages: ['de'] });
    expect(lsStringSchema.safeParse(string).success).toBe(true);
    const working = findTemplate(FOUND_A_WORKING_GROUP_TEMPLATE_ID);
    if (!working) throw new Error('found-a-working-group template missing');
    expect(string.steps.map((step) => step.structureId)).toEqual(
      buildTemplate(working).steps.map((step) => step.structureId),
    );
    expect(string.steps[2]?.starterCards?.map((card) => card.charter)).toEqual([
      { field: 'joinRule', value: 'knock' },
      { field: 'size', value: 12 },
      { field: 'identity', value: 'names' },
      { field: 'visibility', value: 'listed' },
      { field: 'agents', value: 'observe' },
      { field: 'languages', value: ['de'] },
      { field: 'nudges', value: 'person' },
    ]);
    // The name card a listing needs is still proposed in the first sitting.
    expect(string.steps[1]?.starterCards?.[0]?.charter?.field).toBe('name');
  });

  it('ships found-a-working-group as three async sittings with prefilled charter and rule cards', () => {
    const template = findTemplate(FOUND_A_WORKING_GROUP_TEMPLATE_ID);
    if (!template) throw new Error('found-a-working-group template missing');
    expect(template.help).toBe(FOUND_A_WORKING_GROUP_HELP);
    expect(template.help).toMatch(/5–15/);
    expect(template.help).toMatch(/40/);
    const string = buildTemplate(template, { languages: ['fr-CA'] });
    expect(lsStringSchema.safeParse(string).success).toBe(true);
    expect(string.steps.map((step) => step.structureId)).toEqual([
      PROPOSAL_FORMING_ID,
      CONSENT_ROUND_ID,
      CONSENT_ROUND_ID,
      CONSENT_ROUND_ID,
      SELECTION_PROCESS_ID,
      SELECTION_PROCESS_ID,
    ]);
    // Every sitting can run async through personal links.
    for (const entry of string.steps) {
      const structure = findStructure(entry.structureId);
      const tempo = entry.tempo ?? {};
      for (const step of structure?.steps ?? []) {
        expect(tempo[step.id], `${entry.structureId}/${step.id}`).toMatchObject({
          kind: 'async',
          gate: { whenAllDone: true, silence: 'not-yet' },
        });
      }
    }
    const membership = string.steps[2];
    const cards = membership?.starterCards ?? [];
    expect(cards).toHaveLength(7);
    expect(cards.map((card) => card.charter)).toEqual([
      { field: 'joinRule', value: 'invite' },
      { field: 'size', value: 12 },
      { field: 'identity', value: 'names' },
      { field: 'visibility', value: 'hidden' },
      { field: 'agents', value: 'observe' },
      { field: 'languages', value: ['fr-CA'] },
      { field: 'nudges', value: 'person' },
    ]);
    expect(cards.every((card) => card.artifactId === 'proposals')).toBe(true);
    const rules = string.steps[3]?.starterCards ?? [];
    expect(rules.length).toBeGreaterThan(0);
    expect(rules.every((card) => card.roomRule !== undefined)).toBe(true);
    // Without an explicit language the card starts from English.
    expect(buildTemplate(template).steps[2]?.starterCards?.[5]?.charter).toEqual({
      field: 'languages',
      value: ['en'],
    });
  });

  it('places the new structures in suitable recipes', () => {
    const recipeStructures = (id: string): string[] => {
      const template = findTemplate(id);
      if (!template) throw new Error(`missing template ${id}`);
      return buildTemplate(template).steps.map((step) => step.structureId);
    };
    expect(recipeStructures(RETROSPECTIVE_TEMPLATE_ID)).toContain(LEAN_COFFEE_ID);
    expect(recipeStructures(HEAR_THE_SPREAD_TEMPLATE_ID)).toContain(LEAN_COFFEE_ID);
    expect(recipeStructures(CHOOSE_IDEAS_TEMPLATE_ID)).toContain(BRAINWRITING_ROUND_ID);
    expect(recipeStructures(CHOOSE_IDEAS_TEMPLATE_ID)).toContain(IMPACT_EFFORT_MAP_ID);
    expect(recipeStructures(DECIDE_TEMPLATE_ID)).toContain(CONSENT_ROUND_ID);
    expect(recipeStructures(GET_UNSTUCK_TEMPLATE_ID)).toContain(NINE_WHYS_ID);
    expect(recipeStructures(PURPOSE_TEMPLATE_ID)).toContain(NINE_WHYS_ID);
    expect(recipeStructures(PURPOSE_TEMPLATE_ID)).toContain(STATEMENT_BUILDER_ID);
    expect(recipeStructures(STRATEGY_CHECK_TEMPLATE_ID)).toContain(VALUE_CHAIN_MAP_ID);
    expect(recipeStructures(SHOWCASE_TEMPLATE_ID)).toContain(FISHBOWL_ID);
  });
});
