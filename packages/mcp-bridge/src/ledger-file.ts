/**
 * The bridge's plain-JSON room ledger file (ADR 0046): the interchange file people import,
 * so it stays unencrypted and readable. Reads validate against `ledgerSchema`; writes are
 * atomic (`<path>.tmp`, fsync, rename) with mode 0600, like the sealed state file.
 */
import { mkdir, open, readFile, rename, unlink, type FileHandle } from 'node:fs/promises';
import path from 'node:path';

import type { Ledger } from '@libcon/engine';
import { ledgerSchema } from '@libcon/structures';

import { BridgeStateError } from './state.js';

/** Read a ledger file; null when the file does not exist. Throws on bad JSON or shape. */
export async function readLedgerFile(ledgerPath: string): Promise<Ledger | null> {
  let text: string;
  try {
    text = await readFile(ledgerPath, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw new BridgeStateError(
      `cannot read ledger file ${ledgerPath}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    throw new BridgeStateError(`ledger file ${ledgerPath} is not valid JSON`);
  }
  const checked = ledgerSchema.safeParse(parsed);
  if (!checked.success) {
    throw new BridgeStateError(
      `ledger file ${ledgerPath} does not validate: ${checked.error.issues[0]?.message ?? 'invalid'}`,
    );
  }
  return checked.data;
}

/** Write the room ledger atomically as pretty plain JSON, mode 0600. */
export async function writeLedgerFile(ledgerPath: string, ledger: Ledger): Promise<void> {
  await mkdir(path.dirname(path.resolve(ledgerPath)), { recursive: true });
  const tmpPath = `${ledgerPath}.tmp`;
  let handle: FileHandle | null = null;
  try {
    handle = await open(tmpPath, 'w', 0o600);
    await handle.writeFile(`${JSON.stringify(ledger, null, 2)}\n`, 'utf8');
    await handle.sync();
    await handle.close();
    handle = null;
    await rename(tmpPath, ledgerPath);
  } catch (error) {
    if (handle !== null) await handle.close().catch(() => undefined);
    await unlink(tmpPath).catch(() => undefined);
    throw error;
  }
}
