/**
 * Progress lines, by the `logging` settings. The file always gets everything with times; the
 * terminal gets what the level allows:
 *   quiet   problems and results
 *   info    also the run's progress
 *   debug   also build output, every screen change and the caller's tool calls
 */
import { appendFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const RANK = { result: 0, warn: 0, info: 1, debug: 2 };
const ALLOWED = { quiet: 0, info: 1, debug: 2 };

export function createLog({ level, file }, runDir) {
  const target = file && runDir ? path.resolve(runDir, file) : undefined;
  if (target !== undefined) mkdirSync(path.dirname(target), { recursive: true });
  const write = (kind, line) => {
    if (target !== undefined) {
      appendFileSync(target, `${new Date().toISOString()} ${kind.padEnd(6)} ${line}\n`);
    }
    if (RANK[kind] <= ALLOWED[level]) {
      (kind === 'warn' ? process.stderr : process.stdout).write(`${line}\n`);
    }
  };
  return {
    file: target,
    result: (line) => write('result', line),
    warn: (line) => write('warn', line),
    info: (line) => write('info', line),
    debug: (line) => write('debug', line),
  };
}
