/**
 * The facilitator ↔ agent channel: a facilitator tells an admitted agent what to do from the
 * room page, and the agent answers there, so nobody switches to the agent's own window.
 *
 * It rides the sealed `app` channel on its own topic, addressed peer to peer (never fanned out
 * to the room): instructions go from a facilitator to one agent, replies and read receipts go
 * from the agent to the room's facilitators. Nothing here is a session command or an event: the
 * engine never sees it, the activity log does not record it, and a refresh forgets the thread.
 *
 * Who may instruct is decided from the receiver's replica: a member who is not an agent and
 * holds `facilitate`. The receiver checks; a sender's claim is not trusted.
 */
import type { SessionState } from '@libcon/engine';

/** The `app` topic the channel uses (the transport's topic pattern: lowercase, short). */
export const AGENT_TOPIC = 'agent';

/** The longest instruction or reply the channel carries, in UTF-16 code units. */
export const AGENT_TEXT_LIMIT = 4_000;

/** Ids are minted by the sender (`crypto.randomUUID()` fits); bounded so a peer cannot bloat. */
const ID_LIMIT = 64;
/** At most this many ids in one read receipt. */
const READ_LIMIT = 100;

/** Facilitator → agent: one instruction. */
export interface AgentInstruction {
  readonly type: 'agent-instruction';
  readonly id: string;
  readonly text: string;
  /** The facilitator's display name, for the agent's context (the roster has it too). */
  readonly name: string;
  /** Sender's clock, milliseconds since the epoch. */
  readonly at: number;
  /**
   * Before the session starts: the LS string the facilitator is building (the builder draft,
   * an `LsString` document), so an agent asked to help design can work from it. Opaque here.
   */
  readonly draft?: Readonly<Record<string, unknown>>;
}

/** Agent → facilitators: one answer. */
export interface AgentReply {
  readonly type: 'agent-reply';
  readonly id: string;
  readonly text: string;
  readonly at: number;
  /** The instruction this answers, when it answers one. */
  readonly inReplyTo?: string;
}

/** Agent → facilitators: the agent (the model behind the bridge) has picked these up. */
export interface AgentRead {
  readonly type: 'agent-read';
  readonly ids: readonly string[];
}

export type AgentBody = AgentInstruction | AgentReply | AgentRead;

function isId(value: unknown): value is string {
  return typeof value === 'string' && value !== '' && value.length <= ID_LIMIT;
}

function isText(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '' && value.length <= AGENT_TEXT_LIMIT;
}

function isTime(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

/** Validate one payload from the wire; anything malformed is `null` and is dropped. */
export function parseAgentBody(payload: Readonly<Record<string, unknown>>): AgentBody | null {
  switch (payload['type']) {
    case 'agent-instruction': {
      const { id, text, name, at, draft } = payload;
      if (!isId(id) || !isText(text) || typeof name !== 'string' || !isTime(at)) return null;
      // The draft is opaque here (the agent validates it as an LS string); only its being an
      // object is checked.
      if (
        draft !== undefined &&
        (typeof draft !== 'object' || draft === null || Array.isArray(draft))
      ) {
        return null;
      }
      return {
        type: 'agent-instruction',
        id,
        text,
        name: name.slice(0, 64),
        at,
        ...(draft !== undefined ? { draft: draft as Readonly<Record<string, unknown>> } : {}),
      };
    }
    case 'agent-reply': {
      const { id, text, at, inReplyTo } = payload;
      if (!isId(id) || !isText(text) || !isTime(at)) return null;
      if (inReplyTo !== undefined && !isId(inReplyTo)) return null;
      return {
        type: 'agent-reply',
        id,
        text,
        at,
        ...(inReplyTo !== undefined ? { inReplyTo } : {}),
      };
    }
    case 'agent-read': {
      const { ids } = payload;
      if (!Array.isArray(ids) || ids.length === 0 || ids.length > READ_LIMIT) return null;
      if (!ids.every(isId)) return null;
      return { type: 'agent-read', ids: [...ids] };
    }
    default:
      return null;
  }
}

/** True when `peer` may instruct an agent: a person in the roster who holds `facilitate`. */
export function canInstruct(state: SessionState, peer: string): boolean {
  const member = state.roster.find((entry) => entry.peer === peer);
  // Safety boundary (ADR 0073 §2): the facilitator channel stays a people-to-agent boundary.
  return member !== undefined && !member.agent && member.capabilities.includes('facilitate');
}

/** True when `peer` is an admitted agent (the only sender whose replies a page shows). */
export function isAgentPeer(state: SessionState, peer: string): boolean {
  return state.roster.some((entry) => entry.peer === peer && entry.agent);
}

/** The peers an agent answers: every person in the roster who may instruct it, but itself. */
export function instructorsOf(state: SessionState, ownPeerId: string): readonly string[] {
  return state.roster
    .filter((entry) => entry.peer !== ownPeerId && canInstruct(state, entry.peer))
    .map((entry) => entry.peer);
}
