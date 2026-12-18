/**
 * `@libcon/agent-peer` — the room's flow layer, usable from a browser tab and from a Node
 * agent alike.
 *
 * Nothing here touches the DOM, the network or a storage API directly: the transport is
 * injected (the app's sealed `app` channel, or the bridge's), the clock is injected, and the
 * views are plain objects. That is what lets the MCP bridge run the same session code as the
 * page — one implementation of the deputy rule, the command path and the views.
 */
export {
  activityOf,
  announcementOf,
  ACTIVITY_LIMIT,
  type ActivityEntry,
  type ActivityKind,
} from './activity.js';
export {
  AGENT_TEXT_LIMIT,
  AGENT_TOPIC,
  canInstruct,
  instructorsOf,
  isAgentPeer,
  parseAgentBody,
  type AgentBody,
  type AgentInstruction,
  type AgentRead,
  type AgentReply,
} from './agent-channel.js';
export {
  exposeDiagnostics,
  onTrace,
  trace,
  traceClear,
  traceTail,
  traceText,
  TRACE_LIMIT,
  type DiagnosticsApi,
  type TraceEntry,
} from './diagnostics.js';
export {
  capabilityFor,
  DEFAULT_STRUCTURE,
  findStructure,
  FLOW_TOPIC,
  FlowSession,
  isCapability,
  planForString,
  planForStructure,
  type ArtifactView,
  type BoardNoteView,
  type BoardView,
  type ChoiceCardView,
  type ChoiceOptionTally,
  type ChoiceView,
  type ConsentOutcome,
  type DotCount,
  type FlowRole,
  type OpenSeatsView,
  type PlacementCardView,
  type PlacementEntry,
  type PlacementSpread,
  type PlacementView,
  type SealedView,
  type SlotTally,
  type FlowSessionOptions,
  type FlowView,
  type GroupView,
  type HarvestEntry,
  type NoteCardView,
  type RosterView,
  type SkippedStepView,
  type SpotlightView,
  type SummaryArtifactView,
  type SummaryView,
  type TimerPolicyView,
} from './flow-session.js';
export {
  committedSeq,
  ResilientFlow,
  type DegradationView,
  type OwnerAwayView,
  type PresenceView,
  type ResilientFlowOptions,
} from './resilient-flow.js';
