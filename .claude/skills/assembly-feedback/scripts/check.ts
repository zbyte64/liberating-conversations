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
import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

import { planForString } from '@libcon/agent-peer';
import { parseLsString } from '@libcon/structures';

import type * as AgentsModule from '../../../../swarm/model-assembly/agents.mjs';

/** Loaded from the checkout at run time: the skill may be installed outside it. */
type Agents = typeof AgentsModule;

const ROOT = process.env['LIBCON_ROOT'] ?? process.cwd();
const argv = process.argv.slice(2);
const option = (name: string): string | undefined => {
  const at = argv.indexOf(`--${name}`);
  return at >= 0 ? argv[at + 1] : undefined;
};
const say = (line: string): void => void process.stdout.write(`${line}\n`);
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

const rosterFile = option('roster');
if (rosterFile !== undefined) {
  const roster = readJson(rosterFile) as { seats: { name: string; model: string }[] };
  const agents = (await import(
    pathToFileURL(path.join(ROOT, 'swarm/model-assembly/agents.mjs')).href
  )) as Agents;
  const kinds = new Set(roster.seats.map((seat) => agents.agentFor(seat.model)));
  for (const kind of kinds) {
    const command = agents.commandOf(kind);
    if (command === undefined) problem(`${kind} not found: ${agents.INSTALL[kind]}`);
    else say(`${kind}: ${command.bin} (${command.version})`);
  }
  const catalog = kinds.has('omp') ? agents.ompCatalog() : [];
  const probing = !argv.includes('--no-probe');
  // Seats can share a model: ask each once.
  const models = [...new Set(roster.seats.map((seat) => seat.model))];
  const answers = new Map(
    await Promise.all(
      (probing ? models : []).map(
        async (model) =>
          [model, await agents.probe(model, { cwd: os.tmpdir(), time: '60s' })] as const,
      ),
    ),
  );
  say(`roster ${rosterFile}`);
  for (const seat of roster.seats) {
    const answer = answers.get(seat.model);
    const listed = catalog.find((candidate) => candidate.selector === seat.model);
    const claude = agents.agentFor(seat.model) === 'claude';
    const sees = claude || listed?.input?.includes('image') === true ? 'reads images' : 'TEXT ONLY';
    const state = answer === undefined ? 'not probed' : answer.error ? 'FAILS' : 'answers';
    const model = answer?.answeredBy ?? seat.model;
    say(`  ${seat.name} (${model}): ${state}, ${sees}`);
    if (!claude && listed === undefined) problem(`${seat.model} is not in \`omp models\``);
    else if (answer?.error) problem(`${seat.model}: ${answer.error}`);
  }
}

say(problems === 0 ? 'OK' : `${problems} problem(s)`);
process.exit(problems === 0 ? 0 : 1);
