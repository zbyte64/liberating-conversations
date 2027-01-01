#!/usr/bin/env node
/**
 * Install the skill on a machine, and check that it can run there.
 *
 *   node setup.mjs                     check everything a run needs; change nothing
 *   node setup.mjs --install [dir]     copy the skill to ~/.claude/skills (or <dir>/.claude/skills)
 *   node setup.mjs --roster            write a roster of models that answer here and read
 *                                      screenshots to ~/.config/assembly-feedback/roster.json
 *
 * `--install` refuses to replace an existing copy unless `--force` is given; settings live
 * outside the skill's directory, so they survive it.
 */
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

import { loadConfig, SKILL, USER_DIR } from './config.mjs';

const args = process.argv.slice(2);
const omp = process.env['OMP_BIN'] ?? 'omp';
const say = (line) => process.stdout.write(`${line}\n`);

if (args.includes('--install')) {
  const given = args[args.indexOf('--install') + 1];
  const home = given && !given.startsWith('--') ? path.resolve(given) : os.homedir();
  const target = path.join(home, '.claude/skills', path.basename(SKILL));
  if (target === SKILL) {
    say(`already installed at ${target}`);
  } else {
    if (existsSync(target)) {
      if (!args.includes('--force')) {
        say(`${target} exists; add --force to replace it`);
        process.exit(1);
      }
      rmSync(target, { recursive: true });
    }
    mkdirSync(path.dirname(target), { recursive: true });
    cpSync(SKILL, target, { recursive: true });
    say(`installed at ${target}`);
  }
  process.exit(0);
}

const version = (command) => {
  const result = spawnSync(command, ['--version'], { encoding: 'utf8' });
  return result.status === 0 ? result.stdout.trim().split('\n')[0] : undefined;
};

function answers(model) {
  return new Promise((resolve) => {
    const child = spawn(
      omp,
      // prettier-ignore
      ['-p', '--mode', 'json', '--model', model, '--no-lsp', '--no-session', '--tools', '', '--max-time', '30',
        '--system-prompt', 'Reply with the single word OK.', 'Ready?'],
      { cwd: os.tmpdir(), stdio: ['ignore', 'pipe', 'ignore'] },
    );
    let text = '';
    child.stdout.on('data', (chunk) => (text += chunk));
    child.on('error', () => resolve(false));
    child.on('close', () => {
      const ends = text.split('\n').filter((line) => line.includes('"role":"assistant"'));
      resolve(
        ends.some((line) => line.includes('"message_end"') && /"type":"text"/.test(line)) &&
          !text.includes('"errorMessage":"'),
      );
    });
  });
}

if (args.includes('--roster')) {
  const listed = spawnSync(omp, ['models', '--json'], { encoding: 'utf8', maxBuffer: 1 << 26 });
  if (listed.status !== 0) {
    say(`'${omp} models' failed: install omp and log in to a provider first`);
    process.exit(1);
  }
  // Small general chat models that read images; previews and special-purpose ones left out.
  const candidates = JSON.parse(listed.stdout).models.filter(
    (model) =>
      model.input?.includes('image') &&
      /flash|lite|mini|haiku|sonnet|plus/i.test(model.id.replace(/gemini/i, '')) &&
      !/preview|latest|live|banana|tts|transcribe|image|robotics|omni|research|embedding|exp\b/i.test(
        model.id,
      ),
  );
  const byProvider = new Map();
  // The newest come last in a provider's list often enough to be tried first.
  for (const model of candidates.toReversed()) {
    byProvider.set(model.provider, [...(byProvider.get(model.provider) ?? []), model]);
  }
  const tried = [...byProvider.values()].flatMap((models) => models.slice(0, 5)).slice(0, 20);
  say(`asking ${tried.length} models from ${byProvider.size} providers for one word…`);
  const working = [];
  const queue = [...tried];
  await Promise.all(
    Array.from({ length: 5 }, async () => {
      for (let model = queue.shift(); model; model = queue.shift()) {
        const ok = await answers(model.selector);
        say(`  ${ok ? 'answers' : 'fails  '}  ${model.selector}`);
        if (ok) working.push(model);
      }
    }),
  );
  // One from each provider in turn, so that the swarm is not all one family.
  const pools = [...byProvider.keys()].map((provider) =>
    working.filter((model) => model.provider === provider),
  );
  const seats = [];
  while (seats.length < 5 && pools.some((pool) => pool.length > 0)) {
    for (const pool of pools) {
      const model = pool.shift();
      if (model && seats.length < 5) seats.push({ name: model.name, model: model.selector });
    }
  }
  if (seats.length < 2) {
    say(`only ${seats.length} usable model(s): log in to another provider with omp`);
    process.exit(1);
  }
  mkdirSync(USER_DIR, { recursive: true });
  const file = path.join(USER_DIR, 'roster.json');
  if (existsSync(file) && !args.includes('--force')) {
    say(`${file} exists; add --force to replace it`);
    process.exit(1);
  }
  writeFileSync(
    file,
    `${JSON.stringify({ operator: 'libcon model-assembly harness', blind: true, seats }, null, 2)}\n`,
  );
  say(`wrote ${file}: ${seats.map((seat) => seat.name).join(', ')}`);
  process.exit(0);
}

let problems = 0;
const check = (name, ok, detail, fix) => {
  if (!ok) problems += 1;
  say(`${ok ? 'ok     ' : 'PROBLEM'}  ${name}: ${detail}${ok ? '' : `\n         ${fix}`}`);
};
const [major, minor] = process.versions.node.split('.').map(Number);
check(
  'node',
  major > 22 || (major === 22 && minor >= 17),
  process.versions.node,
  'the checkout needs Node 22.17 or newer',
);
const pnpm = version('pnpm');
check('pnpm', pnpm !== undefined, pnpm ?? 'not found', 'corepack enable, or install pnpm');
const ompVersion = version(omp);
check(
  'omp',
  ompVersion !== undefined,
  ompVersion ?? 'not found',
  'install the omp coding agent and log in to a model provider, or set OMP_BIN',
);
let config;
try {
  config = loadConfig();
  check('checkout', true, config.repo);
} catch (error) {
  check('settings', false, error.message, 'see config.mjs');
}
if (config !== undefined) {
  check(
    'dependencies',
    existsSync(path.join(config.repo, 'node_modules/esbuild')),
    'node_modules',
    `run pnpm install in ${config.repo}`,
  );
  check('roster', existsSync(config.roster), config.roster, 'run setup.mjs --roster');
  if (config.screenshots.enabled) {
    try {
      const harness = await import(
        pathToFileURL(path.join(config.repo, 'usability/harness.mjs')).href
      );
      const browser = await harness.launchChromium();
      const chromium = browser.version();
      await browser.close();
      check('screenshots', true, `Chromium ${chromium}`);
    } catch (error) {
      check(
        'screenshots',
        false,
        String(error.message).split('\n')[0],
        'run pnpm test:e2e once (it installs Chromium), or turn screenshots off',
      );
    }
  }
}
say(
  problems === 0 ? 'ready; run.mjs --check also asks the roster models' : `${problems} problem(s)`,
);
process.exit(problems === 0 ? 0 : 1);
