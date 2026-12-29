/**
 * Room rules (ADR 0063), re-exported from the protocol package so the CLI/engine and the
 * structure schemas share one closed shape and one generated JSON Schema.
 */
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
} from '@libcon/protocol';
