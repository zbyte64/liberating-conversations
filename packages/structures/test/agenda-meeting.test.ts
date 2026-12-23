import { describe, expect, it } from 'vitest';

import {
  ADMIN_ID,
  AGENDA_ID,
  AGENDA_LABELS_ID,
  CHECKLIST_REVIEW_ID,
  CHECK_IN_ID,
  CIRCLE_MEETING_TEMPLATE_ID,
  MEETING_EVALUATION_ID,
  METRICS_REVIEW_ID,
  NEXT_STEP_ID,
  PROGRESS_NOTES_ID,
  READ_BACK_ID,
  TACTICAL_MEETING_TEMPLATE_ID,
  UPDATE_BACKLOG_ID,
  buildTemplate,
  findStructure,
  findTemplate,
  lsStringSchema,
  plansFor,
  readStringFile,
  structureDefinitionSchema,
  toExpandedString,
  toStringFile,
} from '../src/index.js';

const NEW_IDS = [
  CHECK_IN_ID,
  ADMIN_ID,
  AGENDA_ID,
  UPDATE_BACKLOG_ID,
  MEETING_EVALUATION_ID,
  READ_BACK_ID,
  CHECKLIST_REVIEW_ID,
  METRICS_REVIEW_ID,
  PROGRESS_NOTES_ID,
  AGENDA_LABELS_ID,
];

describe('agenda meeting structures (ADR 0053)', () => {
  it('ships every new structure, each validating against the schema', () => {
    for (const id of NEW_IDS) {
      const structure = findStructure(id);
      expect(structure, id).toBeDefined();
      expect(structureDefinitionSchema.safeParse(structure).success, id).toBe(true);
    }
  });

  it('declares the agenda’s published expansion rule', () => {
    const agenda = findStructure(AGENDA_ID);
    expect(agenda?.expands).toEqual({
      topics: 'topics',
      consent: 'verdict',
      routes: {
        report: READ_BACK_ID,
        explore: '1-2-4-all',
        decide: 'consent-round',
      },
      defaultOutcome: 'explore',
      defaultMinutes: 5,
      minMinutes: { report: 5, explore: 10, decide: 15 },
    });
    const topicsStep = agenda?.steps.find((step) => step.id === 'topics');
    const topics = topicsStep?.artifacts.find((artifact) => artifact.id === 'topics');
    expect(topics?.kind).toMatchObject({ kind: 'notes', topic: true });
    const consentStep = agenda?.steps.find((step) => step.id === 'consent');
    const verdict = consentStep?.artifacts.find((artifact) => artifact.id === 'verdict');
    expect(verdict?.kind).toMatchObject({
      kind: 'choice',
      of: 'topics',
      consent: true,
    });
    expect(topicsStep?.surface?.component).toBe('topic-queue');
    expect(consentStep?.surface?.component).toBe('verdict-board');
  });

  it('refuses an expansion whose topics or consent do not fit the rule', () => {
    const agenda = findStructure(AGENDA_ID);
    if (!agenda) throw new Error('agenda missing');
    const badTopics = {
      ...agenda,
      expands: { ...agenda.expands, topics: 'verdict' },
    };
    expect(structureDefinitionSchema.safeParse(badTopics).success).toBe(false);
    const badConsent = {
      ...agenda,
      expands: { ...agenda.expands, consent: 'topics' },
    };
    expect(structureDefinitionSchema.safeParse(badConsent).success).toBe(false);
  });

  it('builds the Circle meeting starter with its agenda expansion routes', () => {
    const template = findTemplate(CIRCLE_MEETING_TEMPLATE_ID);
    if (!template) throw new Error('circle-meeting template missing');
    const string = buildTemplate(template);
    expect(lsStringSchema.safeParse(string).success).toBe(true);
    expect(string.steps.map((step) => step.structureId)).toEqual([
      CHECK_IN_ID,
      ADMIN_ID,
      AGENDA_ID,
      UPDATE_BACKLOG_ID,
      MEETING_EVALUATION_ID,
    ]);
    const plans = plansFor(string);
    expect(plans.map((plan) => plan.id)).toEqual(
      expect.arrayContaining(['agenda', 'read-back', '1-2-4-all', 'consent-round']),
    );
    const agendaPlan = plans.find((plan) => plan.id === AGENDA_ID);
    expect(agendaPlan?.expands?.routes).toEqual({
      report: READ_BACK_ID,
      explore: '1-2-4-all',
      decide: 'consent-round',
    });
    // String file round-trip preserves the agenda expansion and its route plans.
    const file = toStringFile(string);
    const read = readStringFile(JSON.stringify(file));
    expect(read.ok, read.ok ? '' : read.error).toBe(true);
    if (!read.ok) return;
    expect(read.file.structures).toEqual(file.structures);
    expect(read.file.structures.find((plan) => plan.id === AGENDA_ID)?.expands).toEqual(
      agendaPlan?.expands,
    );
    const expanded = toExpandedString(string);
    expect(expanded.structures.map((structure) => structure.id)).toEqual(
      expect.arrayContaining([AGENDA_ID, READ_BACK_ID, '1-2-4-all', 'consent-round']),
    );
  });

  it('builds the Tactical meeting starter with its checklist, metrics and triage steps', () => {
    const template = findTemplate(TACTICAL_MEETING_TEMPLATE_ID);
    if (!template) throw new Error('tactical-meeting template missing');
    const string = buildTemplate(template);
    expect(lsStringSchema.safeParse(string).success).toBe(true);
    expect(string.steps.map((step) => step.structureId)).toEqual([
      CHECK_IN_ID,
      CHECKLIST_REVIEW_ID,
      METRICS_REVIEW_ID,
      PROGRESS_NOTES_ID,
      AGENDA_LABELS_ID,
      NEXT_STEP_ID,
      CHECK_IN_ID,
    ]);
    const triage = string.steps.find((step) => step.structureId === NEXT_STEP_ID);
    expect(triage?.prompt).toMatch(/Triage each label/);
    const checklist = findStructure(CHECKLIST_REVIEW_ID)?.steps[0]?.artifacts[0];
    expect(checklist?.kind).toMatchObject({
      kind: 'grid',
      rows: { kind: 'people' },
      write: 'own-row',
    });
    const metrics = findStructure(METRICS_REVIEW_ID)?.steps[0]?.artifacts[0];
    expect(metrics?.kind).toMatchObject({ kind: 'score' });
    const file = toStringFile(string);
    const read = readStringFile(JSON.stringify(file));
    expect(read.ok, read.ok ? '' : read.error).toBe(true);
    if (!read.ok) return;
    expect(read.file.string).toEqual(string);
  });

  it('credits S3 / MVOS on the adapted meeting structures and omits the Holacracy name', () => {
    const agenda = findStructure(AGENDA_ID);
    expect(agenda?.attribution.authors).toMatch(/Bockelbrink/);
    expect(agenda?.attribution.note).toMatch(/Many Voices One Song/);
    for (const id of NEW_IDS) {
      const structure = findStructure(id);
      const text = JSON.stringify(structure);
      expect(text, id).not.toMatch(/Holacracy/i);
    }
  });
});
