/**
 * Check a string and a roster before any long run (`pnpm assembly` checks the string too, but
 * only skips models that do not answer, after the app is built).
 *
 *   node scripts/run-node-ts.mjs .claude/skills/assembly-feedback/scripts/check.ts \
 *     --string research/strings/<id>.assembly.json [--roster <file>] [--no-probe]
 *
 * Prints the plan step by step, refuses `agents-excluded` steps, then asks every roster model
 * for one word (in parallel) and says which can read screenshots. Exits 1 on any problem.
 */
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';

import { planForString } from '@libcon/agent-peer';
import { parseLsString } from '@libcon/structures';

const ROOT = process.env['LIBCON_ROOT'] ?? process.cwd();
const argv = process.argv.slice(2);
const option = (name: string): string | undefined => {
  const at = argv.indexOf(`--${name}`);
  return at >= 0 ? argv[at + 1] : undefined;
};
const say = (line: string): void => void process.stdout.write(`${line}\n`);
const omp = process.env['OMP_BIN'] ?? 'omp';
let problems = 0;
const problem = (line: string): void => {
  problems += 1;
  say(`PROBLEM  ${line}`);
};
const readJson = (file: string): unknown =>
  JSON.parse(readFileSync(path.resolve(ROOT, file), 'utf8')) as unknown;

const stringFile = option('string');
if (stringFile !== undefined) {
  try {
    const raw = readJson(stringFile);
    const string = parseLsString(
      typeof raw === 'object' && raw !== null && 'string' in raw ? raw.string : raw,
    );
    const plan = planForString(string);
    let steps = 0;
    let minutes = 0;
    say(`string ${string.id}: ${string.title}`);
    for (const entry of string.steps) {
      const structure = plan.structures.find((candidate) => candidate.id === entry.structureId);
      say(`  ${entry.structureId}: ${entry.invitation ?? '(shipped invitation)'}`);
      for (const step of structure?.steps ?? []) {
        steps += 1;
        minutes += step.durationMs / 60_000;
        say(`    ${step.id} (${step.visibility}) ${step.title}`);
        if (step.visibility === 'agents-excluded') {
          problem(`${entry.structureId}/${step.id} is agents-excluded: an assembly refuses it`);
        }
      }
    }
    say(
      `  ${string.steps.length} structures, ${steps} steps, ${Math.round(minutes)} min for people`,
    );
  } catch (error) {
    problem(`${stringFile}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/** One word from the model, with its error when it gives none. */
function probe(model: string): Promise<string | undefined> {
  return new Promise((resolve) => {
    const child = spawn(
      omp,
      // prettier-ignore
      ['-p', '--mode', 'json', '--model', model, '--no-lsp', '--no-session', '--tools', '', '--max-time', '60',
        '--system-prompt', 'Reply with the single word OK.', 'Ready?'],
      { cwd: os.tmpdir(), stdio: ['ignore', 'pipe', 'pipe'] },
    );
    let text = '';
    child.stdout.on('data', (chunk: Buffer) => (text += chunk.toString()));
    child.stderr.on('data', (chunk: Buffer) => (text += chunk.toString()));
    child.on('error', (error) => resolve(error.message));
    child.on('close', () => {
      // Any words will do; an error arrives as a message too, with `errorMessage` set.
      let error: string | undefined = 'no answer';
      for (const line of text.split('\n').filter((entry) => entry.includes('"message_end"'))) {
        try {
          const { message } = JSON.parse(line) as {
            message?: { role?: string; errorMessage?: string; content?: { type?: string }[] };
          };
          if (message?.role !== 'assistant') continue;
          if (message.errorMessage) error = message.errorMessage.slice(0, 160);
          else if (message.content?.some((item) => item.type === 'text')) error = undefined;
        } catch {
          // Not an event line.
        }
      }
      resolve(error);
    });
  });
}

const rosterFile = option('roster');
if (rosterFile !== undefined) {
  const roster = readJson(rosterFile) as { seats: { name: string; model: string }[] };
  const listed = spawnSync(omp, ['models', '--json'], { encoding: 'utf8', maxBuffer: 1 << 26 });
  const catalog = (
    JSON.parse(listed.stdout) as { models: { selector: string; input?: string[] }[] }
  ).models;
  const probing = !argv.includes('--no-probe');
  const errors = !probing
    ? roster.seats.map(() => undefined)
    : await Promise.all(roster.seats.map((seat) => probe(seat.model)));
  say(`roster ${rosterFile}`);
  for (const [index, seat] of roster.seats.entries()) {
    const model = catalog.find((candidate) => candidate.selector === seat.model);
    const sees = model?.input?.includes('image') === true ? 'reads images' : 'TEXT ONLY';
    say(
      `  ${seat.name} (${seat.model}): ${!probing ? 'not probed' : errors[index] === undefined ? 'answers' : 'FAILS'}, ${sees}`,
    );
    if (model === undefined) problem(`${seat.model} is not in \`omp models\``);
    else if (errors[index] !== undefined) problem(`${seat.model}: ${errors[index]}`);
  }
}

say(problems === 0 ? 'OK' : `${problems} problem(s)`);
process.exit(problems === 0 ? 0 : 1);
