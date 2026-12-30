/**
 * `@libcon/structures` — declarative Liberating Structures definitions, written in our own
 * words (see docs/CONTENT_GUIDELINE.md), and the schema that describes them.
 *
 * Phase 2 shipped 1-2-4-All and the structure / LS-string schemas; Phase 3 adds the rest of
 * the v1 library (Impromptu Networking, What So What Now What?, 15% Solutions), the
 * follow-up structure a string uses between two of them, the artifact kinds they collect,
 * and the starter templates. A structure is one definition file and nothing else: the
 * library below is a list, and the engine never imports it.
 */
export {
  artifactKindSchema,
  artifactScopeSchema,
  SCORE_SCALES,
  isScoreScale,
  scoreScaleSchema,
  attributionSchema,
  carrySchema,
  COHORT_GROUPING_KINDS,
  cohortEligibilityIssue,
  GRID_TEXT_MAX,
  groupingRuleSchema,
  isBallotArtifact,
  LINK_RELATIONS,
  CUSTOM_STRUCTURE_PREFIX,
  MAX_STRING_BOARD_BYTES,
  boardsBytes,
  isCustomStructureId,
  resolvedHold,
  resolvedReveal,
  stepArtifactSchema,
  stepBoard,
  stepViewSchema,
  STUCK_RUNGS,
  structureDefinitionSchema,
  structureStepSchema,
  stuckRungSchema,
  surfaceSchema,
  type ArtifactCarry,
  type CohortEligibleStep,
  type ArtifactKind,
  type ArtifactKindName,
  type ArtifactReveal,
  type ArtifactScope,
  type Attribution,
  type GroupingRule,
  type HoldableArtifact,
  type StepArtifact,
  type StepSurface,
  type StepView,
  type StructureDefinition,
  type StructureInput,
  type StructurePlanLike,
  type StructureStep,
  type StuckRung,
  type SummaryScreen,
} from './schema.js';
export { resolveBoardText, type BoardTextContext } from './board-text.js';
export {
  balanceBoard,
  gridBoard,
  lanesBoard,
  planeBoard,
  queueBoard,
  radialBoard,
  ringsBoard,
  spectrumBoard,
  storyArcBoard,
  type BalanceBoardOptions,
  type GridBoardOptions,
  type LanesBoardOptions,
  type PlaneBoardOptions,
  type QueueBoardOptions,
  type RadialBoardOptions,
  type RingsBoardOptions,
  type SpectrumBoardOptions,
  type StoryArcBoardOptions,
  type StoryArcShape,
} from './board-generators.js';
export { ONE_TWO_FOUR_ALL_ID, ONE_TWO_FOUR_ALL_URL, oneTwoFourAll } from './one-two-four-all.js';
export {
  IMPROMPTU_NETWORKING_ID,
  IMPROMPTU_NETWORKING_ROUNDS,
  IMPROMPTU_NETWORKING_URL,
  impromptuNetworking,
} from './impromptu-networking.js';
export {
  WHAT_SO_WHAT_NOW_WHAT_ID,
  WHAT_SO_WHAT_NOW_WHAT_URL,
  whatSoWhatNowWhat,
} from './what-so-what-now-what.js';
export {
  FIFTEEN_PERCENT_SOLUTIONS_ID,
  FIFTEEN_PERCENT_SOLUTIONS_URL,
  fifteenPercentSolutions,
} from './fifteen-percent-solutions.js';
export {
  ECOCYCLE_PLANNING_ID,
  ECOCYCLE_PLANNING_URL,
  ecocyclePlanning,
} from './ecocycle-planning.js';
export {
  AGREEMENT_AND_CERTAINTY_ID,
  AGREEMENT_AND_CERTAINTY_URL,
  agreementAndCertainty,
} from './agreement-and-certainty.js';
export {
  CRITICAL_UNCERTAINTIES_ID,
  CRITICAL_UNCERTAINTIES_URL,
  criticalUncertainties,
} from './critical-uncertainties.js';
export {
  FOLDING_SPECTROGRAM_ID,
  FOLDING_SPECTROGRAM_URL,
  foldingSpectrogram,
} from './folding-spectrogram.js';
export {
  GENERATIVE_RELATIONSHIPS_STAR_ID,
  GENERATIVE_RELATIONSHIPS_STAR_URL,
  generativeRelationshipsStar,
} from './generative-relationships-star.js';
export {
  DRAWING_TOGETHER_ID,
  DRAWING_TOGETHER_URL,
  drawingTogether,
  drawingTogetherDefinition,
} from './drawing-together.js';
export {
  SOCIAL_NETWORK_WEBBING_ID,
  SOCIAL_NETWORK_WEBBING_URL,
  socialNetworkWebbing,
  socialNetworkWebbingDefinition,
} from './social-network-webbing.js';
export {
  TWENTY_FIVE_TEN_ID,
  TWENTY_FIVE_TEN_URL,
  twentyFiveTen,
  twentyFiveTenDefinition,
} from './twenty-five-ten.js';
export { NEXT_STEP_ID, NEXT_STEP_INVITATION, nextStep } from './next-step.js';
export { SPIRAL_JOURNAL_ID, SPIRAL_JOURNAL_URL, spiralJournal } from './spiral-journal.js';
export {
  TROIKA_CONSULTING_ID,
  TROIKA_CONSULTING_URL,
  troikaConsulting,
  troikaConsultingDefinition,
} from './troika-consulting.js';
export {
  WISE_CROWDS_ID,
  WISE_CROWDS_URL,
  wiseCrowds,
  wiseCrowdsDefinition,
} from './wise-crowds.js';
export { MIN_SPECS_ID, MIN_SPECS_URL, minSpecs } from './min-specs.js';
export {
  CREATIVE_DESTRUCTION_ID,
  CREATIVE_DESTRUCTION_URL,
  creativeDestruction,
} from './creative-destruction.js';
export { SHIFT_AND_SHARE_ID, SHIFT_AND_SHARE_URL, shiftAndShare } from './shift-and-share.js';
export {
  LEAN_COFFEE_ID,
  LEAN_COFFEE_ROUNDS,
  LEAN_COFFEE_URL,
  leanCoffee,
  leanCoffeeDefinition,
} from './lean-coffee.js';
export {
  IMPACT_EFFORT_MAP_ID,
  impactEffortMap,
  impactEffortMapDefinition,
} from './impact-effort-map.js';
export {
  CONSENT_ROUND_ID,
  CONSENT_ROUND_URL,
  consentRound,
  consentRoundDefinition,
} from './consent-round.js';
export { NINE_WHYS_ID, NINE_WHYS_URL, nineWhys, nineWhysDefinition } from './nine-whys.js';
export { FISHBOWL_ID, FISHBOWL_URL, fishbowl, fishbowlDefinition } from './fishbowl.js';
export {
  BRAINWRITING_ROUND_ID,
  brainwritingRound,
  brainwritingRoundDefinition,
} from './brainwriting-round.js';
export {
  STATEMENT_BUILDER_ID,
  statementBuilder,
  statementBuilderDefinition,
} from './statement-builder.js';
export {
  VALUE_CHAIN_MAP_ID,
  VALUE_CHAIN_MAP_URL,
  valueChainMap,
  valueChainMapDefinition,
} from './value-chain-map.js';
export {
  PEER_APPRECIATION_ID,
  peerAppreciation,
  peerAppreciationDefinition,
} from './peer-appreciation.js';
export { SCORED_OPTIONS_ID, scoredOptions, scoredOptionsDefinition } from './scored-options.js';
export { TEAM_PULSE_ID, teamPulse, teamPulseDefinition } from './team-pulse.js';
export { CHECK_IN_ID, checkIn, checkInDefinition } from './check-in.js';
export { ADMIN_ID, admin, adminDefinition } from './admin.js';
export { AGENDA_ID, AGENDA_URL, agenda, agendaDefinition } from './agenda.js';
export { UPDATE_BACKLOG_ID, updateBacklog, updateBacklogDefinition } from './update-backlog.js';
export {
  MEETING_EVALUATION_ID,
  meetingEvaluation,
  meetingEvaluationDefinition,
} from './meeting-evaluation.js';
export { READ_BACK_ID, readBack, readBackDefinition } from './read-back.js';
export {
  CHECKLIST_REVIEW_ID,
  checklistReview,
  checklistReviewDefinition,
} from './checklist-review.js';
export { METRICS_REVIEW_ID, metricsReview, metricsReviewDefinition } from './metrics-review.js';
export { PROGRESS_NOTES_ID, progressNotes, progressNotesDefinition } from './progress-notes.js';
export { AGENDA_LABELS_ID, agendaLabels, agendaLabelsDefinition } from './agenda-labels.js';
export {
  SELECTION_PROCESS_ID,
  selectionProcess,
  selectionProcessDefinition,
} from './selection-process.js';
export {
  PROPOSAL_FORMING_ID,
  proposalForming,
  proposalFormingDefinition,
} from './proposal-forming.js';
export { PICTURE_FORMING_ID, pictureForming, pictureFormingDefinition } from './picture-forming.js';
export { FOCUS_REVIEW_ID, focusReview, focusReviewDefinition } from './focus-review.js';
export { STRUCTURES, findStructure } from './library.js';
export { resolveStructure, resolverFor, type StructureSource } from './resolve.js';
export { consumedArtifacts, defaultCarryOver, harvestOutputIds, suggestNext } from './outputs.js';
export {
  BLAMELESS_REVIEW_TEMPLATE_ID,
  BRING_ALIGNMENT_TEMPLATE_ID,
  CHOOSE_IDEAS_TEMPLATE_ID,
  CIRCLE_MEETING_TEMPLATE_ID,
  DECIDE_TEMPLATE_ID,
  FOCUS_REVIEW_TEMPLATE_ID,
  FOUND_A_WORKING_GROUP_HELP,
  FOUND_A_WORKING_GROUP_TEMPLATE_ID,
  FOUND_A_PUBLIC_GROUP_TEMPLATE_ID,
  GET_UNSTUCK_TEMPLATE_ID,
  GOVERNANCE_BOARD,
  GROUP_STORY_TEMPLATE_ID,
  HEAR_THE_SPREAD_TEMPLATE_ID,
  KICKOFF_TEMPLATE_ID,
  PEER_HELP_TEMPLATE_ID,
  PICTURE_FORMING_TEMPLATE_ID,
  PROPOSAL_FORMING_TEMPLATE_ID,
  PURPOSE_TEMPLATE_ID,
  RETROSPECTIVE_TEMPLATE_ID,
  RISK_CHECK_TEMPLATE_ID,
  SHIPPED_BOARDS,
  SHOWCASE_TEMPLATE_ID,
  SIDE_BOARD_PRESETS,
  STARTER_ROOM_RULES,
  STRATEGY_CHECK_TEMPLATE_ID,
  TACTICAL_MEETING_TEMPLATE_ID,
  TEAM_AGREEMENTS_TEMPLATE_ID,
  TEAM_RETRO_TEMPLATE_ID,
  TEMPLATES,
  buildTemplate,
  findTemplate,
  foundAWorkingGroupString,
  foundingCharterProposals,
  foundingNameProposal,
  foundingRuleProposals,
  kickoffString,
  retrospectiveString,
  templateLanguages,
  type TemplateBuildOptions,
  type TemplateEntry,
  type TemplateSpec,
} from './templates.js';
export {
  STRING_FILE_FORMAT,
  STRING_FILE_VERSION,
  checkCarryOvers,
  checkTempoOverrides,
  instantiateString,
  plansFor,
  readStringFile,
  summarizeStructure,
  surfaceUsesLayout,
  toExpandedString,
  toStringFile,
  type CarryOverIssue,
  type InstantiatedEntry,
  type StringFile,
  type StringFileResult,
  type StructureResolver,
} from './string-file.js';
export {
  cadenceSchema,
  carryOverSchema,
  deepFreeze,
  expandedLsStringSchema,
  lsStringSchema,
  migrateLegacyTempoOverrides,
  parseLsString,
  sideBoardSchema,
  stringStepSchema,
  type Cadence,
  type CarryOver,
  type ExpandedLsString,
  type LsString,
  type SideBoard,
  type StringStep,
} from './string.js';
export {
  LEDGER_FORMAT,
  LEDGER_MAX_BOARDS,
  LEDGER_MAX_COMMITMENTS,
  LEDGER_MAX_ENTRIES_PER_BOARD,
  LEDGER_MAX_HELPERS,
  LEDGER_MAX_REMOVALS,
  LEDGER_MAX_TIME,
  LEDGER_TEXT_MAX,
  LEDGER_VERSION,
  ledgerBoardSchema,
  ledgerCommitmentSchema,
  ledgerEntrySchema,
  ledgerPersonSchema,
  ledgerRemovalSchema,
  ledgerSchema,
  parseLedger,
  type Ledger,
  type LedgerBoard,
  type LedgerCommitment,
  type LedgerEntry,
  type LedgerPerson,
  type LedgerRemoval,
} from './ledger.js';
export { schemaEntries, toJsonSchemas } from './json-schema.js';
export {
  ROOM_RULE_ACTIONS,
  ROOM_RULE_ID_PATTERN,
  ROOM_RULE_KINDS,
  ROOM_RULE_PHRASE_MAX,
  ROOM_RULE_REPLY_MODES,
  ROOM_RULE_TEXT_MAX,
  ROOM_RULE_WORD_MATCHES,
  ROOM_RULE_WORDS_MAX,
  roomRuleSchema,
  type RoomRule,
  type RoomRuleAction,
  type RoomRuleKind,
  type RoomRuleReplyMode,
  type RoomRuleWordsMatch,
} from './room-rules.js';
export { starterCardSchema, type StarterCard } from '@libcon/protocol';
export {
  CHARTER_AGENT_CEILINGS,
  CHARTER_AIM_MAX,
  CHARTER_BCP47_PATTERN,
  CHARTER_FIELDS,
  CHARTER_IDENTITIES,
  CHARTER_JOIN_RULES,
  CHARTER_LANGUAGES_MAX,
  CHARTER_NAME_MAX,
  CHARTER_NUDGES,
  CHARTER_SIZE_MAX,
  CHARTER_SIZE_MIN,
  CHARTER_VISIBILITIES,
  charterLanguageIssue,
  charterSchema,
  type Charter,
  type CharterAgentCeiling,
  type CharterFieldName,
  type CharterIdentity,
  type CharterJoinRule,
  type CharterNudges,
  type CharterVisibility,
} from './charter.js';
