#!/usr/bin/env node
/* global fetch */
/**
 * The caller's own seat in a running assembly (`run.mjs --as participant,co-facilitator`).
 * The harness side is `swarm/model-assembly/caller.ts` in the checkout.
 *
 *   node room.mjs brief                     who you are in the room, and a member's brief
 *   node room.mjs wait [--seconds 100]      wait for your next turn and print it; exit 3 when
 *                                           there is none yet (run it again), 4 when it is over
 *   node room.mjs read <resource> [k=v …]   step, contract, artifacts, board, tally, process…
 *   node room.mjs tools [name]              the tools, or one tool with its input schema
 *   node room.mjs call <tool> ['<json>']    act in the room; `-` reads the JSON from stdin
 *   node room.mjs shots [n]                 the newest screenshots, to look at
 *   node room.mjs done "<DONE: … | PASS: …>" [--move go|again] [--note "<text>"] [--json <file>]
 *
 * `--run <dir>` names the run; without it, the newest one that seated a caller.
 */
import {
  appendFileSync,
  existsSync,
  readFileSync,
  readdirSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';

import { loadConfig } from './config.mjs';

const args = process.argv.slice(2);
const take = (name) => {
  const at = args.indexOf(`--${name}`);
  return at < 0 ? undefined : args.splice(at, 2)[1];
};
const say = (line) => process.stdout.write(`${line}\n`);
const stop = (line, code = 2) => {
  process.stderr.write(`room: ${line}\n`);
  process.exit(code);
};
const readJson = (file) => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : undefined);

const configFile = take('config');
const runOption = take('run');
const command = args.shift();

function findRun() {
  const { repo, runsDir } = loadConfig({ configFile });
  if (runOption !== undefined) return path.resolve(repo, runOption);
  if (!existsSync(runsDir)) return undefined;
  const runs = readdirSync(runsDir)
    .map((name) => path.join(runsDir, name))
    .filter((dir) => existsSync(path.join(dir, 'caller/seat.json')))
    .map((dir) => ({ dir, at: statSync(path.join(dir, 'caller/seat.json')).mtimeMs }));
  return runs.sort((a, b) => b.at - a.at)[0]?.dir;
}

const run = findRun();
const desk = run === undefined ? undefined : path.join(run, 'caller');
if (desk === undefined || !existsSync(path.join(desk, 'seat.json'))) {
  stop('no run has a seat for you yet (models are checked and the app is built first)', 3);
}
const at = (name) => path.join(desk, name);
const seat = readJson(at('seat.json'));
const seen = () => writeFileSync(at('seen'), new Date().toISOString());
/** The turn this client last printed: what its calls and its answer belong to. */
const current = () => readJson(at('current.json'));
seen();

async function request(method, route, body) {
  try {
    const response = await fetch(`${seat.url}${route}`, {
      method,
      ...(body === undefined
        ? {}
        : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    });
    return await response.json();
  } catch (error) {
    return stop(`the room does not answer (${error.cause?.code ?? error.message}); is it over?`, 4);
  }
}

async function callTool(name, input) {
  const answer = await request('POST', `/tools/${encodeURIComponent(name)}`, input);
  const text = answer.ok
    ? typeof answer.result === 'string'
      ? answer.result
      : JSON.stringify(answer.result, null, 1)
    : answer.error;
  appendFileSync(
    at('calls.jsonl'),
    `${JSON.stringify({ turn: current()?.id ?? 0, name, args: input, isError: !answer.ok, result: String(text).slice(0, 400) })}\n`,
  );
  say(answer.ok ? text : `REFUSED: ${text}`);
  process.exitCode = answer.ok ? 0 : 1;
}

function parseInput(text) {
  try {
    const value = JSON.parse(text === '-' ? readFileSync(0, 'utf8') : (text ?? '{}'));
    if (typeof value === 'object' && value !== null && !Array.isArray(value)) return value;
  } catch {
    // Said below.
  }
  return stop('the tool input must be a JSON object');
}

switch (command) {
  case 'brief':
    say(`run: ${run}\nyou are ${seat.display}: ${seat.roles.join(' and ')}\n\n${seat.brief}`);
    break;
  case 'wait': {
    const until = Date.now() + Number(take('seconds') ?? 100) * 1000;
    for (;;) {
      seen();
      const turn = readJson(at('turn.json'));
      const answered = readJson(at('reply.json'))?.id;
      if (turn?.ended && !existsSync(at('feedback-pending'))) {
        say(`The run is over (${turn.outcome}): ${run}`);
        process.exit(4);
      }
      const late = turn?.deadline !== undefined && Date.parse(turn.deadline) < Date.now();
      if (turn?.id !== undefined && turn.id !== answered && !late) {
        writeFileSync(at('current.json'), JSON.stringify(turn));
        say(`[turn ${turn.id} · ${turn.phase} · ${turn.label} · answer by ${turn.deadline}]`);
        say(turn.prompt);
        break;
      }
      if (Date.now() >= until) {
        say('No turn for you yet: the other seats are still working. Run wait again.');
        process.exit(3);
      }
      await sleep(1000);
    }
    break;
  }
  case 'read': {
    const [name, ...filters] = args;
    if (name === undefined) stop('read which resource?');
    const pairs = filters.map((entry) => {
      const [key, ...rest] = entry.split('=');
      const value = rest.join('=');
      return [key, /^\d+$/.test(value) ? Number(value) : value];
    });
    await callTool('read_resource', { name, ...Object.fromEntries(pairs) });
    break;
  }
  case 'tools': {
    const { tools } = await request('GET', '/tools');
    const tool = tools.find((entry) => entry.name === args[0]);
    if (args[0] !== undefined && tool === undefined) stop(`no tool ${args[0]}`);
    say(
      tool === undefined
        ? tools.map((entry) => `${entry.name}: ${entry.description.slice(0, 140)}`).join('\n')
        : JSON.stringify(tool, null, 1),
    );
    break;
  }
  case 'call':
    if (args[0] === undefined) stop('call which tool?');
    await callTool(args[0], parseInput(args[1]));
    break;
  case 'shots': {
    const dir = path.join(run, 'app/shots');
    const files = existsSync(dir) ? readdirSync(dir).filter((file) => file.endsWith('.png')) : [];
    say(
      files.length === 0
        ? 'no screenshots yet (or they are turned off)'
        : files
            .sort()
            .slice(-Number(args[0] ?? 4))
            .map((file) => path.join(dir, file))
            .join('\n'),
    );
    break;
  }
  case 'done': {
    const move = take('move');
    const note = take('note');
    const jsonFile = take('json');
    const turn = current();
    const line = args[0];
    if (turn === undefined) stop('you have no open turn: run wait');
    if (line === undefined) stop('say what you did: done "DONE: …" or "PASS: …"');
    if (move !== undefined && !['go', 'again'].includes(move)) stop('--move is go or again');
    if ((move ?? note) !== undefined && turn.phase !== 'facilitate') {
      stop('--move and --note belong to a co-facilitator turn');
    }
    if (readJson(at('reply.json'))?.id === turn.id) {
      stop(`turn ${turn.id} is already answered: run wait for the next one`, 1);
    }
    if (readJson(at('turn.json'))?.id !== turn.id || Date.parse(turn.deadline) < Date.now()) {
      stop(`turn ${turn.id} has closed: the room went on without you. Run wait`, 1);
    }
    let json;
    if (jsonFile !== undefined) {
      try {
        json = JSON.parse(readFileSync(jsonFile, 'utf8'));
      } catch (error) {
        stop(`${jsonFile}: ${error.message}`);
      }
    }
    const reply = { id: turn.id, line, move, note, json };
    writeFileSync(at('reply.json.tmp'), JSON.stringify(reply, null, 2));
    renameSync(at('reply.json.tmp'), at('reply.json'));
    say(`turn ${turn.id} answered; run wait for the next one`);
    break;
  }
  default:
    stop('use brief, wait, read, tools, call, shots or done (see the top of room.mjs)');
}
