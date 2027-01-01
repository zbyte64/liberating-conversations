#!/usr/bin/env node
/**
 * The skill's settings, merged from (later wins):
 *   1. config.default.json beside SKILL.md
 *   2. ~/.config/assembly-feedback/config.json   this machine ($XDG_CONFIG_HOME respected)
 *   3. <repo>/.claude/assembly-feedback.json     this project
 *   4. --config <file>
 *   5. command-line options of run.mjs
 *
 *   node config.mjs            print the merged settings, where each came from, and the prompt
 *   node config.mjs --json     the same as JSON
 *
 * Relative paths are relative to the Liberating Conversations checkout (`repo`). That checkout
 * is the `repo` setting, $LIBCON_ROOT, or the nearest one above the working directory or the
 * skill itself.
 */
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const USER_DIR = path.join(
  process.env['XDG_CONFIG_HOME'] || path.join(os.homedir(), '.config'),
  'assembly-feedback',
);
const CLONE = 'https://github.com/zbyte64/liberating-conversations.git';
const LEVELS = ['quiet', 'info', 'debug'];
const VIEWPORTS = ['desktop', 'phone'];
const ROLES = ['participant', 'co-facilitator'];

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value) => value === null || (typeof value === 'string' && value !== '');
const listOf = (allowed) => (value) =>
  Array.isArray(value) && value.every((entry) => allowed.includes(entry));
const positive = (value) => typeof value === 'number' && value > 0;

/** Every setting: what it accepts, in words and as a test. */
const SHAPE = {
  repo: ['a path or null', text],
  stringsDir: ['a path', (value) => text(value) && value !== null],
  runsDir: ['a path', (value) => text(value) && value !== null],
  roster: ['a path or null', text],
  prompt: ['text or null', text],
  promptFile: ['a path or null', text],
  'screenshots.enabled': ['true or false', (value) => typeof value === 'boolean'],
  'screenshots.viewports': [`a list of ${VIEWPORTS.join(', ')}`, listOf(VIEWPORTS)],
  'screenshots.perSeat': ['a whole number, 0 or more', (v) => Number.isInteger(v) && v >= 0],
  'logging.level': [LEVELS.join(', '), (value) => LEVELS.includes(value)],
  'logging.file': ['a path (relative to the run directory) or null', text],
  'caller.roles': [`a list of ${ROLES.join(', ')}`, listOf(ROLES)],
  'caller.turnMinutes': ['a number above 0', positive],
  'caller.checkpoint': ['step or structure', (value) => ['step', 'structure'].includes(value)],
};

export class ConfigError extends Error {}

/** `{ a: { b: 1 } }` → `{ 'a.b': 1 }`, refusing what SHAPE does not know. */
function flatten(source, values) {
  const flat = {};
  const visit = (object, prefix) => {
    for (const [key, value] of Object.entries(object)) {
      const name = prefix + key;
      if (SHAPE[name] !== undefined) {
        const [accepts, test] = SHAPE[name];
        if (!test(value)) throw new ConfigError(`${source}: ${name} must be ${accepts}`);
        flat[name] = value;
      } else if (isObject(value) && Object.keys(SHAPE).some((k) => k.startsWith(`${name}.`))) {
        visit(value, `${name}.`);
      } else if (name !== '$schema') {
        throw new ConfigError(
          `${source}: unknown setting ${name} (known: ${Object.keys(SHAPE).join(', ')})`,
        );
      }
    }
  };
  if (!isObject(values)) throw new ConfigError(`${source}: must hold a JSON object`);
  visit(values, '');
  return flat;
}

function readLayer(file) {
  try {
    return flatten(file, JSON.parse(readFileSync(file, 'utf8')));
  } catch (error) {
    if (error instanceof ConfigError) throw error;
    throw new ConfigError(`${file}: ${error.message}`);
  }
}

function isRepo(dir) {
  try {
    const manifest = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'));
    return manifest.name === 'liberating-conversations' && manifest.scripts?.assembly !== undefined;
  } catch {
    return false;
  }
}

function repoAbove(start) {
  for (let dir = path.resolve(start); ; dir = path.dirname(dir)) {
    if (isRepo(dir)) return dir;
    if (dir === path.dirname(dir)) return undefined;
  }
}

const expand = (file) => (file.startsWith('~/') ? path.join(os.homedir(), file.slice(2)) : file);

/**
 * @param {{ configFile?: string, overrides?: Record<string, unknown> }} [options] `overrides`
 *   are command-line settings by flat name, e.g. `{ 'screenshots.enabled': false }`
 */
export function loadConfig({ configFile, overrides = {} } = {}) {
  const layers = [['default', readLayer(path.join(SKILL, 'config.default.json'))]];
  const add = (file) => layers.push([file, readLayer(file)]);
  const userFile = path.join(USER_DIR, 'config.json');
  if (existsSync(userFile)) add(userFile);
  const explicit = configFile === undefined ? undefined : path.resolve(expand(configFile));
  const early = explicit === undefined ? {} : readLayer(explicit);
  const named = overrides.repo ?? early.repo ?? process.env['LIBCON_ROOT'] ?? layers.at(-1)[1].repo;
  const repo = named
    ? path.resolve(expand(named))
    : (repoAbove(process.cwd()) ?? repoAbove(realpathSync(SKILL)));
  if (repo === undefined || !isRepo(repo)) {
    throw new ConfigError(
      `${repo === undefined ? 'no Liberating Conversations checkout found' : `${repo} is not a Liberating Conversations checkout`}. ` +
        `Clone ${CLONE}, run pnpm install in it, then set "repo" in ${userFile}`,
    );
  }
  const projectFile = path.join(repo, '.claude/assembly-feedback.json');
  if (existsSync(projectFile)) add(projectFile);
  if (explicit !== undefined) layers.push([explicit, early]);
  layers.push(['command line', flatten('command line', overrides)]);

  const flat = {};
  const sources = {};
  for (const [source, values] of layers) {
    // A layer that sets one form of the prompt replaces the other form from an earlier layer.
    if (values.prompt && !values.promptFile) flat.promptFile = null;
    if (values.promptFile && !values.prompt) flat.prompt = null;
    for (const [name, value] of Object.entries(values)) {
      flat[name] = value;
      sources[name] = source;
    }
  }
  const inRepo = (file) => path.resolve(repo, expand(file));
  const userRoster = path.join(USER_DIR, 'roster.json');
  let prompt = flat.prompt;
  if (flat.promptFile) {
    const file = inRepo(flat.promptFile);
    if (!existsSync(file)) throw new ConfigError(`promptFile ${file} does not exist`);
    prompt = readFileSync(file, 'utf8').trim();
  }
  return {
    repo,
    stringsDir: inRepo(flat.stringsDir),
    runsDir: inRepo(flat.runsDir),
    roster: flat.roster
      ? inRepo(flat.roster)
      : existsSync(userRoster)
        ? userRoster
        : path.join(SKILL, 'assets/roster.json'),
    prompt,
    screenshots: {
      enabled: flat['screenshots.enabled'] && flat['screenshots.viewports'].length > 0,
      viewports: flat['screenshots.viewports'],
      perSeat: flat['screenshots.perSeat'],
    },
    logging: { level: flat['logging.level'], file: flat['logging.file'] },
    caller: {
      roles: flat['caller.roles'],
      turnMinutes: flat['caller.turnMinutes'],
      checkpoint: flat['caller.checkpoint'],
    },
    sources,
  };
}

/** The checkout's module that runs seats; it knows Claude Code and omp. */
export async function loadAgents(repo) {
  const file = path.join(repo, 'swarm/model-assembly/agents.mjs');
  if (!existsSync(file)) {
    throw new ConfigError(`this checkout cannot seat Claude models yet: update ${repo}`);
  }
  return import(pathToFileURL(file).href);
}

/** A string by path, or by name in the strings directory (its assembly variant first). */
export function findString(config, name) {
  const candidates = [
    path.resolve(process.cwd(), name),
    path.resolve(config.repo, name),
    ...['.assembly.json', '.json', ''].map((end) => path.join(config.stringsDir, name + end)),
  ];
  return candidates.find((file) => file.endsWith('.json') && existsSync(file));
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const at = process.argv.indexOf('--config');
  try {
    const config = loadConfig({ configFile: at > 0 ? process.argv[at + 1] : undefined });
    if (process.argv.includes('--json')) {
      process.stdout.write(`${JSON.stringify(config, null, 2)}\n`);
    } else {
      const { prompt, sources, ...settings } = config;
      const lines = Object.entries(settings).map(
        ([name, value]) => `${name}: ${isObject(value) ? JSON.stringify(value) : value}`,
      );
      const files = [...new Set(Object.values(sources))];
      process.stdout.write(
        `${lines.join('\n')}\nset by: ${files.join(', ')}\n\n--- prompt: how to choose and build the string (its relative paths start at ${config.repo}) ---\n${prompt}\n`,
      );
    }
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    process.stderr.write(`config: ${error.message}\n`);
    process.exit(2);
  }
}
