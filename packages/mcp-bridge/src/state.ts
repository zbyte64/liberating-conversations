/**
 * The bridge's durable state file: the room host's last committed snapshot and event log,
 * sealed under a key derived from the room key, plus the room key kept in its own 0600 file.
 *
 * Nothing readable about the session (artifacts, contributions, names) leaves the sealed
 * payload: the envelope carries only roomId, mode, savedAt, seq and the AES-GCM record. The
 * key file is created exclusively on the first run and never overwritten; a restart refuses
 * a missing key or one that does not open the file.
 */
import { mkdir, open, readFile, rename, unlink, type FileHandle } from 'node:fs/promises';
import path from 'node:path';

import {
  deriveRoomKey,
  open as openSealed,
  seal,
  utf8,
  type SealedPayload,
} from '@libcon/protocol';
import { snapshotOf, type SequencedEvent, type SessionState } from '@libcon/engine';

export const BRIDGE_STATE_FORMAT = 'libcon.bridge-state';
export const BRIDGE_STATE_VERSION = 1;
export type BridgeStateMode = 'host' | 'headless';

/** How many trailing events the sealed payload carries alongside the snapshot. */
const EVENT_LOG_CAP = 500;

/**
 * Key epoch for the sealed state. The protocol's epochs are 1-based (`deriveRoomKey` refuses
 * 0, and `SealedPayload` requires a positive integer), and the bridge-state AAD already
 * separates this ciphertext from any transport envelope.
 */
const STATE_KEY_EPOCH = 1;

/** The JSON object on disk. Only these fields are in plaintext. */
export interface BridgeStateFile {
  readonly format: typeof BRIDGE_STATE_FORMAT;
  readonly version: typeof BRIDGE_STATE_VERSION;
  readonly roomId: string;
  readonly mode: BridgeStateMode;
  readonly savedAt: number;
  readonly seq: number;
  readonly sealed: SealedPayload;
  /**
   * The bridge's per-group device identity seed (32 bytes, base64url; ADR 0069), kept in this
   * 0600 file with the room id. It is the agent's key in a key group, not the room key.
   */
  readonly identitySeed?: string;
}

/** A state file opened with the room key. */
export interface LoadedBridgeState {
  readonly roomId: string;
  readonly mode: BridgeStateMode;
  readonly savedAt: number;
  readonly seq: number;
  readonly state: SessionState;
  readonly log: readonly SequencedEvent[];
  readonly identitySeed?: string;
}

/** A refusal or unreadable state/key file, phrased for the operator. */
export class BridgeStateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BridgeStateError';
  }
}

/** The default key file for a state file: `<state>.key`. */
export function defaultKeyFilePath(statePath: string): string {
  return `${statePath}.key`;
}

/** The AAD binding a sealed record to its room. */
function aadFor(roomId: string): Uint8Array {
  return utf8(`libcon.bridge-state|${roomId}`);
}

function isSealedPayload(value: unknown): value is SealedPayload {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record['iv'] === 'string' &&
    typeof record['ct'] === 'string' &&
    typeof record['epoch'] === 'number' &&
    Number.isInteger(record['epoch']) &&
    record['epoch'] >= 1
  );
}

function parseStateFile(text: string, statePath: string): BridgeStateFile {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    throw new BridgeStateError(`state file ${statePath} is not valid JSON`);
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new BridgeStateError(`state file ${statePath} is not a bridge state object`);
  }
  const record = parsed as Record<string, unknown>;
  if (record['format'] !== BRIDGE_STATE_FORMAT) {
    throw new BridgeStateError(`state file ${statePath} is not a ${BRIDGE_STATE_FORMAT} file`);
  }
  if (record['version'] !== BRIDGE_STATE_VERSION) {
    throw new BridgeStateError(
      `state file ${statePath} has unsupported version ${String(record['version'])}`,
    );
  }
  const roomId = record['roomId'];
  const mode = record['mode'];
  const savedAt = record['savedAt'];
  const seq = record['seq'];
  if (typeof roomId !== 'string' || roomId === '') {
    throw new BridgeStateError(`state file ${statePath} is missing its room id`);
  }
  if (mode !== 'host' && mode !== 'headless') {
    throw new BridgeStateError(`state file ${statePath} has an unknown mode`);
  }
  if (typeof savedAt !== 'number' || !Number.isFinite(savedAt)) {
    throw new BridgeStateError(`state file ${statePath} is missing its savedAt time`);
  }
  if (typeof seq !== 'number' || !Number.isInteger(seq) || seq < 0) {
    throw new BridgeStateError(`state file ${statePath} is missing its seq`);
  }
  if (!isSealedPayload(record['sealed'])) {
    throw new BridgeStateError(`state file ${statePath} is missing its sealed payload`);
  }
  const identitySeed = record['identitySeed'];
  if (
    identitySeed !== undefined &&
    (typeof identitySeed !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(identitySeed))
  ) {
    throw new BridgeStateError(`state file ${statePath} has an invalid identity seed`);
  }
  return {
    format: BRIDGE_STATE_FORMAT,
    version: BRIDGE_STATE_VERSION,
    roomId,
    mode,
    savedAt,
    seq,
    sealed: record['sealed'],
    ...(typeof identitySeed === 'string' ? { identitySeed } : {}),
  };
}

/** Read the plaintext envelope of a state file; null when the file does not exist. */
export async function readStateFile(statePath: string): Promise<BridgeStateFile | null> {
  let text: string;
  try {
    text = await readFile(statePath, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw new BridgeStateError(
      `cannot read state file ${statePath}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  return parseStateFile(text, statePath);
}

/** Read and validate the room key from its 0600 file. */
export async function readKeyFile(keyPath: string): Promise<string> {
  let text: string;
  try {
    text = await readFile(keyPath, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new BridgeStateError(`key file ${keyPath} is missing; cannot open the saved room`);
    }
    throw new BridgeStateError(
      `cannot read key file ${keyPath}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const key = text.trim();
  if (!/^[A-Za-z0-9_-]{43}$/.test(key)) {
    throw new BridgeStateError(`key file ${keyPath} does not contain a 43-character room key`);
  }
  return key;
}

/**
 * Create the key file exclusively (mode 0600) with the 43-character room key and a newline.
 * An existing file is never overwritten: on a first run there is no saved state for it to
 * belong to, so it is refused rather than clobbered.
 */
export async function writeKeyFile(keyPath: string, roomKey: string): Promise<void> {
  if (!/^[A-Za-z0-9_-]{43}$/.test(roomKey)) {
    throw new BridgeStateError('the room key is not 43 base64url characters');
  }
  await mkdir(path.dirname(path.resolve(keyPath)), { recursive: true });
  let handle: FileHandle;
  try {
    handle = await open(keyPath, 'wx', 0o600);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
      throw new BridgeStateError(
        `key file ${keyPath} already exists; refusing to overwrite it (remove it or pass --key-file)`,
      );
    }
    throw new BridgeStateError(
      `cannot create key file ${keyPath}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  try {
    await handle.chmod(0o600);
    await handle.writeFile(`${roomKey}\n`, 'utf8');
    await handle.sync();
  } finally {
    await handle.close();
  }
}

/** Seal a snapshot + trailing log into the versioned plaintext envelope. */
export async function sealBridgeState(options: {
  readonly roomId: string;
  readonly roomKey: string;
  readonly mode: BridgeStateMode;
  readonly state: SessionState;
  readonly log: readonly SequencedEvent[];
  readonly at: number;
  readonly identitySeed?: string;
}): Promise<BridgeStateFile> {
  const snapshot = snapshotOf(options.state, options.at);
  const events = [...options.log].slice(-EVENT_LOG_CAP);
  const aead = await deriveRoomKey(options.roomKey, options.roomId, STATE_KEY_EPOCH);
  const sealed = await seal(aead, JSON.stringify({ snapshot, events }), aadFor(options.roomId));
  return {
    format: BRIDGE_STATE_FORMAT,
    version: BRIDGE_STATE_VERSION,
    roomId: options.roomId,
    mode: options.mode,
    savedAt: options.at,
    seq: snapshot.seq,
    sealed,
    ...(options.identitySeed !== undefined ? { identitySeed: options.identitySeed } : {}),
  };
}

/** Open a state file with the room key, refusing a wrong key or any tampered field. */
export async function openBridgeState(
  file: BridgeStateFile,
  roomKey: string,
): Promise<LoadedBridgeState> {
  let text: string;
  try {
    const aead = await deriveRoomKey(roomKey, file.roomId, file.sealed.epoch);
    text = await openSealed(aead, file.sealed, aadFor(file.roomId));
  } catch {
    throw new BridgeStateError(
      `the key does not open state file for room ${file.roomId}, or the file was tampered with`,
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    throw new BridgeStateError('the decrypted bridge state is not valid JSON');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new BridgeStateError('the decrypted bridge state is not an object');
  }
  const record = parsed as Record<string, unknown>;
  const snapshot = record['snapshot'];
  const events = record['events'];
  if (typeof snapshot !== 'object' || snapshot === null || Array.isArray(snapshot)) {
    throw new BridgeStateError('the bridge state has no snapshot');
  }
  const snap = snapshot as Record<string, unknown>;
  const state = snap['state'];
  if (typeof state !== 'object' || state === null || Array.isArray(state)) {
    throw new BridgeStateError('the bridge state snapshot has no state');
  }
  const session = state as Record<string, unknown>;
  if (session['sessionId'] !== file.roomId) {
    throw new BridgeStateError('the bridge state belongs to another room');
  }
  if (typeof snap['seq'] !== 'number' || snap['seq'] !== session['seq']) {
    throw new BridgeStateError('the bridge state snapshot seq does not match its state');
  }
  if (snap['seq'] !== file.seq) {
    throw new BridgeStateError('the bridge state seq does not match the sealed snapshot');
  }
  if (!Array.isArray(events)) {
    throw new BridgeStateError('the bridge state has no event log');
  }
  return {
    roomId: file.roomId,
    mode: file.mode,
    savedAt: file.savedAt,
    seq: file.seq,
    state: state as SessionState,
    log: events as SequencedEvent[],
    ...(file.identitySeed !== undefined ? { identitySeed: file.identitySeed } : {}),
  };
}

/**
 * Write the state file atomically: `<path>.tmp`, fsync, rename over the destination. The
 * parent directory is created if needed.
 */
export async function writeStateFile(statePath: string, file: BridgeStateFile): Promise<void> {
  await mkdir(path.dirname(path.resolve(statePath)), { recursive: true });
  const tmpPath = `${statePath}.tmp`;
  let handle: FileHandle | null = null;
  try {
    handle = await open(tmpPath, 'w', 0o600);
    await handle.writeFile(`${JSON.stringify(file)}\n`, 'utf8');
    await handle.sync();
    await handle.close();
    handle = null;
    await rename(tmpPath, statePath);
  } catch (error) {
    if (handle !== null) {
      await handle.close().catch(() => undefined);
    }
    await unlink(tmpPath).catch(() => undefined);
    throw error;
  }
}

/** Seal and atomically write the bridge's state file. */
export async function saveBridgeState(options: {
  readonly statePath: string;
  readonly roomId: string;
  readonly roomKey: string;
  readonly mode: BridgeStateMode;
  readonly state: SessionState;
  readonly log: readonly SequencedEvent[];
  readonly at: number;
  readonly identitySeed?: string;
}): Promise<BridgeStateFile> {
  const file = await sealBridgeState(options);
  await writeStateFile(options.statePath, file);
  return file;
}
