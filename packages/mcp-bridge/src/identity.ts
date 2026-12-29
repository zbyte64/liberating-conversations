/**
 * The bridge's per-group identity key (ADR 0069): a device key kept with the bridge's own
 * state for the group, never in an account or a server. In a key group the agent signs the
 * state host's challenge with it like any other member; the seed lives in the 0600 state file
 * (or, without `--state`, only for this process).
 */
import { identityFromSeed, signIdentityChallenge, type Identity } from '@libcon/protocol';

/** The bridge's group identity: its did:key and challenge signer. */
export interface BridgeGroupIdentity {
  readonly identity: Identity;
  readonly did: string;
  readonly signChallenge: (challenge: {
    readonly nonce: string;
    readonly roomId: string;
    readonly peerId: string;
  }) => Promise<string>;
}

/** Build a signer from a 32-byte seed. */
export async function bridgeGroupIdentityFromSeed(seed: Uint8Array): Promise<BridgeGroupIdentity> {
  const identity = await identityFromSeed(seed);
  return {
    identity,
    did: identity.did,
    signChallenge: (challenge) => signIdentityChallenge(identity.seed, challenge),
  };
}
