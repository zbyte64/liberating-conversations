/**
 * `@libcon/protocol` — wire envelope, message schemas, versioning and crypto helpers.
 *
 * v0 (draft) is documented in `spec/protocol/`. The JSON Schemas under `spec/` are
 * generated from this package (`pnpm run generate:schemas`), and `pnpm test` fails when
 * the committed files are stale.
 */
export { PROTOCOL_VERSION, PROTOCOL_MAJOR, VERSION_PATTERN, checkVersion } from './version.js';
export type { VersionCheck } from './version.js';
export {
  b64urlDecode,
  b64urlEncode,
  fromUtf8,
  getCrypto,
  randomBytes,
  utf8,
  type WebCryptoLike,
} from './bytes.js';
export {
  deriveRoomKey,
  generateRoomKey,
  open,
  parseRoomKey,
  ROOM_KEY_BYTES,
  seal,
  type RoomAead,
} from './crypto.js';
export {
  BASE64URL_PATTERN,
  NONCE_LENGTH,
  sealedPayloadSchema,
  type SealedPayload,
} from './sealed.js';
export {
  ENVELOPE_TYPES,
  routingAad,
  routingMetadataSchema,
  type Envelope,
  type EnvelopeType,
  type RoutingMetadata,
} from './envelope.js';
export {
  chatFrameSchema,
  clientFrameSchema,
  errorFrameSchema,
  helloClientFrameSchema,
  peerIdSchema,
  presenceFrameSchema,
  roomIdSchema,
  serverFrameSchema,
  welcomeFrameSchema,
  type ChatFrame,
  type ClientFrame,
  type ClientHello,
  type ErrorFrame,
  type PresenceFrame,
  type RelayErrorCode,
  type ServerFrame,
  type WelcomeFrame,
} from './frames.js';
export {
  admitMessageSchema,
  chatMessageSchema,
  clockPingMessageSchema,
  clockPongMessageSchema,
  denyMessageSchema,
  displayNameSchema,
  knockMessageSchema,
  messageBodySchema,
  peerKindSchema,
  pingMessageSchema,
  pongMessageSchema,
  resyncMessageSchema,
  rosterMessageSchema,
  senderClockSchema,
  signalBodySchema,
  type AdmitBody,
  type ChatBody,
  type ClockPingBody,
  type ClockPongBody,
  type DenyBody,
  type DisplayName,
  type KnockBody,
  type MessageBody,
  type PeerKind,
  type PingBody,
  type PongBody,
  type Plaintext,
  type ResyncBody,
  type RosterBody,
  type SenderClock,
  type SignalBody,
} from './messages.js';
export {
  ciphertextBytes,
  envelopeSchema,
  envelopeTypeSchema,
  parseEnvelope,
  parseEnvelopeJson,
  parseMessageBody,
  sealMessage,
  unsealMessage,
  type SealedEnvelope,
  type SealedMessage,
  type UnsealedMessage,
} from './messages-codec.js';
export { schemaEntries, toJsonSchema, toJsonSchemas } from './json-schema.js';
export { appMessageSchema, FLOW_TOPIC, type AppBody } from './app.js';
export {
  capabilityNameSchema,
  flowCommandMessageSchema,
  flowEventMessageSchema,
  flowKnockMessageSchema,
  flowMessageSchemas,
  flowRefusalMessageSchema,
  flowSnapshotMessageSchema,
  flowSnapshotRequestMessageSchema,
  sequencedEventSchema,
  structureIdSchema,
  type FlowCommandBody,
  type FlowEventBody,
  type FlowKnockBody,
  type FlowRefusalBody,
  type FlowSnapshotBody,
  type FlowSnapshotRequestBody,
  type SequencedEventWire,
} from './flow.js';
