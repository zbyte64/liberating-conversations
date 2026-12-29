/**
 * Per-group identity keys in the browser (ADR 0069 §1): a passkey-derived key through the
 * WebAuthn PRF extension, or a device key in IndexedDB with a passphrase-wrapped export.
 *
 * No network call is made here: the WebAuthn challenge is random and generated on the device,
 * the assertion is only read locally for its PRF result, and nothing is ever posted to a
 * server or relay. The fallback key can be exported (PBKDF2-SHA-256 + AES-GCM) and imported
 * on another device.
 */
import {
  deriveIdentitySeed,
  didKeyFromPublicKey,
  exportIdentity,
  getCrypto,
  identityFingerprint,
  identityFromSeed,
  identityPrfInput,
  importIdentity,
  type ExportedIdentity,
  type Identity,
} from '@libcon/protocol';

/** How this browser holds a group's key. */
export type GroupIdentityKind = 'passkey' | 'device';

/** A resolved per-group identity and where it came from. */
export interface GroupIdentity {
  readonly kind: GroupIdentityKind;
  readonly groupId: string;
  readonly identity: Identity;
  readonly fingerprint: string;
}

/** The small WebAuthn surface used to derive a PRF secret. Behind an adapter for tests. */
export interface PasskeyPrfAdapter {
  /** True when this browser offers passkeys (navigator.credentials.create/get). */
  isSupported(): boolean;
  /**
   * Derive 32 bytes from a discoverable passkey for this origin and group. The challenge is
   * random and local; the PRF input is `"libcon/identity/v1/" + groupId`. Returns null when
   * the authenticator has no PRF result.
   */
  derive(groupId: string): Promise<Uint8Array | null>;
}

interface CredentialPrfResults {
  readonly prf?: { readonly results?: { readonly first?: ArrayBuffer } };
}

interface CredentialLike {
  readonly rawId?: ArrayBuffer;
  getClientExtensionResults?: () => CredentialPrfResults;
}

interface CredentialsContainerLike {
  get(options: { readonly publicKey: Record<string, unknown> }): Promise<CredentialLike | null>;
  create(options: { readonly publicKey: Record<string, unknown> }): Promise<CredentialLike | null>;
}

function prfOutputOf(credential: CredentialLike | null): Uint8Array | null {
  const first = credential?.getClientExtensionResults?.().prf?.results?.first;
  if (first === undefined) return null;
  const bytes = new Uint8Array(first);
  return bytes.length === 32 ? bytes : null;
}

/**
 * The real browser adapter: a discoverable credential for the deployment's origin, created
 * with `navigator.credentials.create` if the local get finds none, and evaluated with
 * `navigator.credentials.get` and the `prf` extension. The assertion is never sent anywhere.
 */
export function browserPasskeyAdapter(
  credentials: CredentialsContainerLike | undefined = typeof navigator !== 'undefined'
    ? (navigator.credentials as unknown as CredentialsContainerLike | undefined)
    : undefined,
): PasskeyPrfAdapter {
  const rpId = typeof location !== 'undefined' ? location.hostname : undefined;
  const challenge = (): ArrayBuffer => {
    const bytes = getCrypto().getRandomValues(new Uint8Array(32));
    return bytes.slice().buffer as ArrayBuffer;
  };
  const extensions = (groupId: string): Record<string, unknown> => ({
    prf: { eval: { first: identityPrfInput(groupId).slice().buffer } },
  });
  const creationOptions = (groupId: string): Record<string, unknown> => {
    const userId = getCrypto().getRandomValues(new Uint8Array(16));
    return {
      challenge: challenge(),
      rp: { name: 'Liberating Conversations', ...(rpId !== undefined ? { id: rpId } : {}) },
      user: {
        id: userId,
        name: `libcon:${groupId}`,
        displayName: 'Liberating Conversations member',
      },
      pubKeyCredParams: [
        { type: 'public-key', alg: -8 },
        { type: 'public-key', alg: -7 },
      ],
      authenticatorSelection: {
        authenticatorAttachment: 'platform',
        residentKey: 'required',
        requireResidentKey: true,
        userVerification: 'required',
      },
      attestation: 'none',
      timeout: 60_000,
      extensions: extensions(groupId),
    };
  };
  const assertionOptions = (groupId: string): Record<string, unknown> => ({
    challenge: challenge(),
    ...(rpId !== undefined ? { rpId } : {}),
    allowCredentials: [],
    userVerification: 'required',
    timeout: 60_000,
    extensions: extensions(groupId),
  });
  return {
    isSupported(): boolean {
      return (
        credentials !== undefined &&
        typeof credentials.get === 'function' &&
        typeof credentials.create === 'function'
      );
    },
    async derive(groupId: string): Promise<Uint8Array | null> {
      if (credentials === undefined) return null;
      // A discoverable credential for this origin: find it by PRF input. A cancelled prompt
      // is not "no credential" — only NotFoundError lets us create a new passkey.
      let credential: CredentialLike | null = null;
      let noCredential = false;
      try {
        credential = await credentials.get({ publicKey: assertionOptions(groupId) });
      } catch (error) {
        const name =
          typeof error === 'object' && error !== null && 'name' in error
            ? String((error as { readonly name?: unknown }).name)
            : '';
        if (name !== 'NotFoundError') return null;
        noCredential = true;
      }
      let output = prfOutputOf(credential);
      if (output === null && (noCredential || credential === null)) {
        const created = await credentials.create({ publicKey: creationOptions(groupId) });
        output = prfOutputOf(created);
        if (output === null) {
          const asserted = await credentials.get({ publicKey: assertionOptions(groupId) });
          output = prfOutputOf(asserted);
        }
      }
      return output;
    },
  };
}

/** A persistent per-group seed store (the device fallback). */
export interface GroupSeedStore {
  load(groupId: string): Promise<Uint8Array | null>;
  save(groupId: string, seed: Uint8Array): Promise<void>;
  remove(groupId: string): Promise<void>;
}

const IDENTITY_DB = 'libcon-identity';
const IDENTITY_STORE = 'groupSeeds';

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
  });
}

function openIdentityDb(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open(IDENTITY_DB, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(IDENTITY_STORE)) {
        request.result.createObjectStore(IDENTITY_STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB unavailable'));
  });
}

/** The device fallback store: one 32-byte seed per group in IndexedDB. */
export function indexedDbGroupSeedStore(factory: IDBFactory | undefined): GroupSeedStore {
  const available = factory !== undefined;
  return {
    async load(groupId: string): Promise<Uint8Array | null> {
      if (!available) return null;
      const db = await openIdentityDb(factory);
      try {
        const tx = db.transaction(IDENTITY_STORE, 'readonly');
        const value = await requestResult(tx.objectStore(IDENTITY_STORE).get(groupId));
        if (value instanceof ArrayBuffer) return new Uint8Array(value);
        if (value instanceof Uint8Array) return value;
        return null;
      } finally {
        db.close();
      }
    },
    async save(groupId: string, seed: Uint8Array): Promise<void> {
      if (!available) return;
      const db = await openIdentityDb(factory);
      try {
        const tx = db.transaction(IDENTITY_STORE, 'readwrite');
        await requestResult(
          tx.objectStore(IDENTITY_STORE).put(seed.slice().buffer as ArrayBuffer, groupId),
        );
      } finally {
        db.close();
      }
    },
    async remove(groupId: string): Promise<void> {
      if (!available) return;
      const db = await openIdentityDb(factory);
      try {
        const tx = db.transaction(IDENTITY_STORE, 'readwrite');
        await requestResult(tx.objectStore(IDENTITY_STORE).delete(groupId));
      } finally {
        db.close();
      }
    },
  };
}

/** An in-memory seed store, for tests and runtimes without IndexedDB. */
export function memoryGroupSeedStore(): GroupSeedStore & {
  snapshot(): ReadonlyMap<string, Uint8Array>;
} {
  const seeds = new Map<string, Uint8Array>();
  return {
    async load(groupId: string): Promise<Uint8Array | null> {
      const seed = seeds.get(groupId);
      return seed === undefined ? null : Uint8Array.from(seed);
    },
    async save(groupId: string, seed: Uint8Array): Promise<void> {
      seeds.set(groupId, Uint8Array.from(seed));
    },
    async remove(groupId: string): Promise<void> {
      seeds.delete(groupId);
    },
    snapshot: () => seeds,
  };
}

function randomSeed(): Uint8Array {
  const bytes = new Uint8Array(32);
  getCrypto().getRandomValues(bytes);
  return bytes;
}

function resolved(kind: GroupIdentityKind, groupId: string, identity: Identity): GroupIdentity {
  return {
    kind,
    groupId,
    identity,
    fingerprint: identityFingerprint(identity.did),
  };
}

/** Derive this group's key from a passkey through the PRF extension (no network). */
export async function passkeyGroupIdentity(
  groupId: string,
  adapter: PasskeyPrfAdapter,
): Promise<GroupIdentity | null> {
  if (!adapter.isSupported()) return null;
  let output: Uint8Array | null;
  try {
    output = await adapter.derive(groupId);
  } catch {
    return null;
  }
  if (output === null) return null;
  const seed = await deriveIdentitySeed(output);
  return resolved('passkey', groupId, await identityFromSeed(seed));
}

/** Generate a fresh device key for this group and keep its seed in IndexedDB. */
export async function createDeviceGroupIdentity(
  groupId: string,
  store: GroupSeedStore,
): Promise<GroupIdentity> {
  const seed = randomSeed();
  await store.save(groupId, seed);
  return resolved('device', groupId, await identityFromSeed(seed));
}

/** Load the device fallback key for this group, or null when there is none. */
export async function loadDeviceGroupIdentity(
  groupId: string,
  store: GroupSeedStore,
): Promise<GroupIdentity | null> {
  const seed = await store.load(groupId);
  if (seed === null) return null;
  return resolved('device', groupId, await identityFromSeed(seed));
}

/**
 * Resolve this group's identity without silently creating a fallback: an explicit preference
 * wins (a device key loads or is created only when chosen), otherwise an existing device key is
 * used, else a passkey with PRF. Returns null when neither is available — a cancelled passkey
 * prompt must not replace the person's passkey with a new device key.
 */
export async function resolveGroupIdentity(options: {
  readonly groupId: string;
  readonly adapter?: PasskeyPrfAdapter;
  readonly store: GroupSeedStore;
  readonly prefer?: GroupIdentityKind;
}): Promise<GroupIdentity | null> {
  if (options.prefer === 'device') {
    const stored = await loadDeviceGroupIdentity(options.groupId, options.store);
    return stored ?? createDeviceGroupIdentity(options.groupId, options.store);
  }
  if (options.prefer === 'passkey') {
    return options.adapter === undefined
      ? null
      : passkeyGroupIdentity(options.groupId, options.adapter);
  }
  const stored = await loadDeviceGroupIdentity(options.groupId, options.store);
  if (stored !== null) return stored;
  if (options.adapter !== undefined) {
    const passkey = await passkeyGroupIdentity(options.groupId, options.adapter);
    if (passkey !== null) return passkey;
  }
  return null;
}

const CHOICE_KEY_PREFIX = 'libcon.groupIdentityKind.';

/** The identity kind this device chose for a group, if any. */
export function loadGroupIdentityChoice(
  storage: Storage | undefined,
  groupId: string,
): GroupIdentityKind | null {
  try {
    const value = storage?.getItem(`${CHOICE_KEY_PREFIX}${groupId}`);
    return value === 'passkey' || value === 'device' ? value : null;
  } catch {
    return null;
  }
}

/** Remember which identity kind this device chose for a group (local preference only). */
export function saveGroupIdentityChoice(
  storage: Storage | undefined,
  groupId: string,
  kind: GroupIdentityKind,
): void {
  try {
    storage?.setItem(`${CHOICE_KEY_PREFIX}${groupId}`, kind);
  } catch {
    // Storage full or disabled: the identity still works for this visit.
  }
}

/** Export the device fallback key as a passphrase-wrapped file (PBKDF2-SHA-256 + AES-GCM). */
export async function exportGroupIdentity(
  identity: Identity,
  passphrase: string,
): Promise<ExportedIdentity> {
  return exportIdentity(identity.seed, passphrase);
}

/** Import a wrapped identity file, save its seed for this group and return the identity. */
export async function importGroupIdentity(options: {
  readonly groupId: string;
  readonly store: GroupSeedStore;
  readonly file: unknown;
  readonly passphrase: string;
}): Promise<GroupIdentity> {
  const seed = await importIdentity(options.file, options.passphrase);
  await options.store.save(options.groupId, seed);
  return resolved('device', options.groupId, await identityFromSeed(seed));
}

/** A plain sentence for the UI: which kind of identity the person holds. */
export function groupIdentityKindLabel(kind: GroupIdentityKind): string {
  return kind === 'passkey'
    ? 'Passkey identity (derived on this device from your passkey)'
    : 'Device key (kept in this browser; export it to use another device)';
}

/** The short fingerprint to show beside a member's name: only when two members share it. */
export function sharedNameFingerprint(
  roster: readonly { readonly peer: string; readonly name: string; readonly key?: string }[],
  peer: string,
): string | null {
  const member = roster.find((entry) => entry.peer === peer);
  if (member?.key === undefined) return null;
  const sharing = roster.filter((entry) => entry.name === member.name);
  if (sharing.length < 2) return null;
  return identityFingerprint(member.key);
}

/** The did:key for an identity, kept here so callers need one import. */
export function groupIdentityDid(identity: Identity): string {
  return identity.did;
}

/** Re-export for components and tests. */
export { didKeyFromPublicKey };
