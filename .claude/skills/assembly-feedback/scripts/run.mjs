#!/usr/bin/env node
/**
 * One assembly with screenshots, user feedback and, if asked, the caller in the room:
 *   1. `pnpm assembly` with the given string, roster and options;
 *   2. while it runs, a desktop and a phone watcher in the same room take screenshots;
 *   3. when it ends, every seat (the caller too) gives user feedback on the application.
 *
 *   node run.mjs --string <file or name in stringsDir> [options]
 *   node run.mjs --check --string <…>       check the string and the roster; run nothing
 *   node run.mjs --feedback-only <run dir>  ask the seats of an existing run again
 *
 * Options; the first group overrides the settings (`config.mjs`) for this run:
 *   --repo <dir>             the Liberating Conversations checkout
 *   --roster <file>          who sits in the room
 *   --no-screenshots         no watchers, no pictures; the seats report from use alone
 *   --no-phone               desktop screenshots only
 *   --shots-per-seat <n>     screenshots shown to each seat
 *   --log-level <level>      quiet, info or debug
 *   --as <roles>             seat the caller: participant, co-facilitator, or both (comma);
 *                            `none` leaves the caller out. Act with room.mjs while it runs
 *   --config <file>          one more settings file
 *   --out <dir>              default <runsDir>/<timestamp>-<string file>
 *   --focus <text>           a question the team wants the feedback to cover
 * Every other option goes to `pnpm assembly` unchanged: --context, --only, --entries,
 * --turn-time, --turn-cost, --base, --port, --strict, --caller-model, …
 *
 * Exits 0 only when the string completed, every roster seat gave feedback and, unless they are
 * turned off, screenshots exist.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL, URL } from 'node:url';

import { ConfigError, findString, loadAgents, loadConfig, SKILL } from './config.mjs';
import { collectFeedback } from './feedback.mjs';
import { createLog } from './log.mjs';
import { watchRoom } from './watch.mjs';

const rest = process.argv.slice(2);
function take(name) {
  const at = rest.indexOf(`--${name}`);
  return at < 0 ? undefined : rest.splice(at, 2)[1];
}
function takeFlag(name) {
  const at = rest.indexOf(`--${name}`);
  if (at >= 0) rest.splice(at, 1);
  return at >= 0;
}
function fail(message) {
  process.stderr.write(`run: ${message}\n`);
  process.exit(2);
}

const overrides = {};
const set = (name, value) => {
  if (value !== undefined) overrides[name] = value;
};
set('repo', take('repo'));
set('roster', take('roster'));
set('logging.level', take('log-level'));
const perSeat = take('shots-per-seat');
if (perSeat !== undefined) overrides['screenshots.perSeat'] = Number(perSeat);
if (takeFlag('no-screenshots')) overrides['screenshots.enabled'] = false;
if (takeFlag('no-phone')) overrides['screenshots.viewports'] = ['desktop'];
const as = take('as');
if (as !== undefined) overrides['caller.roles'] = as === 'none' ? [] : as.split(',');
const configFile = take('config');
const focus = take('focus');
const feedbackOnly = take('feedback-only');
const stringName = take('string');
const outOption = take('out');
const checkOnly = takeFlag('check');

let config;
try {
  config = loadConfig({ configFile, overrides });
  // Before a long run, not after it: the feedback pass needs this.
  await loadAgents(config.repo);
} catch (error) {
  if (!(error instanceof ConfigError)) throw error;
  fail(error.message);
}
const { repo } = config;
const show = (file) => {
  const relative = path.relative(process.cwd(), file);
  return relative.startsWith('..') ? file : relative;
};

/** Hold back the end of the run from `room.mjs wait` while the caller still owes feedback. */
const pendingFile = (runDir) => path.join(runDir, 'caller/feedback-pending');

/** The seats' processes while they give feedback. */
const asking = new Set();
function stopAsking() {
  for (const child of asking) child.kill('SIGTERM');
  process.exit(130);
}

async function feedback(runDir, log) {
  const missing = await collectFeedback({
    repo,
    runDir,
    perSeat: config.screenshots.enabled ? config.screenshots.perSeat : 0,
    focus,
    callerMinutes: config.caller.turnMinutes,
    log,
    onSpawn: (child) => {
      asking.add(child);
      child.on('close', () => asking.delete(child));
    },
  });
  rmSync(pendingFile(runDir), { force: true });
  log.result(`report: ${show(path.join(runDir, 'app/feedback.md'))}`);
  return missing;
}

if (feedbackOnly !== undefined) {
  const runDir = [path.resolve(feedbackOnly), path.resolve(repo, feedbackOnly)].find((dir) =>
    existsSync(path.join(dir, 'run.json')),
  );
  if (runDir === undefined) fail(`${feedbackOnly} holds no run.json`);
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, stopAsking);
  process.exit((await feedback(runDir, createLog(config.logging, runDir))) === 0 ? 0 : 1);
}

if (stringName === undefined) fail(`pass --string <file, or a name in ${config.stringsDir}>`);
const string = findString(config, stringName);
if (string === undefined) fail(`no string ${stringName} (looked in ${config.stringsDir} too)`);

if (checkOnly) {
  const check = spawn(
    process.execPath,
    [
      'scripts/run-node-ts.mjs',
      path.join(SKILL, 'scripts/check.ts'),
      '--string',
      string,
      '--roster',
      config.roster,
      ...rest,
    ],
    { cwd: repo, stdio: 'inherit' },
  );
  process.exit(await new Promise((resolve) => check.on('close', (code) => resolve(code ?? 1))));
}

const callerRoles = config.caller.roles;
if (
  callerRoles.length > 0 &&
  !readFileSync(path.join(repo, 'swarm/model-assembly/run.ts'), 'utf8').includes("'caller'")
) {
  fail(`this checkout's pnpm assembly has no --caller option: update ${repo}, or pass --as none`);
}
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const runDir = outOption
  ? path.resolve(repo, outOption)
  : path.join(config.runsDir, `${stamp}-${path.basename(string, '.json')}`);
if (existsSync(path.join(runDir, 'run.json'))) fail(`${runDir} already holds a run`);
mkdirSync(path.join(runDir, 'caller'), { recursive: true });
if (callerRoles.length > 0) writeFileSync(pendingFile(runDir), '');
const log = createLog(config.logging, runDir);
log.result(`run directory ${show(runDir)}`);

const assembly = spawn(
  'pnpm',
  [
    'assembly',
    '--string',
    string,
    '--roster',
    config.roster,
    '--out',
    runDir,
    ...(callerRoles.length > 0
      ? [
          '--caller',
          callerRoles.join(','),
          '--caller-time',
          String(config.caller.turnMinutes),
          '--caller-checkpoint',
          config.caller.checkpoint,
        ]
      : []),
    ...rest,
  ],
  { cwd: repo, stdio: ['ignore', 'pipe', 'pipe'] },
);
/** The last lines that were not progress: shown when the run fails. */
const tail = [];
for (const stream of [assembly.stdout, assembly.stderr]) {
  createInterface({ input: stream }).on('line', (line) => {
    if (line.startsWith('assembly: ')) {
      log.info(line);
      return;
    }
    log.debug(line);
    if (line.trim() !== '' && tail.push(line) > 15) tail.shift();
  });
}
let exitCode;
const finished = new Promise((resolve) => {
  assembly.on('error', (error) => {
    log.warn(`pnpm assembly did not start: ${error.message}`);
    exitCode = 127;
    resolve();
  });
  assembly.on('close', (code) => {
    exitCode = code ?? 1;
    resolve();
  });
});
const stopped = () => exitCode !== undefined;
// The first signal ends the room in good order; one during the feedback ends that too.
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => (stopped() ? stopAsking() : assembly.kill(signal)));
}

// run.json appears once every seat is in the room, just before the string starts.
let invite;
while (invite === undefined && !stopped()) {
  await sleep(300);
  try {
    invite = JSON.parse(readFileSync(path.join(runDir, 'run.json'), 'utf8')).invite;
  } catch {
    // Not there yet, or half written.
  }
}
let pictures = 0;
if (invite !== undefined && config.screenshots.enabled) {
  // A browser that cannot start must not take the run down with it.
  try {
    const { start } = await import(pathToFileURL(path.join(repo, 'usability/harness.mjs')).href);
    const harness = await start({
      agent: 'watcher',
      dir: path.join(runDir, 'app'),
      base: new URL(invite).origin,
    });
    try {
      pictures = await watchRoom({
        harness,
        runDir,
        invite,
        viewports: config.screenshots.viewports,
        stopped,
        log,
      });
    } finally {
      await harness.close();
    }
  } catch (error) {
    log.warn(`no screenshots: ${String(error.message).split('\n')[0]}`);
  }
}
await finished;
if (exitCode !== 0) log.warn(`pnpm assembly exited ${exitCode}\n${tail.join('\n')}`);
if (invite === undefined) process.exit(1);
log.info(`${pictures} screenshots`);

// A run that stopped early still has users with something to say about why.
const missing = await feedback(runDir, log);
if (missing > 0) log.warn(`${missing} seat(s) gave no feedback`);
if (config.screenshots.enabled && pictures === 0) log.warn('no screenshots were taken');
process.exit(
  exitCode === 0 && missing === 0 && (pictures > 0 || !config.screenshots.enabled) ? 0 : 1,
);
