/**
 * What a structure consumes and produces (ADR 0035 §10): `produces` is declared on the
 * definition, `consumedArtifacts` derives what the first step takes in, and `suggestNext`
 * ranks the structures whose first step fits what the previous one produced.
 */
import { describe, expect, it } from 'vitest';

import {
  consumedArtifacts,
  defaultCarryOver,
  findStructure,
  harvestOutputIds,
  oneTwoFourAll,
  structureDefinitionSchema,
  suggestNext,
  type StructureDefinition,
} from '../src/index.js';

function definitionOf(id: string): StructureDefinition {
  const structure = findStructure(id);
  if (!structure) throw new Error(`no structure ${id}`);
  return structure;
}

describe('what a structure produces', () => {
  it('reads the artifact ids from the definition’s produces, most important first', () => {
    expect(harvestOutputIds('1-2-4-all')).toEqual(['ideas', 'harvest']);
    expect(harvestOutputIds('what-so-what-now-what')).toEqual([
      'next-step',
      'what-list',
      'so-what-list',
    ]);
    expect(harvestOutputIds('folding-spectrogram')).toEqual(['stance']);
    expect(harvestOutputIds('no-such-structure')).toEqual([]);
  });

  it('validates tends when present and lets an external definition omit it', () => {
    expect(structureDefinitionSchema.safeParse(oneTwoFourAll).success).toBe(true);
    expect(
      structureDefinitionSchema.safeParse({ ...oneTwoFourAll, tends: undefined }).success,
    ).toBe(true);
    expect(structureDefinitionSchema.safeParse({ ...oneTwoFourAll, tends: [] }).success).toBe(
      false,
    );
    expect(
      structureDefinitionSchema.safeParse({
        ...oneTwoFourAll,
        tends: ['support', 'support'],
      }).success,
    ).toBe(false);
    expect(
      structureDefinitionSchema.safeParse({
        ...oneTwoFourAll,
        tends: ['roles', 'direction', 'support', 'health'],
      }).success,
    ).toBe(false);
    expect(
      structureDefinitionSchema.safeParse({ ...oneTwoFourAll, tends: ['nonsense'] }).success,
    ).toBe(false);
    expect(
      structureDefinitionSchema.safeParse({ ...oneTwoFourAll, tends: ['collaborate', 'support'] })
        .success,
    ).toBe(true);
  });

  it('validates serves, produces and accepts when present, and lets an external definition omit them', () => {
    expect(structureDefinitionSchema.safeParse(oneTwoFourAll).success).toBe(true);
    const withoutHints = structureDefinitionSchema.safeParse({
      ...oneTwoFourAll,
      serves: undefined,
      produces: undefined,
    });
    expect(withoutHints.success).toBe(true);
    expect(structureDefinitionSchema.safeParse({ ...oneTwoFourAll, serves: [] }).success).toBe(
      false,
    );
    expect(
      structureDefinitionSchema.safeParse({
        ...oneTwoFourAll,
        serves: ['connect', 'connect'],
      }).success,
    ).toBe(false);
    expect(
      structureDefinitionSchema.safeParse({
        ...oneTwoFourAll,
        serves: ['connect', 'purpose', 'understand', 'ideas'],
      }).success,
    ).toBe(false);
    expect(
      structureDefinitionSchema.safeParse({ ...oneTwoFourAll, serves: ['nonsense'] }).success,
    ).toBe(false);
    expect(
      structureDefinitionSchema.safeParse({ ...oneTwoFourAll, produces: ['not-declared'] }).success,
    ).toBe(false);
    expect(
      structureDefinitionSchema.safeParse({ ...oneTwoFourAll, produces: ['ideas', 'ideas'] })
        .success,
    ).toBe(false);
    expect(structureDefinitionSchema.safeParse({ ...oneTwoFourAll, produces: [] }).success).toBe(
      false,
    );
    expect(
      structureDefinitionSchema.safeParse({ ...oneTwoFourAll, accepts: ['ideas', 'ideas'] })
        .success,
    ).toBe(false);
    expect(structureDefinitionSchema.safeParse({ ...oneTwoFourAll, accepts: [] }).success).toBe(
      false,
    );
  });
});

describe('what a structure consumes', () => {
  it('takes the participant-writable, carried artifacts of the first step', () => {
    expect(consumedArtifacts(definitionOf('1-2-4-all')).map((artifact) => artifact.id)).toEqual([
      'notes',
    ]);
    expect(
      consumedArtifacts(definitionOf('folding-spectrogram')).map((artifact) => artifact.id),
    ).toEqual(['stance']);
    expect(consumedArtifacts(definitionOf('folding-spectrogram'))[0]?.kind.kind).toBe('position');
    expect(consumedArtifacts(definitionOf('troika-consulting'))[0]?.kind.kind).toBe('commitment');
  });

  it('leaves out facilitator framing, non-carried cards and empty first steps', () => {
    expect(consumedArtifacts(definitionOf('creative-destruction'))).toEqual([]);
    expect(consumedArtifacts(definitionOf('min-specs'))).toEqual([]);
    expect(consumedArtifacts(definitionOf('25-10-crowdsourcing'))).toEqual([]);
    expect(consumedArtifacts(definitionOf('shift-and-share'))).toEqual([]);
    expect(consumedArtifacts(definitionOf('drawing-together'))).toEqual([]);
    expect(consumedArtifacts(definitionOf('spiral-journal'))).toEqual([]);
  });

  it('does not consume votes, drawings or ratings even when they are participant-writable', () => {
    const first = oneTwoFourAll.steps[0];
    if (!first) throw new Error('1-2-4-All has no first step');
    const synthetic = structureDefinitionSchema.parse({
      ...oneTwoFourAll,
      steps: oneTwoFourAll.steps.map((step, index) =>
        index === 0
          ? {
              ...step,
              routing: { of: 'notes', round: 1 },
              artifacts: [
                ...(step.artifacts ?? []),
                { id: 'pick', kind: { kind: 'votes' }, label: 'Pick' },
                {
                  id: 'sketch',
                  kind: { kind: 'drawing' },
                  scope: 'participant',
                  carry: 'none',
                  label: 'Sketch',
                },
                {
                  id: 'score',
                  kind: { kind: 'rating', of: 'notes' },
                  scope: 'participant',
                  carry: 'none',
                  held: true,
                  label: 'Score',
                },
              ],
            }
          : step,
      ),
    });
    expect(consumedArtifacts(synthetic).map((artifact) => artifact.id)).toEqual(['notes']);
  });
});

describe('what goes well next', () => {
  it('lists structures whose consumed kind matches a produced kind, in produces priority order', () => {
    // 15% Solutions produces commitments first, then notes: commitment consumers lead.
    expect(suggestNext('fifteen-percent-solutions')).toEqual([
      'next-step',
      'troika-consulting',
      '1-2-4-all',
      'impromptu-networking',
      'what-so-what-now-what',
      'ecocycle-planning',
      'agreement-and-certainty',
      'critical-uncertainties',
      'social-network-webbing',
      'wise-crowds',
      'lean-coffee',
      'impact-effort-map',
      'consent-round',
      'nine-whys',
      'brainwriting-round',
      'statement-builder',
      'value-chain-map',
      'scored-options',
      'agenda',
      'proposal-forming',
      'picture-forming',
    ]);
    expect(suggestNext('what-so-what-now-what')).toEqual([
      '1-2-4-all',
      'impromptu-networking',
      'fifteen-percent-solutions',
      'ecocycle-planning',
      'agreement-and-certainty',
      'critical-uncertainties',
      'social-network-webbing',
      'wise-crowds',
      'lean-coffee',
      'impact-effort-map',
      'consent-round',
      'nine-whys',
      'brainwriting-round',
      'statement-builder',
      'value-chain-map',
      'scored-options',
      'agenda',
      'proposal-forming',
      'picture-forming',
    ]);
  });

  it('matches positions and never suggests the same structure as its own next step', () => {
    expect(suggestNext('folding-spectrogram')).toEqual(['generative-relationships-star']);
    expect(suggestNext('folding-spectrogram')).not.toContain('folding-spectrogram');
    expect(suggestNext('generative-relationships-star')).not.toContain(
      'generative-relationships-star',
    );
    expect(suggestNext('no-such-structure')).toEqual([]);
  });

  it('keeps the default carry-over choosing the previous harvest output the next structure accepts', () => {
    expect(defaultCarryOver('1-2-4-all', 'fifteen-percent-solutions')).toEqual({
      fromArtifact: 'ideas',
      toArtifact: 'solo-notes',
      scope: 'own',
    });
    // Brainwriting puts its original ideas before the builds, and IEM accepts them.
    expect(defaultCarryOver('brainwriting-round', 'impact-effort-map')).toEqual({
      fromArtifact: 'ideas',
      toArtifact: 'options',
      scope: 'own',
    });
    expect(defaultCarryOver('folding-spectrogram', 'creative-destruction')).toBeUndefined();
    expect(defaultCarryOver('shift-and-share', 'min-specs')).toBeUndefined();
  });

  it('suggests no default carry when the next structure does not accept that output', () => {
    // STAR actions are not CU uncertainties; Troika insights are not a Wise Crowds challenge;
    // IEM options are not Statement Builder pieces (a slotted artifact no notes board fills).
    expect(
      defaultCarryOver('generative-relationships-star', 'critical-uncertainties'),
    ).toBeUndefined();
    expect(defaultCarryOver('troika-consulting', 'wise-crowds')).toBeUndefined();
    expect(defaultCarryOver('impact-effort-map', 'statement-builder')).toBeUndefined();
    expect(defaultCarryOver('drawing-together', 'social-network-webbing')).toBeUndefined();
    expect(defaultCarryOver('ecocycle-planning', 'agreement-and-certainty')).toBeUndefined();
  });
});
