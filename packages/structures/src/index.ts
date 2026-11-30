/**
 * `@libcon/structures` — declarative Liberating Structures definitions, written in our own
 * words (see docs/CONTENT_GUIDELINE.md), and the schema that describes them.
 *
 * Phase 2 ships 1-2-4-All and the structure / LS-string schemas; Phase 3 adds the rest of the
 * v1 library and the string builder's structures.
 */
export {
  artifactIdSchema,
  artifactKindSchema,
  artifactScopeSchema,
  attributionSchema,
  carrySchema,
  groupingRuleSchema,
  stepArtifactSchema,
  stepViewSchema,
  stepVisibilitySchema,
  structureDefinitionSchema,
  structureStepSchema,
  type ArtifactCarry,
  type ArtifactKind,
  type ArtifactScope,
  type Attribution,
  type GroupingRule,
  type StepArtifact,
  type StepView,
  type StepVisibility,
  type StructureDefinition,
  type StructureInput,
  type StructureStep,
} from './schema.js';
export {
  ONE_TWO_FOUR_ALL_ID,
  ONE_TWO_FOUR_ALL_URL,
  STRUCTURES,
  findStructure,
  oneTwoFourAll,
} from './one-two-four-all.js';
export {
  carryOverSchema,
  deepFreeze,
  expandedLsStringSchema,
  lsStringSchema,
  parseLsString,
  stringStepSchema,
  type CarryOver,
  type ExpandedLsString,
  type LsString,
  type StringStep,
} from './string.js';
export { schemaEntries, toJsonSchemas } from './json-schema.js';
