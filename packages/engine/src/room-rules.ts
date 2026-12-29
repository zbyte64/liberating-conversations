/**
 * Consented room rules (ADR 0063): the active rules in force, which of two rules of one kind is
 * stricter, and the pure content checks the state host runs during command validation.
 *
 * Rules are ordinary decision cards carrying `Artifact.roomRule`. Only a decision the engine
 * recorded from an agreed proposal, or a ledger-carried rule record from the same kind of room,
 * is active (ADR 0073 §6: a cross-kind imported rule is an offer, never active). Time rules
 * (`rate`, `slow-mode`) are checked host-locally in `host.ts`; this module supplies the limits.
 */
import type { RoomRule, RoomRuleKind } from '@libcon/protocol';

import { BOARD_STEP_ID, type Artifact, type SessionMember, type SessionState } from './model.js';

/** The metadata every active rule carries beside the rule's own closed fields. */
export interface RoomRuleMeta {
  readonly noteId?: string;
  /** The board the card sits on, when it is a side-board (ledger) entry. */
  readonly boardId?: string;
  /** The display name the decision is credited to. */
  readonly by?: string;
  /** The peer id credited, when this room knows it. */
  readonly owner?: string;
  /** The peers whose agreement recorded this decision, when recorded in this room. */
  readonly agreedBy?: readonly string[];
  /** The rule's review date (`YYYY-MM-DD`, ADR 0051), when it has one. */
  readonly review?: string;
  /** The peer who set the review date. */
  readonly reviewBy?: string;
  /** Host-clock timestamp of the recording (or of the carried ledger entry). */
  readonly at: number;
  /** Cross-kind ledger provenance (ADR 0073 §6), when imported across room kinds. */
  readonly provenance?: 'agreed by an agent assembly' | 'agreed by people';
}

type WithMeta<Rule> = Rule extends RoomRule ? Rule & RoomRuleMeta : never;

/** One active room rule with the decision card metadata the views and exports show. */
export type ActiveRoomRule = WithMeta<RoomRule>;

/** The order rules are reported and checked in (the ADR 0063 table). */
export const ROOM_RULE_ORDER: readonly RoomRuleKind[] = [
  'length',
  'links',
  'repeat',
  'words',
  'replies',
  'rate',
  'slow-mode',
  'flags',
  'removal',
];

/** The content kinds checked purely during command validation (ADR 0063 §3). */
export const CONTENT_RULE_KINDS: readonly RoomRuleKind[] = [
  'length',
  'links',
  'repeat',
  'words',
  'replies',
];

function cardKey(card: Artifact): string {
  return `${card.stepId}\u0000${card.artifactId}\u0000${card.owner}\u0000${card.noteId ?? ''}`;
}

function ruleCardIsRule(card: Artifact): boolean {
  if (card.deleted === true) return false;
  if (card.status === 'retired') return false;
  if (card.roomRule === undefined) return false;
  // The active record lives on the Decisions (keep) board; a step copy of the same decision
  // is a readable record only (ADR 0063 §2). Requiring the board copy means retiring the
  // board copy in the same run also retires the rule.
  if (card.stepId !== BOARD_STEP_ID) return false;
  // Only a decision the engine recorded from an agreed proposal, or a carried ledger entry, is
  // a group-consented rule; a bare card with the field is never active on its own.
  return card.decision !== undefined || card.ledger?.kind === 'board';
}

/** Whether a card is an active rule in this room: not cross-kind imported (ADR 0073 §6). */
export function roomRuleCardActive(card: Artifact): boolean {
  if (card.provenance !== undefined) return false;
  return ruleCardIsRule(card);
}

function nameOf(state: SessionState, peer: string | undefined): string | undefined {
  if (peer === undefined) return undefined;
  return state.roster.find((member) => member.peer === peer)?.name ?? peer;
}

function activeRuleOfCard(state: SessionState, card: Artifact): ActiveRoomRule | undefined {
  if (!roomRuleCardActive(card) || card.roomRule === undefined) return undefined;
  const rule = card.roomRule;
  const ownerName = card.ledger?.by.name ?? nameOf(state, card.owner);
  const ownerPeer = card.ledger?.by.peer ?? (card.ledger === undefined ? card.owner : undefined);
  const meta: RoomRuleMeta = {
    ...(card.noteId !== undefined ? { noteId: card.noteId } : {}),
    ...(card.stepId === '@board' ? { boardId: card.artifactId } : {}),
    ...(ownerName !== undefined ? { by: ownerName } : {}),
    ...(ownerPeer !== undefined ? { owner: ownerPeer } : {}),
    ...(card.agreedBy !== undefined ? { agreedBy: [...card.agreedBy] } : {}),
    ...(card.review !== undefined ? { review: card.review } : {}),
    ...(card.reviewBy !== undefined ? { reviewBy: card.reviewBy } : {}),
    at: card.ledger?.at ?? card.updatedAt,
    ...(card.provenance !== undefined ? { provenance: card.provenance } : {}),
  };
  return { ...rule, ...meta } as ActiveRoomRule;
}

function actionRank(rule: RoomRule): number {
  return rule.kind === 'length' ||
    rule.kind === 'links' ||
    rule.kind === 'repeat' ||
    rule.kind === 'words' ||
    rule.kind === 'replies'
    ? rule.action === 'refuse'
      ? 1
      : 0
    : 0;
}

/**
 * Whether `candidate` is stricter than `current` for the same rule kind. Returns > 0 when the
 * candidate is stricter, < 0 when the current rule is, and 0 when they tie (a newer card then
 * wins deterministically). Numbers compare in the direction that limits more: smaller length
 * and link caps, larger repeat windows, smaller rate limits, longer slow modes.
 */
function compareStrength(candidate: ActiveRoomRule, current: ActiveRoomRule): number {
  if (candidate.kind !== current.kind) return 0;
  const byAction = actionRank(candidate) - actionRank(current);
  switch (candidate.kind) {
    case 'length':
      return (
        (current.kind === 'length' ? current.max - candidate.max : 0) ||
        byAction ||
        candidate.at - current.at
      );
    case 'links':
      return (
        (current.kind === 'links' ? current.max - candidate.max : 0) ||
        byAction ||
        candidate.at - current.at
      );
    case 'repeat':
      return (
        candidate.within - (current.kind === 'repeat' ? current.within : 0) ||
        byAction ||
        candidate.at - current.at
      );
    case 'replies': {
      const rank = (mode: string): number => (mode === 'off' ? 2 : mode === 'reflect' ? 1 : 0);
      return (
        rank(candidate.mode) - (current.kind === 'replies' ? rank(current.mode) : 0) ||
        byAction ||
        candidate.at - current.at
      );
    }
    case 'words': {
      const wordScore = (rule: ActiveRoomRule): number[] =>
        rule.kind === 'words'
          ? [
              actionRank(rule),
              rule.match === 'phrase' ? 1 : 0,
              rule.list.length,
              rule.list.join('\u0000').length,
            ]
          : [0];
      const first = wordScore(candidate);
      const second = wordScore(current);
      for (let index = 0; index < first.length; index += 1) {
        const delta = (first[index] ?? 0) - (second[index] ?? 0);
        if (delta !== 0) return delta;
      }
      return candidate.at - current.at;
    }
    case 'rate':
      return (
        (current.kind === 'rate' ? current.perMinute - candidate.perMinute : 0) ||
        candidate.at - current.at
      );
    case 'slow-mode': {
      const minutes =
        candidate.minutes - (current.kind === 'slow-mode' ? current.minutes : candidate.minutes);
      const perMinute =
        (current.kind === 'slow-mode' ? current.perMinute : candidate.perMinute) -
        candidate.perMinute;
      return minutes || perMinute || candidate.at - current.at;
    }
    case 'flags':
      return (
        (current.kind === 'flags' ? current.min - candidate.min : 0) || candidate.at - current.at
      );
    case 'removal':
      return (
        (candidate.hearingHours ?? 24) -
          (current.kind === 'removal'
            ? (current.hearingHours ?? 24)
            : (candidate.hearingHours ?? 24)) || candidate.at - current.at
      );
  }
}

/**
 * The room's active rules in force: non-retired, rule-bearing board decision cards (recorded or
 * carried by the ledger) with no cross-kind provenance. One rule per kind normally
 * (stricter-rule-wins); every active `words` list and every `slow-mode` rule stays in the list
 * because those are set-valued or apply independently, and the effective check applies all of
 * them. The result is deterministic in {@link ROOM_RULE_ORDER}.
 */
export function roomRulesOf(state: SessionState): readonly ActiveRoomRule[] {
  const cards = new Map<string, Artifact>();
  for (const card of [...state.outputs, ...state.artifacts]) {
    if (!roomRuleCardActive(card)) continue;
    const key = cardKey(card);
    const existing = cards.get(key);
    if (existing === undefined || card.updatedAt >= existing.updatedAt) cards.set(key, card);
  }
  const chosen = new Map<RoomRuleKind, ActiveRoomRule>();
  const words: ActiveRoomRule[] = [];
  const slowModes: ActiveRoomRule[] = [];
  for (const card of cards.values()) {
    const rule = activeRuleOfCard(state, card);
    if (rule === undefined) continue;
    if (rule.kind === 'words') {
      words.push(rule);
      continue;
    }
    if (rule.kind === 'slow-mode') {
      slowModes.push(rule);
      continue;
    }
    const current = chosen.get(rule.kind);
    if (current === undefined || compareStrength(rule, current) > 0) chosen.set(rule.kind, rule);
  }
  return ROOM_RULE_ORDER.flatMap((kind) => {
    if (kind === 'words') return words;
    if (kind === 'slow-mode') return slowModes;
    const rule = chosen.get(kind);
    return rule === undefined ? [] : [rule];
  });
}

/** Active rules a model-facing surface may show: the same rules, without cross-kind offers. */
export function roomRulesInForce(state: SessionState): readonly ActiveRoomRule[] {
  return roomRulesOf(state);
}

/** Whether the room agreed to turn replies off for the rest of the step (ADR 0064 §3). */
export function repliesOffActive(state: SessionState, stepId?: string): boolean {
  if (state.repliesOff === undefined) return false;
  return stepId === undefined || state.repliesOff.stepId === stepId;
}

/** The active replies rule's mode, or undefined when no replies rule is in force. */
export function activeRepliesMode(state: SessionState): 'on' | 'reflect' | 'off' | undefined {
  if (repliesOffActive(state)) return 'off';
  const rule = roomRulesOf(state).find((candidate) => candidate.kind === 'replies');
  return rule?.kind === 'replies' ? rule.mode : undefined;
}

/** Normalise card text for repeat comparison: trimmed and case-folded. */
export function normalizeRuleText(text: string): string {
  return text.trim().toLowerCase();
}

function normalizeWords(text: string): string {
  return text.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ');
}

const WORD_CHAR = /[\p{L}\p{N}_]/u;

function hasPhraseMatch(text: string, phrase: string, match: 'word' | 'phrase'): boolean {
  if (phrase === '') return false;
  if (match === 'phrase') return text.includes(phrase);
  let from = 0;
  for (;;) {
    const at = text.indexOf(phrase, from);
    if (at === -1) return false;
    const before = at === 0 ? '' : (text[at - 1] ?? '');
    const after = text.slice(at + phrase.length, at + phrase.length + 1);
    const boundaryBefore = before === '' || !WORD_CHAR.test(before);
    const boundaryAfter = after === '' || !WORD_CHAR.test(after);
    if (boundaryBefore && boundaryAfter) return true;
    from = at + 1;
  }
}

/**
 * Count the `scheme://` or `www.` runs in a note (ADR 0063 §1). The lookbehind anchors a
 * scheme to the start of a token, so a long run of letters is scanned once instead of
 * backtracking at every position.
 */
export function countLinks(text: string): number {
  const matches = text.match(/(?<![a-z0-9+.-])[a-z][a-z0-9+.-]*:\/\/\S+|www\.\S+/gi);
  return matches === null ? 0 : matches.length;
}

function recentAuthorCards(
  state: SessionState,
  author: string,
  within: number,
  exclude: ContentRuleContext['exclude'],
): Artifact[] {
  const byIdentity = new Map<string, { card: Artifact; order: number }>();
  let order = 0;
  for (const card of [...state.outputs, ...state.artifacts]) {
    if (card.owner !== author || card.deleted === true) continue;
    if (
      exclude !== undefined &&
      card.stepId === exclude.stepId &&
      card.artifactId === exclude.artifactId &&
      card.owner === exclude.owner &&
      (exclude.noteId === undefined || card.noteId === exclude.noteId)
    ) {
      continue;
    }
    const key = cardKey(card);
    const prior = byIdentity.get(key);
    if (prior === undefined) {
      byIdentity.set(key, { card, order });
      order += 1;
    } else if (card.updatedAt > prior.card.updatedAt) {
      byIdentity.set(key, { card, order: prior.order });
    }
  }
  return [...byIdentity.values()]
    .sort(
      (first, second) => second.card.updatedAt - first.card.updatedAt || second.order - first.order,
    )
    .slice(0, within)
    .map((entry) => entry.card);
}

/** What one content check needs to know about the card being written. */
export interface ContentRuleContext {
  readonly text: string;
  /** The card's author (the `owner` a `forOwner` write belongs to, else the sender). */
  readonly author: string;
  /** Whether the write is a reply (`replyTo`), for the `replies` rule. */
  readonly reply?: boolean;
  /** The card being edited, excluded from the `repeat` window. */
  readonly exclude?: {
    readonly stepId: string;
    readonly artifactId: string;
    readonly owner: string;
    readonly noteId?: string;
  };
}

/** The verdict of the content rules on one write. */
export type ContentRuleVerdict =
  | { readonly verdict: 'ok' }
  | { readonly verdict: 'refuse'; readonly rule: ActiveRoomRule }
  | { readonly verdict: 'withhold'; readonly rule: ActiveRoomRule };

/**
 * Check the room's active content rules against one write. A refusal wins over a withholding
 * when both match; otherwise the first matching withholding rule (in rule order) is returned.
 */
export function contentRuleVerdict(
  state: SessionState,
  context: ContentRuleContext,
): ContentRuleVerdict {
  const rules = roomRulesOf(state);
  let withholding: ActiveRoomRule | undefined;
  for (const rule of rules) {
    if (!CONTENT_RULE_KINDS.includes(rule.kind)) continue;
    let matches = false;
    if (rule.kind === 'length') {
      matches = context.text.length > rule.max;
    } else if (rule.kind === 'links') {
      matches = countLinks(context.text) > rule.max;
    } else if (rule.kind === 'repeat') {
      const normalized = normalizeRuleText(context.text);
      matches = recentAuthorCards(state, context.author, rule.within, context.exclude).some(
        (card) => normalizeRuleText(card.text) === normalized,
      );
    } else if (rule.kind === 'words') {
      const text = normalizeWords(context.text);
      matches = rule.list.some((phrase) =>
        hasPhraseMatch(text, normalizeWords(phrase), rule.match),
      );
    } else if (rule.kind === 'replies') {
      matches = context.reply === true && rule.mode === 'off';
    }
    if (!matches) continue;
    if (
      rule.kind !== 'length' &&
      rule.kind !== 'links' &&
      rule.kind !== 'repeat' &&
      rule.kind !== 'words' &&
      rule.kind !== 'replies'
    ) {
      continue;
    }
    if (rule.action === 'refuse') return { verdict: 'refuse', rule };
    if (withholding === undefined) withholding = rule;
  }
  return withholding === undefined ? { verdict: 'ok' } : { verdict: 'withhold', rule: withholding };
}

/** Whether `candidate` is the stricter applicable slow-mode rule than `current`. */
function stricterSlowMode(
  candidate: Extract<ActiveRoomRule, { kind: 'slow-mode' }>,
  current: Extract<ActiveRoomRule, { kind: 'slow-mode' }>,
): boolean {
  if (candidate.perMinute !== current.perMinute) return candidate.perMinute < current.perMinute;
  if (candidate.minutes !== current.minutes) return candidate.minutes > current.minutes;
  return candidate.at > current.at;
}

/** The active time-rule limit for one member at `now`, or undefined when no time rule applies. */
export function timeRuleLimitOf(
  state: SessionState,
  peer: string,
  now: number,
): { readonly rule: ActiveRoomRule; readonly perMinute: number } | undefined {
  const member: SessionMember | undefined = state.roster.find(
    (candidate) => candidate.peer === peer,
  );
  const rules = roomRulesOf(state);
  const rate = rules.find((rule) => rule.kind === 'rate');
  const rateRule = rate?.kind === 'rate' ? { rule: rate, perMinute: rate.perMinute } : undefined;
  const admittedAt = member?.admittedAt ?? member?.joinedAt;
  let slowRule: { readonly rule: ActiveRoomRule; readonly perMinute: number } | undefined;
  if (member !== undefined && admittedAt !== undefined) {
    for (const rule of rules) {
      if (rule.kind !== 'slow-mode') continue;
      if (now - admittedAt >= rule.minutes * 60_000) continue;
      if (
        slowRule === undefined ||
        stricterSlowMode(rule, slowRule.rule as Extract<ActiveRoomRule, { kind: 'slow-mode' }>)
      ) {
        slowRule = { rule, perMinute: rule.perMinute };
      }
    }
  }
  if (rateRule === undefined) return slowRule;
  if (slowRule === undefined) return rateRule;
  return slowRule.perMinute <= rateRule.perMinute ? slowRule : rateRule;
}

/** The removal rule's hearing hours, or undefined when removal by consent is not in force. */
export function removalRuleOf(state: SessionState): ActiveRoomRule | undefined {
  const rule = roomRulesOf(state).find((candidate) => candidate.kind === 'removal');
  return rule?.kind === 'removal' ? rule : undefined;
}

/** One-line human-readable rendering of a rule's check, for exports and the bridge. */
export function roomRuleSummary(rule: RoomRule): string {
  switch (rule.kind) {
    case 'length':
      return `at most ${rule.max} characters (${rule.action})`;
    case 'links':
      return `at most ${rule.max} link${rule.max === 1 ? '' : 's'} (${rule.action})`;
    case 'repeat':
      return `no repeat of the same text within your last ${rule.within} card${rule.within === 1 ? '' : 's'} (${rule.action})`;
    case 'words':
      return `avoid listed ${rule.match === 'word' ? 'words' : 'phrases'} (${rule.action}): ${rule.list.join(', ')}`;
    case 'replies':
      return rule.mode === 'off'
        ? `replies off (${rule.action})`
        : rule.mode === 'reflect'
          ? 'replies only as “What I heard”'
          : 'replies on';
    case 'rate':
      return `at most ${rule.perMinute} content writes per minute`;
    case 'slow-mode':
      return `new members: at most ${rule.perMinute} content writes per minute for their first ${rule.minutes} minutes`;
    case 'flags':
      return `${rule.min} matching need flags withhold a card`;
    case 'removal':
      return `removal by consent, hearing ${rule.hearingHours ?? 24} hour${(rule.hearingHours ?? 24) === 1 ? '' : 's'}`;
  }
}

/** The rules in force as Markdown list lines, with who agreed each and its review date. */
export function roomRuleLines(state: SessionState): string[] {
  return roomRulesOf(state).map((rule) => {
    const parts: string[] = [roomRuleSummary(rule)];
    const agreed = (rule.agreedBy ?? [])
      .map((peer) => state.roster.find((member) => member.peer === peer)?.name ?? peer)
      .filter((name) => name !== '');
    if (agreed.length > 0) parts.push(`agreed by ${agreed.join(', ')}`);
    else if (rule.by !== undefined) parts.push(`agreed by ${rule.by}`);
    if (rule.review !== undefined) parts.push(`review ${rule.review}`);
    if (rule.provenance !== undefined) parts.push(rule.provenance);
    return `- **${rule.id}** (${rule.kind}): “${rule.text}” — ${parts.join('; ')}.`;
  });
}
