/**
 * Knock-only links at the transport (ADR 0070): the bounded lobby, the welcome body, and the
 * entry a knock-key `flow-knock` becomes. Hub and RelayDoor share it so the cap, the refusal
 * and the welcome are identical whether the original host or a promoted state host runs the
 * door.
 */
import {
  sealWelcome,
  type FlowKnockBody,
  type FlowRefusalBody,
  type FlowWelcomeBody,
} from '@libcon/protocol';

/** At most this many pending knock-only knocks; room-key and seat knocks do not count. */
export const MAX_PENDING_KNOCKS = 20;

/** The envelope key epoch every room frame uses (`sealMessage` derives epoch 1). */
export const ROOM_ENVELOPE_EPOCH = 1;

/** The zero clock stamp a transport-originated knock reply carries. */
export const KNOCK_STAMP = { offset: 0, age: 0 } as const;

/** The lobby entry a knock-key `flow-knock` becomes (a `Knock` in hub terms). */
export function knockOnlyEntry(
  from: string,
  body: FlowKnockBody,
  at: number,
  knockEpoch: number,
): {
  readonly peerId: string;
  readonly name: string;
  readonly kind: string;
  readonly at: number;
  readonly requested: readonly string[];
  readonly via: 'knock';
  readonly ephemeralKey: string;
  readonly knockEpoch: number;
  readonly agent?: true;
  readonly model?: string;
  readonly operator?: string;
  readonly key?: string;
  readonly sig?: string;
} {
  const name = body.name?.trim() ?? '';
  return {
    peerId: from,
    name: name === '' ? from : name,
    kind: body.kind ?? 'browser',
    at,
    requested: [...body.requested],
    via: 'knock',
    ephemeralKey: body.ephemeralKey as string,
    knockEpoch,
    ...(body.agent === true ? { agent: true as const } : {}),
    ...(body.model !== undefined ? { model: body.model } : {}),
    ...(body.operator !== undefined ? { operator: body.operator } : {}),
    ...(body.key !== undefined ? { key: body.key } : {}),
    ...(body.sig !== undefined ? { sig: body.sig } : {}),
  };
}

/** How many pending knocks arrived through the knock-only link. */
export function countPendingKnockOnly(knocks: Iterable<{ readonly via?: string }>): number {
  let count = 0;
  for (const knock of knocks) if (knock.via === 'knock') count += 1;
  return count;
}

/** The reply beyond the pending cap, sealed under the knock key (ADR 0070 §3). */
export function lobbyFullRefusal(): FlowRefusalBody {
  return {
    type: 'flow-refusal',
    seq: 0,
    clock: KNOCK_STAMP,
    command: 'flow-knock',
    reason: 'lobby-full',
    detail: "This group's door is busy. Try again later.",
  };
}

/**
 * The welcome body for an admitted knock-only knocker: the room key and epochs sealed to the
 * knocker's ephemeral public key, wrapped in a body the state host seals under the knock key.
 */
export async function welcomeBody(options: {
  readonly roomKey: string;
  readonly roomId: string;
  readonly knockEpoch: number;
  readonly knockedEpoch: number;
  readonly knockerEphemeralKey: string;
}): Promise<FlowWelcomeBody> {
  const welcome = await sealWelcome(
    options.roomKey,
    ROOM_ENVELOPE_EPOCH,
    options.knockEpoch,
    options.knockedEpoch,
    options.roomId,
    options.knockerEphemeralKey,
  );
  return { type: 'flow-welcome', seq: 0, clock: KNOCK_STAMP, welcome };
}
