#!/usr/bin/env node
/**
 * `pnpm usability` — agent usability review. LLM tester agents use the real app in headless
 * Chromium, each following one scenario in `usability/scenarios/`, and log bugs, friction and
 * screenshots. A reviewer then turns the results into a design and usability review by
 * following `usability/review.md`.
 *
 * 1. builds the app and serves it in real workerd on `--port` (the Playwright suite's server,
 *    `scripts/test-server.mjs`), unless `--base` points at a running instance;
 * 2. renders `usability/brief.md` + each scenario into a prompt and runs one `omp` agent per
 *    scenario (`--concurrency` at a time) on `--model`, each with its own run directory;
 * 3. aggregates every agent's findings into `findings.json` and `index.md` in the run
 *    directory (`.cache/usability/<timestamp>/`, gitignored), then stops the server.
 *
 * Options:
 *   --only a,b          scenario ids (file names without .md); default: all
 *   --model <id>        default alibaba-token-plan/deepseek-v4.1-flash-1214 (needs image input)
 *   --thinking <level>  default high
 *   --concurrency <n>   agents at once; default 4
 *   --max-time <dur>    per agent (omp --max-time); default 45m
 *   --port <n>          port for the served build; default 4175
 *   --base <url>        test this running instance instead of building and serving one
 *   --out <dir>         run directory; default .cache/usability/<timestamp>. An existing run
 *                       directory keeps its results, so `--only` can add scenarios to it
 *   --aggregate <dir>   only rebuild findings.json and index.md for an existing run
 *
 * Never touches a tracked file. Exits non-zero when an agent fails or writes no report. Do not run
 * `pnpm test:e2e` while a run is serving: both build into the same output under the server.
 */
import { spawn, spawnSync } from 'node:child_process';
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { launchChromium } from './harness.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const SCENARIOS = path.join(HERE, 'scenarios');

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const at = args.indexOf(`--${name}`);
  return at > -1 ? args[at + 1] : fallback;
};
const log = (...parts) => process.stdout.write(`usability: ${parts.join(' ')}\n`);

const SEVERITIES = ['blocker', 'major', 'minor', 'cosmetic'];

function readJsonl(file) {
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line.trim())
    .flatMap((line) => {
      try {
        return [JSON.parse(line)];
      } catch {
        return [];
      }
    });
}

/** Merges every scenario's findings into `findings.json` and writes the `index.md` overview. */
function aggregate(out) {
  const status = existsSync(path.join(out, 'status.json'))
    ? JSON.parse(readFileSync(path.join(out, 'status.json'), 'utf8'))
    : {};
  const scenarios = readdirSync(out, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(path.join(out, entry.name, 'prompt.md')))
    .map((entry) => entry.name)
    .sort();
  const rank = (finding) => {
    const at = SEVERITIES.indexOf(finding.severity);
    return finding.type === 'praise' ? SEVERITIES.length + 1 : at === -1 ? SEVERITIES.length : at;
  };
  const rel = (file) => (typeof file === 'string' ? path.relative(out, file) : String(file));
  const findings = scenarios
    .flatMap((id) =>
      readJsonl(path.join(out, id, 'findings.jsonl')).map((f) => ({ ...f, scenario: id })),
    )
    .sort((a, b) => rank(a) - rank(b) || a.scenario.localeCompare(b.scenario));
  writeFileSync(path.join(out, 'findings.json'), JSON.stringify(findings, null, 2));

  const lines = [
    `# Usability run ${path.basename(out)}`,
    '',
    '| Scenario | Agent | Report | Shots | Blocker | Major | Minor | Cosmetic | Praise |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
  ];
  for (const id of scenarios) {
    const mine = findings.filter((f) => f.scenario === id);
    const count = (severity) =>
      mine.filter((f) => f.type !== 'praise' && f.severity === severity).length;
    const shots = existsSync(path.join(out, id, 'shots'))
      ? readdirSync(path.join(out, id, 'shots')).length
      : 0;
    const report = existsSync(path.join(out, id, 'report.md'))
      ? `[report](${id}/report.md)`
      : 'missing';
    const agent = status[id] ? `${status[id].state} (${status[id].minutes} min)` : 'unknown';
    lines.push(
      `| ${id} | ${agent} | ${report} | ${shots} | ${SEVERITIES.map(count).join(' | ')} | ${
        mine.filter((f) => f.type === 'praise').length
      } |`,
    );
  }
  lines.push('');
  for (const severity of [...SEVERITIES, 'praise']) {
    const group = findings.filter((f) =>
      severity === 'praise' ? f.type === 'praise' : f.type !== 'praise' && f.severity === severity,
    );
    if (!group.length) continue;
    lines.push(`## ${severity} (${group.length})`, '');
    for (const f of group) {
      const shots = (Array.isArray(f.screenshots) ? f.screenshots : [])
        .map((file) => `[shot](${rel(file)})`)
        .join(' ');
      lines.push(
        `- **${f.title ?? '(untitled)'}** — ${f.scenario} · ${f.type ?? '?'} · ${f.area ?? '?'} · ${f.who ?? '?'} ${shots}`.trimEnd(),
      );
      if (f.expected || f.actual) {
        lines.push(`  - expected: ${f.expected ?? '—'}`, `  - actual: ${f.actual ?? '—'}`);
      }
    }
    lines.push('');
  }
  writeFileSync(path.join(out, 'index.md'), lines.join('\n'));
  log(
    `${findings.length} findings from ${scenarios.length} scenarios → ${path.join(out, 'index.md')}`,
  );
}

const aggregateOnly = option('aggregate');
if (aggregateOnly) {
  aggregate(path.resolve(aggregateOnly));
  process.exit(0);
}

const model = option('model', 'alibaba-token-plan/deepseek-v4.1-flash-1214');
const thinking = option('thinking', 'high');
const concurrency = Math.max(1, Number(option('concurrency', '4')));
const maxTime = option('max-time', '45m');
const port = Number(option('port', '4175'));
const only = option('only')
  ?.split(',')
  .map((id) => id.trim());
const stamp = new Date().toISOString().slice(0, 16).replace(/:/g, '-');
const out = path.resolve(option('out', path.join(ROOT, '.cache/usability', stamp)));

const available = readdirSync(SCENARIOS)
  .filter((file) => file.endsWith('.md'))
  .map((file) => file.slice(0, -3))
  .sort();
const unknown = (only ?? []).filter((id) => !available.includes(id));
if (unknown.length) {
  log(`unknown scenario(s): ${unknown.join(', ')}; available: ${available.join(', ')}`);
  process.exit(2);
}
const scenarios = only ?? available;

const omp = process.env['OMP_BIN'] ?? 'omp';
if (spawnSync(omp, ['--version'], { encoding: 'utf8' }).status !== 0) {
  log(`'${omp}' not found: the testers run on the omp coding agent (set OMP_BIN to its path)`);
  process.exit(2);
}
try {
  await (await launchChromium()).close();
} catch (error) {
  log(`Chromium does not launch (${String(error.message).split('\n')[0]}).`);
  log('Run `pnpm test:e2e` once: it installs Chromium and its libraries under .cache/.');
  process.exit(2);
}

/** Server process group, killed on exit. */
let server;
const stopServer = () => {
  if (server?.pid) {
    try {
      process.kill(-server.pid, 'SIGTERM');
    } catch {
      // Already gone.
    }
  }
};
process.on('exit', stopServer);
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    stopServer();
    process.exit(130);
  });
}

/** Whether the app answers at `url` (node:http, not fetch: fetch refuses the WHATWG "bad ports"). */
async function reachable(url) {
  const { get } = await import(url.startsWith('https:') ? 'node:https' : 'node:http');
  return new Promise((resolve) => {
    const request = get(url, { timeout: 2000, rejectUnauthorized: false }, (response) => {
      response.resume();
      resolve(response.statusCode === 200);
    });
    request.on('timeout', () => request.destroy());
    request.on('error', () => resolve(false));
  });
}

mkdirSync(out, { recursive: true });
let base = option('base');
if (base) {
  if (!(await reachable(base))) {
    log(`nothing answers at ${base}`);
    process.exit(2);
  }
} else {
  base = `http://localhost:${port}`;
  if (await reachable(base)) {
    log(`port ${port} is in use; stop that server, pass --port, or test it with --base ${base}`);
    process.exit(2);
  }
  log('building the app');
  if (
    spawnSync(process.execPath, ['scripts/build-web.mjs'], { cwd: ROOT, stdio: 'inherit' }).status
  ) {
    process.exit(1);
  }
  const serverLog = path.join(out, 'server.log');
  server = spawn(
    process.execPath,
    ['scripts/test-server.mjs', '--port', String(port), '--ip', '127.0.0.1'],
    {
      cwd: ROOT,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        PUBLIC_ORIGIN: base,
        XDG_CONFIG_HOME: process.env['XDG_CONFIG_HOME'] ?? '/tmp',
        CLOUDFLARE_ROOT: ROOT,
      },
    },
  );
  const sink = createWriteStream(serverLog, { flags: 'a' });
  server.stdout.pipe(sink);
  server.stderr.pipe(sink);
  const deadline = Date.now() + 120_000;
  while (!(await reachable(base))) {
    if (Date.now() > deadline || server.exitCode !== null) {
      log(`the server did not come up on ${base}; see ${serverLog}`);
      process.exit(1);
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}

const brief = readFileSync(path.join(HERE, 'brief.md'), 'utf8');
// Reusing a run directory (`--out` an earlier run, `--only` new scenarios) keeps earlier status.
const statusFile = path.join(out, 'status.json');
const status = existsSync(statusFile) ? JSON.parse(readFileSync(statusFile, 'utf8')) : {};
const saveStatus = () => writeFileSync(statusFile, JSON.stringify(status, null, 2));
log(
  `${scenarios.length} scenario(s) on ${model}, ${concurrency} at a time, against ${base} → ${out}`,
);

function runAgent(id) {
  const dir = path.join(out, id);
  mkdirSync(dir, { recursive: true });
  const prompt = brief
    .replaceAll('{{SCENARIO}}', readFileSync(path.join(SCENARIOS, `${id}.md`), 'utf8').trim())
    .replaceAll('{{HARNESS}}', path.join(HERE, 'harness.mjs'))
    .replaceAll('{{ID}}', id)
    .replaceAll('{{DIR}}', dir)
    .replaceAll('{{BASE}}', base);
  writeFileSync(path.join(dir, 'prompt.md'), prompt);
  const started = Date.now();
  status[id] = { state: 'running', minutes: 0 };
  saveStatus();
  log(`start ${id}`);
  return new Promise((resolve) => {
    const child = spawn(
      omp,
      [
        '-p',
        '--model',
        model,
        '--thinking',
        thinking,
        // Browser work happens in eval through the harness; no subagents, MCP or memory.
        '--no-tools',
        '--tools',
        'read,bash,eval,write',
        '--session-dir',
        path.join(out, 'sessions'),
        '--max-time',
        maxTime,
        `@${path.join(dir, 'prompt.md')}`,
      ],
      { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] },
    );
    const chunks = [];
    child.stdout.on('data', (chunk) => chunks.push(chunk));
    child.stderr.on('data', (chunk) => chunks.push(chunk));
    child.on('close', (code) => {
      writeFileSync(path.join(dir, 'agent.log'), Buffer.concat(chunks));
      const report = existsSync(path.join(dir, 'report.md'));
      const minutes = Math.round((Date.now() - started) / 60_000);
      const state = code !== 0 ? `failed (exit ${code})` : report ? 'done' : 'no report';
      status[id] = { state, minutes };
      saveStatus();
      log(`done ${id}: ${status[id].state}, ${minutes} min`);
      resolve();
    });
  });
}

const queue = [...scenarios];
await Promise.all(
  Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
    for (let id = queue.shift(); id; id = queue.shift()) await runAgent(id);
  }),
);
aggregate(out);
stopServer();
process.exit(scenarios.every((id) => status[id].state === 'done') ? 0 : 1);
