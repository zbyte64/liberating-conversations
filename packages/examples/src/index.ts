/**
 * Every shipped structure's realistic example, in the catalog's order, plus the runner that
 * turns one into captured screens through the real engine.
 */
import { oneTwoFourAllExample } from './one-two-four-all.js';
import { impromptuNetworkingExample } from './impromptu-networking.js';
import { whatSoWhatNowWhatExample } from './what-so-what-now-what.js';
import { fifteenPercentSolutionsExample } from './fifteen-percent-solutions.js';
import { ecocyclePlanningExample } from './ecocycle-planning.js';
import { agreementAndCertaintyExample } from './agreement-and-certainty.js';
import { criticalUncertaintiesExample } from './critical-uncertainties.js';
import { foldingSpectrogramExample } from './folding-spectrogram.js';
import { generativeRelationshipsStarExample } from './generative-relationships-star.js';
import { drawingTogetherExample } from './drawing-together.js';
import { socialNetworkWebbingExample } from './social-network-webbing.js';
import { twentyFiveTenExample } from './25-10-crowdsourcing.js';
import { nextStepExample } from './next-step.js';
import { spiralJournalExample } from './spiral-journal.js';
import { troikaConsultingExample } from './troika-consulting.js';
import { wiseCrowdsExample } from './wise-crowds.js';
import { minSpecsExample } from './min-specs.js';
import { creativeDestructionExample } from './creative-destruction.js';
import { shiftAndShareExample } from './shift-and-share.js';
import { leanCoffeeExample } from './lean-coffee.js';
import { impactEffortMapExample } from './impact-effort-map.js';
import { consentRoundExample } from './consent-round.js';
import { nineWhysExample } from './nine-whys.js';
import { fishbowlExample } from './fishbowl.js';
import { brainwritingRoundExample } from './brainwriting-round.js';
import { statementBuilderExample } from './statement-builder.js';
import { valueChainMapExample } from './value-chain-map.js';
import { peerAppreciationExample } from './peer-appreciation.js';
import { scoredOptionsExample } from './scored-options.js';
import { teamPulseExample } from './team-pulse.js';
import { checkInExample } from './check-in.js';
import { adminExample } from './admin.js';
import { agendaExample } from './agenda.js';
import { updateBacklogExample } from './update-backlog.js';
import { meetingEvaluationExample } from './meeting-evaluation.js';
import { readBackExample } from './read-back.js';
import { checklistReviewExample } from './checklist-review.js';
import { metricsReviewExample } from './metrics-review.js';
import { progressNotesExample } from './progress-notes.js';
import { agendaLabelsExample } from './agenda-labels.js';
import { selectionProcessExample } from './selection-process.js';
import { proposalFormingExample } from './proposal-forming.js';
import { pictureFormingExample } from './picture-forming.js';
import { focusReviewExample } from './focus-review.js';
import type { StructureExample } from './types.js';

/** Every example in the same order as `STRUCTURES`. */
export const STRUCTURE_EXAMPLES: readonly StructureExample[] = Object.freeze([
  oneTwoFourAllExample,
  impromptuNetworkingExample,
  whatSoWhatNowWhatExample,
  fifteenPercentSolutionsExample,
  ecocyclePlanningExample,
  agreementAndCertaintyExample,
  criticalUncertaintiesExample,
  foldingSpectrogramExample,
  generativeRelationshipsStarExample,
  drawingTogetherExample,
  socialNetworkWebbingExample,
  twentyFiveTenExample,
  nextStepExample,
  spiralJournalExample,
  troikaConsultingExample,
  wiseCrowdsExample,
  minSpecsExample,
  creativeDestructionExample,
  shiftAndShareExample,
  leanCoffeeExample,
  impactEffortMapExample,
  consentRoundExample,
  nineWhysExample,
  fishbowlExample,
  brainwritingRoundExample,
  statementBuilderExample,
  valueChainMapExample,
  peerAppreciationExample,
  scoredOptionsExample,
  teamPulseExample,
  checkInExample,
  adminExample,
  agendaExample,
  updateBacklogExample,
  meetingEvaluationExample,
  readBackExample,
  checklistReviewExample,
  metricsReviewExample,
  progressNotesExample,
  agendaLabelsExample,
  selectionProcessExample,
  proposalFormingExample,
  pictureFormingExample,
  focusReviewExample,
]);

/** Find the example for a structure id. */
export function findStructureExample(id: string): StructureExample | undefined {
  return STRUCTURE_EXAMPLES.find((example) => example.structureId === id);
}

export {
  oneTwoFourAllExample,
  impromptuNetworkingExample,
  whatSoWhatNowWhatExample,
  fifteenPercentSolutionsExample,
  ecocyclePlanningExample,
  agreementAndCertaintyExample,
  criticalUncertaintiesExample,
  foldingSpectrogramExample,
  generativeRelationshipsStarExample,
  drawingTogetherExample,
  socialNetworkWebbingExample,
  twentyFiveTenExample,
  nextStepExample,
  spiralJournalExample,
  troikaConsultingExample,
  wiseCrowdsExample,
  minSpecsExample,
  creativeDestructionExample,
  shiftAndShareExample,
  leanCoffeeExample,
  impactEffortMapExample,
  consentRoundExample,
  nineWhysExample,
  fishbowlExample,
  brainwritingRoundExample,
  statementBuilderExample,
  valueChainMapExample,
  peerAppreciationExample,
  scoredOptionsExample,
  teamPulseExample,
  checkInExample,
  adminExample,
  agendaExample,
  updateBacklogExample,
  meetingEvaluationExample,
  readBackExample,
  checklistReviewExample,
  metricsReviewExample,
  progressNotesExample,
  agendaLabelsExample,
  selectionProcessExample,
  proposalFormingExample,
  pictureFormingExample,
  focusReviewExample,
};

export { fullRoomExample, runExample, stressExample, variantExample } from './runner.js';
export { EXAMPLE_VARIANTS, parseExampleVariant } from './types.js';
export { hostForExample, type ExampleHostOptions } from './host.js';
export {
  advanceViolation,
  invariantViolations,
  nextAdvanceCommand,
  transitionViolation,
} from './invariants.js';
export {
  BASE_CAST,
  EXTRA_CAST,
  FACILITATOR,
  PARTICIPANT_IDS,
  ALL_IDS,
  ownCard,
  lastOwnCard,
  cardOf,
  slotCard,
  anyCard,
  groupCard,
  routedCard,
  stationCard,
  note,
  noteEach,
  listNote,
  vote,
  choose,
  place,
  cell,
  position,
  scoreCard,
  answerQuestion,
  rate,
  mark,
  draw,
  linkCards,
  takeSeat,
  spotlight,
  join,
  boardNote,
  guard,
} from './build.js';
export type {
  InvariantCheck,
  InvariantOptions,
  InvariantViolation,
  ViewerProjection,
} from './invariants.js';
export type {
  ExampleCommand,
  ExampleCondition,
  ExamplePersona,
  ExamplePersonaRole,
  ExampleVariant,
  Frame,
  RunExampleOptions,
  StructureExample,
} from './types.js';
