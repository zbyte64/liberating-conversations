/**
 * A working group's charter (ADR 0071): the active value of each founding decision, which
 * decisions are in force, and the enforcement helpers the state host applies.
 *
 * Charter fields are ordinary decision cards carrying `Artifact.charter`. Only a decision the
 * engine recorded from an agreed proposal, or a ledger-carried entry from the same kind of
 * room, is active (ADR 0073 §6: a cross-kind imported field is an offer, never active). A room
 * with no charter behaves exactly as before.
 */
import {
  CHARTER_FIELDS,
  charterSchema,
  type Charter,
  type CharterAgentCeiling,
  type CharterFieldName,
} from '@libcon/protocol';
export type { CharterFieldName } from '@libcon/protocol';

import type { Artifact, PendingKnock, SessionState } from './model.js';

/** What reading the charter needs from the session state. */
export type CharterState = Pick<SessionState, 'roster' | 'outputs' | 'artifacts'>;

/** The metadata every active charter field carries beside its closed field and value. */
export interface CharterFieldMeta {
  readonly noteId?: string;
  readonly boardId?: string;
  readonly by?: string;
  readonly owner?: string;
  readonly agreedBy?: readonly string[];
  readonly review?: string;
  readonly reviewBy?: string;
  readonly at: number;
  readonly provenance?: 'agreed by an agent assembly' | 'agreed by people';
}

type WithMeta<C> = C extends Charter ? C & CharterFieldMeta : never;

/** One active charter field with the decision-card metadata views and exports show. */
export type ActiveCharterField = WithMeta<Charter>;

/** The active value of each charter field; absent fields are unset. */
export interface CharterValues {
  readonly name?: string;
  readonly aim?: string;
  readonly visibility?: 'hidden' | 'listed';
  readonly joinRule?: 'invite' | 'knock';
  readonly size?: number;
  readonly identity?: 'names' | 'keys';
  readonly agents?: CharterAgentCeiling;
  readonly languages?: readonly string[];
  readonly nudges?: 'offer' | 'off' | 'person';
  readonly oneSeatPerModel?: true;
}

function cardKey(card: Artifact): string {
  return `${card.stepId}\u0000${card.artifactId}\u0000${card.owner}\u0000${card.noteId ?? ''}`;
}

function cardIsCharter(card: Artifact): boolean {
  if (card.deleted === true) return false;
  if (card.status === 'retired') return false;
  if (card.charter === undefined) return false;
  // Only a decision the engine recorded from an agreed proposal, or a carried ledger entry, is
  // a group-consented charter field; a bare card with the field is never active on its own.
  return card.decision !== undefined || card.ledger?.kind === 'board';
}

/** Whether a card is an active charter field in this room (not cross-kind imported). */
export function charterCardActive(card: Artifact): boolean {
  if (card.provenance !== undefined) return false;
  return cardIsCharter(card);
}

function nameOf(state: CharterState, peer: string | undefined): string | undefined {
  if (peer === undefined) return undefined;
  return state.roster.find((member) => member.peer === peer)?.name ?? peer;
}

function activeFieldOfCard(state: CharterState, card: Artifact): ActiveCharterField | undefined {
  if (!charterCardActive(card) || card.charter === undefined) return undefined;
  const ownerName = card.ledger?.by.name ?? nameOf(state, card.owner);
  const ownerPeer = card.ledger?.by.peer ?? (card.ledger === undefined ? card.owner : undefined);
  const meta: CharterFieldMeta = {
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
  return { ...card.charter, ...meta } as ActiveCharterField;
}

/**
 * The charter fields in force: non-retired charter decision cards (recorded or carried by the
 * ledger) with no cross-kind provenance, one current value per field in {@link CHARTER_FIELDS}
 * order. When two active cards name one field, the newer recording wins (a later decision also
 * auto-retires the earlier one).
 */
export function activeCharterFieldsOf(state: CharterState): readonly ActiveCharterField[] {
  const cards = new Map<string, Artifact>();
  for (const card of [...state.outputs, ...state.artifacts]) {
    if (!cardIsCharter(card) || card.provenance !== undefined) continue;
    const key = cardKey(card);
    const existing = cards.get(key);
    if (existing === undefined || card.updatedAt >= existing.updatedAt) cards.set(key, card);
  }
  const chosen = new Map<CharterFieldName, ActiveCharterField>();
  for (const card of cards.values()) {
    const field = activeFieldOfCard(state, card);
    if (field === undefined) continue;
    const current = chosen.get(field.field);
    if (current === undefined || field.at >= current.at) chosen.set(field.field, field);
  }
  return CHARTER_FIELDS.flatMap((name) => {
    const field = chosen.get(name);
    return field === undefined ? [] : [field];
  });
}

/** Alias used by the frame, the view and exports. */
export function charterFieldsOf(state: CharterState): readonly ActiveCharterField[] {
  return activeCharterFieldsOf(state);
}

/** The active value of each field, or null when the room has no charter. */
export function charterOf(state: CharterState): CharterValues | null {
  const fields = activeCharterFieldsOf(state);
  if (fields.length === 0) return null;
  const values: Record<string, unknown> = {};
  for (const field of fields) {
    values[field.field] = Array.isArray(field.value) ? [...field.value] : field.value;
  }
  return values as CharterValues;
}

/** Why a charter proposal is invalid for this room, or undefined when it may be proposed. */
export function charterIssue(
  state: Pick<SessionState, 'assembly'>,
  charter: unknown,
): string | undefined {
  const parsed = charterSchema.safeParse(charter);
  if (!parsed.success) {
    return parsed.error.issues[0]?.message ?? 'a charter field is not valid';
  }
  if (parsed.data.field === 'oneSeatPerModel' && state.assembly !== 'agents') {
    return 'oneSeatPerModel is a charter field only in an agent assembly';
  }
  return undefined;
}

/** The capabilities each agent ceiling allows (ADR 0071 §1). */
export const AGENT_CEILING_CAPABILITIES: Readonly<Record<CharterAgentCeiling, readonly string[]>> =
  {
    none: [],
    observe: ['observe'],
    steward: ['observe', 'contribute', 'relay'],
    facilitator: ['observe', 'contribute', 'relay', 'organize', 'facilitate', 'design'],
  };

/**
 * Whether an agent may hold `capability` under this charter. In any chartered room an agent is
 * never granted a `host:*` capability, overriding host delegation (ADR 0006, ADR 0071).
 */
export function agentCapabilityAllowed(charter: CharterValues | null, capability: string): boolean {
  if (charter === null) return true;
  if (capability.startsWith('host:')) return false;
  if (charter.agents === undefined) return true;
  return AGENT_CEILING_CAPABILITIES[charter.agents].includes(capability);
}

/** The denied capabilities for an agent under this room's charter. */
export function charterDeniedCapabilities(
  state: SessionState,
  capabilities: readonly string[],
): readonly string[] {
  const charter = charterOf(state);
  if (charter === null) return [];
  return capabilities.filter((capability) => !agentCapabilityAllowed(charter, capability));
}

/** The default capabilities an agent is admitted with, limited by the charter ceiling. */
export function charterAgentDefaults(
  state: SessionState,
  defaults: readonly string[],
): readonly string[] {
  const charter = charterOf(state);
  if (charter === null) return defaults;
  return defaults.filter((capability) => agentCapabilityAllowed(charter, capability));
}

/** The number of human members on the roster: people, not agents, not guests, including invites. */
export function humanMemberCount(state: Pick<SessionState, 'roster'>): number {
  return state.roster.filter(
    (member) => member.agent !== true && !(member.kind === 'guest' && member.guest !== undefined),
  ).length;
}

/** Whether admitting another human would pass the charter's agreed size. */
export function charterGroupFull(state: SessionState): boolean {
  const size = charterOf(state)?.size;
  return size !== undefined && humanMemberCount(state) >= size;
}

/** Whether an invite-only knock may proceed: only a seat already on the roster passes. */
export function charterInviteKnockRefusal(
  state: SessionState,
  knock: Pick<PendingKnock, 'via' | 'seat'>,
): { readonly reason: 'invite-only'; readonly detail: string } | undefined {
  if (charterOf(state)?.joinRule !== 'invite') return undefined;
  if (
    knock.via === 'seat' &&
    knock.seat !== undefined &&
    state.roster.some((member) => member.seat === knock.seat)
  ) {
    return undefined;
  }
  return {
    reason: 'invite-only',
    detail: 'this group admits members by invitation only',
  };
}

/** The refusal an agent admission gets from the charter, or undefined when it may proceed. */
export function charterAgentAdmissionRefusal(
  state: SessionState,
  agent: boolean,
): { readonly reason: 'agents-not-allowed'; readonly detail: string } | undefined {
  if (!agent) return undefined;
  if (charterOf(state)?.agents !== 'none') return undefined;
  return {
    reason: 'agents-not-allowed',
    detail: 'the group’s charter does not allow agents in this room',
  };
}

/** The field's value as a short human-readable string, for exports and the frame. */
export function charterValueText(field: CharterFieldName, value: unknown): string {
  if (field === 'languages' && Array.isArray(value)) return value.join(', ');
  if (field === 'oneSeatPerModel') return 'one seat per model';
  return String(value);
}

/** One-line rendering of an active charter field, for the bridge and exports. */
export function charterFieldSummary(field: ActiveCharterField): string {
  return `${field.field}: ${charterValueText(field.field, field.value)}`;
}

/** The charter in force as Markdown list lines, with who agreed each and its review date. */
export function charterLines(state: CharterState): string[] {
  return activeCharterFieldsOf(state).map((field) => {
    const parts: string[] = [];
    const agreed = (field.agreedBy ?? [])
      .map((peer) => state.roster.find((member) => member.peer === peer)?.name ?? peer)
      .filter((name) => name !== '');
    if (agreed.length > 0) parts.push(`agreed by ${agreed.join(', ')}`);
    else if (field.by !== undefined) parts.push(`agreed by ${field.by}`);
    if (field.review !== undefined) parts.push(`review ${field.review}`);
    if (field.provenance !== undefined) parts.push(field.provenance);
    const meta = parts.length > 0 ? ` — ${parts.join('; ')}` : '';
    return `- **${field.field}**: ${charterValueText(field.field, field.value)}${meta}.`;
  });
}
