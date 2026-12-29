/**
 * `@libcon/transport` — peer connections for a room: a star around the hub (today the
 * admitting host, later the state host) over WebRTC data channels, with automatic fallback
 * to the Durable Object relay, reconnect with exponential backoff, and app-layer envelope
 * encryption on every path.
 *
 * Runs unchanged in browsers (`RTCPeerConnection` and `WebSocket` are globals) and in Node
 * (`WebSocket` is a global since Node 22; `RTCPeerConnection` is injected — see
 * `webrtc.ts`). Without a WebRTC implementation a peer simply stays on the relay.
 */
export { Backoff, delay, type BackoffOptions } from './backoff.js';
export {
  ClockSync,
  estimateOffset,
  median,
  sampleFrom,
  sampleOf,
  type ClockEstimate,
  type ClockSample,
} from './clock.js';
export { DeDuplicator, OrderingBuffer, normalisedAt, type SequencedFrame } from './ordering.js';
export {
  EnvelopeBox,
  RelayError,
  RelayLeg,
  defaultSocketFactory,
  type LegHandlers,
  type SocketFactory,
  type SocketLike,
} from './envelope-box.js';
export { HubPeer, type HubPeerOptions, type PathKind } from './hub-peer.js';
export {
  CHANNEL,
  DEFAULT_STUN_URLS,
  adaptNative,
  iceConfigFromEnv,
  nativeWebRtcFactory,
  toIceServers,
  type ChannelName,
  type IceConfig,
  type IceServerConfig,
  type RtcCandidate,
  type RtcConnection,
  type RtcDescription,
  type RtcState,
  type WebRtcFactory,
} from './webrtc.js';
export { Hub, type HubEvents, type HubOptions, type Knock } from './hub.js';
export { Participant, type ParticipantEvents, type ParticipantOptions } from './participant.js';
export { RelayDoor, type DoorEvents, type DoorSend } from './door.js';
export { MAX_PENDING_KNOCKS, knockOnlyEntry, lobbyFullRefusal, welcomeBody } from './knock.js';
export { nodeSocketFactory, normaliseSocket } from './node-socket.js';
export { LoopbackConnection, loopbackWebRtcHub } from './webrtc.js';
export {
  SwarmHost,
  SwarmPeer,
  randomRoomId,
  readRelayMetrics,
  roomUrl,
  type PeerMetrics,
  type RelayMetrics,
  type SwarmOptions,
  type SwarmResult,
} from './swarm.js';
