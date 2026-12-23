/**
 * The structure library shipped with this version of the app.
 *
 * Every definition is validated once at load, so a definition that does not match the schema
 * throws here rather than halfway through a session. Adding a structure is: one definition
 * file, one line in this list. The engine does not import this module — it receives the
 * definitions it runs — which is what keeps "a fifth structure needs only a definition file"
 * true (see `packages/engine/test/agnostic.test.ts`).
 */
import { adminDefinition } from './admin.js';
import { agendaLabelsDefinition } from './agenda-labels.js';
import { agendaDefinition } from './agenda.js';
import { agreementAndCertaintyDefinition } from './agreement-and-certainty.js';
import { brainwritingRoundDefinition } from './brainwriting-round.js';
import { consentRoundDefinition } from './consent-round.js';
import { criticalUncertaintiesDefinition } from './critical-uncertainties.js';
import { drawingTogetherDefinition } from './drawing-together.js';
import { ecocyclePlanningDefinition } from './ecocycle-planning.js';
import { foldingSpectrogramDefinition } from './folding-spectrogram.js';
import { generativeRelationshipsStarDefinition } from './generative-relationships-star.js';
import { fifteenPercentSolutionsDefinition } from './fifteen-percent-solutions.js';
import { fishbowlDefinition } from './fishbowl.js';
import { impactEffortMapDefinition } from './impact-effort-map.js';
import { impromptuNetworkingDefinition } from './impromptu-networking.js';
import { leanCoffeeDefinition } from './lean-coffee.js';
import { meetingEvaluationDefinition } from './meeting-evaluation.js';
import { metricsReviewDefinition } from './metrics-review.js';
import { nextStepDefinition } from './next-step.js';
import { nineWhysDefinition } from './nine-whys.js';
import { oneTwoFourAllDefinition } from './one-two-four-all.js';
import { socialNetworkWebbingDefinition } from './social-network-webbing.js';
import { statementBuilderDefinition } from './statement-builder.js';
import { twentyFiveTenDefinition } from './twenty-five-ten.js';
import { valueChainMapDefinition } from './value-chain-map.js';
import { peerAppreciationDefinition } from './peer-appreciation.js';
import { progressNotesDefinition } from './progress-notes.js';
import { readBackDefinition } from './read-back.js';
import { scoredOptionsDefinition } from './scored-options.js';
import { teamPulseDefinition } from './team-pulse.js';
import { minSpecsDefinition } from './min-specs.js';
import { checklistReviewDefinition } from './checklist-review.js';
import { checkInDefinition } from './check-in.js';
import { creativeDestructionDefinition } from './creative-destruction.js';
import { shiftAndShareDefinition } from './shift-and-share.js';
import { spiralJournalDefinition } from './spiral-journal.js';
import { troikaConsultingDefinition } from './troika-consulting.js';
import { updateBacklogDefinition } from './update-backlog.js';
import { wiseCrowdsDefinition } from './wise-crowds.js';
import { selectionProcessDefinition } from './selection-process.js';
import { proposalFormingDefinition } from './proposal-forming.js';
import { pictureFormingDefinition } from './picture-forming.js';
import { focusReviewDefinition } from './focus-review.js';
import { whatSoWhatNowWhatDefinition } from './what-so-what-now-what.js';
import type { StructureDefinition } from './schema.js';

/** Every structure this version ships, in the order a catalog lists them. */
export const STRUCTURES: readonly StructureDefinition[] = Object.freeze([
  oneTwoFourAllDefinition,
  impromptuNetworkingDefinition,
  whatSoWhatNowWhatDefinition,
  fifteenPercentSolutionsDefinition,
  ecocyclePlanningDefinition,
  agreementAndCertaintyDefinition,
  criticalUncertaintiesDefinition,
  foldingSpectrogramDefinition,
  generativeRelationshipsStarDefinition,
  drawingTogetherDefinition,
  socialNetworkWebbingDefinition,
  twentyFiveTenDefinition,
  nextStepDefinition,
  spiralJournalDefinition,
  troikaConsultingDefinition,
  wiseCrowdsDefinition,
  minSpecsDefinition,
  creativeDestructionDefinition,
  shiftAndShareDefinition,
  leanCoffeeDefinition,
  impactEffortMapDefinition,
  consentRoundDefinition,
  nineWhysDefinition,
  fishbowlDefinition,
  brainwritingRoundDefinition,
  statementBuilderDefinition,
  valueChainMapDefinition,
  peerAppreciationDefinition,
  scoredOptionsDefinition,
  teamPulseDefinition,
  checkInDefinition,
  adminDefinition,
  agendaDefinition,
  updateBacklogDefinition,
  meetingEvaluationDefinition,
  readBackDefinition,
  checklistReviewDefinition,
  metricsReviewDefinition,
  progressNotesDefinition,
  agendaLabelsDefinition,
  selectionProcessDefinition,
  proposalFormingDefinition,
  pictureFormingDefinition,
  focusReviewDefinition,
]);

/** Look a structure up by id. */
export function findStructure(id: string): StructureDefinition | undefined {
  return STRUCTURES.find((structure) => structure.id === id);
}
