#!/usr/bin/env node
/**
 * Generate `.omp/skills/libcon-facilitate/reference/playbooks.md` from the shipped structure
 * definitions in `packages/structures`, merging the hand-written agent-only moves from
 * `reference/agent-moves.md` under each structure.
 *
 * The definitions are the one source of truth for names, promises, summaries, steps, prompts,
 * `say` lines, facilitator notes, visibility and held artifacts; editing either the
 * definitions or `agent-moves.md` needs `pnpm generate:playbooks`. `--check` regenerates in
 * memory and fails when the committed file is stale.
 *
 * Usage: node scripts/generate-playbooks.mjs [--check]
 *   --check   generate in memory and exit non-zero if the committed file differs
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { ROOT, importPackage } from './esbuild-import.mjs';

const REFERENCE_DIR = path.join(ROOT, '.omp', 'skills', 'libcon-facilitate', 'reference');
const TARGET = path.join(REFERENCE_DIR, 'playbooks.md');
const MOVES_SOURCE = path.join(REFERENCE_DIR, 'agent-moves.md');
const checkOnly = process.argv.includes('--check');
const MINUTE = 60_000;

const { STRUCTURES, resolvedHold, resolvedReveal } = await importPackage('packages/structures');

/** Collapse line breaks and repeated spaces so every field sits on its markdown line. */
function flat(text) {
  return String(text).replace(/\s+/g, ' ').trim();
}

/** A duration in minutes, e.g. `4 min` or `1.5 min`. */
function formatDuration(ms) {
  const minutes = ms / MINUTE;
  const rounded = Number.isInteger(minutes) ? String(minutes) : String(Number(minutes.toFixed(2)));
  return `${rounded} min`;
}

/** How a step's grouping rule reads to a facilitator. */
function formatGrouping(grouping) {
  switch (grouping.kind) {
    case 'solo':
      return grouping.source === 'merge' ? 'solo (merge the previous group)' : 'solo';
    case 'pairs':
      return grouping.across === 'free' ? 'pairs (free)' : 'pairs';
    case 'groupsOf': {
      const sizes =
        grouping.min === grouping.max
          ? `groups of ${grouping.min}`
          : `groups of ${grouping.min}–${grouping.max}`;
      return grouping.without === 'spotlight' ? `${sizes} without the spotlight` : sizes;
    }
    case 'merge':
      return grouping.max === undefined
        ? `merge into groups of ${grouping.size}`
        : `merge into groups of ${grouping.size} (max ${grouping.max})`;
    case 'rotatePairs':
      return grouping.rotating ? 'rotating pairs' : 'rotating pairs (no repeating rota)';
    case 'all':
      return 'all';
    case 'fold':
      return `fold of \`${grouping.from}\` into ${grouping.size === 4 ? 'foursomes' : 'pairs'}${
        grouping.axis === undefined ? '' : ` on ${grouping.axis}`
      }`;
    case 'stations':
      return `stations at \`${grouping.from}\` (round ${grouping.round})`;
    default:
      return grouping.kind;
  }
}

/** The step's declared roles, when it has any. */
function formatRoles(roles) {
  if (roles === undefined) return '';
  switch (roles.pick) {
    case 'open':
      return `roles: open seats (${roles.seats})`;
    case 'chosen':
      return roles.round === 0
        ? 'roles: facilitator chooses clients'
        : `roles: chosen (round ${roles.round})`;
    case 'derived':
      return `roles: derived holder from ${
        roles.from === undefined
          ? 'the tally'
          : `\`${roles.from.artifact}\`.\`${roles.from.column}\``
      } (most nominations; self-nominee tie-break, then lot)`;
    default:
      return `roles: rotating client (round ${roles.round})`;
  }
}

/** Read `agent-moves.md`: one `## <structureId>` section per structure, body markdown as-is. */
function readAgentMoves() {
  let text;
  try {
    text = readFileSync(MOVES_SOURCE, 'utf8');
  } catch {
    throw new Error(`missing ${path.relative(ROOT, MOVES_SOURCE)}`);
  }
  const ids = new Set(STRUCTURES.map((structure) => structure.id));
  const moves = new Map();
  let current;
  let body = [];
  const flush = () => {
    if (current === undefined) return;
    const content = body.join('\n').trim();
    if (content.length > 0) moves.set(current, content);
    body = [];
  };
  for (const line of text.split('\n')) {
    if (line.startsWith('# ')) continue; // document title; not a structure section
    const heading = /^##\s+`?([a-z0-9][a-z0-9-]*)`?\s*$/.exec(line);
    if (heading !== null) {
      flush();
      const id = heading[1];
      if (!ids.has(id)) throw new Error(`agent-moves.md names unknown structure \`${id}\``);
      if (moves.has(id)) throw new Error(`agent-moves.md repeats structure \`${id}\``);
      current = id;
      continue;
    }
    if (current !== undefined) body.push(line);
  }
  flush();
  return moves;
}

/** Render one structure section from its definition and hand-written agent moves. */
function renderStructure(structure, moves) {
  const lines = [];
  const totalMs =
    structure.totalDurationMs ??
    structure.steps.reduce((sum, step) => sum + step.durationMs * step.rounds, 0);
  const totalMinutes = Math.round(totalMs / MINUTE);
  lines.push(`## ${flat(structure.title)} · \`${structure.id}\` · ~${totalMinutes} min`);
  lines.push('');

  const promise = structure.promise === undefined ? undefined : flat(structure.promise);
  if (promise !== undefined && promise.length > 0 && promise !== flat(structure.summary)) {
    lines.push(`**Promise:** ${promise}`);
  }
  lines.push(`**Summary:** ${flat(structure.summary)}`);
  const origin = flat(structure.attribution.authors);
  const url = structure.attribution.url;
  lines.push(`**Origin:** ${origin}${url === undefined ? '' : ` — <${url}>`}`);

  const visibility = { 'agents-excluded': [], group: [], all: [] };
  for (const step of structure.steps) visibility[step.visibility].push(`\`${step.id}\``);
  const visibilityParts = [];
  if (visibility['agents-excluded'].length > 0) {
    visibilityParts.push(`\`agents-excluded\`: ${visibility['agents-excluded'].join(', ')}`);
  }
  if (visibility.all.length > 0) visibilityParts.push(`\`all\`: ${visibility.all.join(', ')}`);
  if (visibility.group.length > 0)
    visibilityParts.push(`\`group\`: ${visibility.group.join(', ')}`);
  lines.push(`**Visibility:** ${visibilityParts.join('; ')}.`);

  const releaseIds = new Map();
  const neverReleased = new Set();
  for (const step of structure.steps) {
    for (const artifact of step.artifacts) {
      const reveal = resolvedReveal(artifact);
      if (resolvedHold(artifact) && reveal === 'release') {
        if (!releaseIds.has(artifact.id)) releaseIds.set(artifact.id, []);
        releaseIds.get(artifact.id).push(`\`${step.id}\``);
      }
      if (reveal === 'never') neverReleased.add(artifact.id);
    }
  }
  if (releaseIds.size > 0) {
    const parts = [...releaseIds].map(([id, steps]) => `\`${id}\` (${steps.join(', ')})`);
    lines.push(`**Release ids:** ${parts.join('; ')}.`);
  }
  if (neverReleased.size > 0) {
    lines.push(`**Never released:** ${[...neverReleased].map((id) => `\`${id}\``).join(', ')}.`);
  }

  const tips = Array.isArray(structure.tips)
    ? structure.tips.map(flat).filter((tip) => tip.length > 0)
    : [];
  if (tips.length > 0) {
    lines.push('');
    lines.push('**Tips:**');
    for (const tip of tips) lines.push(`- ${tip}`);
  }

  lines.push('');
  lines.push('**Steps:**');
  for (const step of structure.steps) {
    const meta = [
      formatGrouping(step.grouping),
      step.rounds > 1
        ? `${formatDuration(step.durationMs)} × ${step.rounds} rounds`
        : formatDuration(step.durationMs),
    ];
    const roles = formatRoles(step.roles);
    if (roles.length > 0) meta.push(roles);
    meta.push(`\`${step.visibility}\``);
    lines.push(`- \`${step.id}\` · **${flat(step.title)}** · ${meta.join(' · ')}`);
    lines.push(`  - **Prompt:** ${flat(step.prompt)}`);
    if (typeof step.say === 'string' && flat(step.say).length > 0) {
      lines.push(`  - **Say:** ${flat(step.say)}`);
    }
    if (typeof step.facilitatorNote === 'string' && flat(step.facilitatorNote).length > 0) {
      lines.push(`  - **Note:** ${flat(step.facilitatorNote)}`);
    }
    const held = step.artifacts.filter((artifact) => resolvedHold(artifact));
    if (held.length > 0) {
      lines.push(
        `  - **Held:** ${held
          .map((artifact) => `\`${artifact.id}\` (${resolvedReveal(artifact)})`)
          .join(', ')}`,
      );
    }
  }

  const agentMoves = moves.get(structure.id);
  if (agentMoves !== undefined) {
    lines.push('');
    lines.push('**Agent moves:**');
    lines.push(agentMoves);
  }
  return lines.join('\n');
}

function renderPlaybooks(structures, moves) {
  const header = [
    '# Structure playbooks',
    '',
    'Generated by `scripts/generate-playbooks.mjs` from the structure definitions in',
    '`packages/structures` (`pnpm generate:playbooks`). Do not edit the per-structure sections by',
    'hand: change the definition, or edit `reference/agent-moves.md` for an agent-only move, then',
    'regenerate. `pnpm check:playbooks` fails when this file is stale.',
    '',
    `One entry per structure the app ships (${structures.length}); ids below are the`,
    '`structureId`s that `libcon://catalog` lists. Durations are the shipped defaults; the string',
    'may scale them.',
    '',
    '- **Promise / Summary / Origin** — what the structure makes possible and where it comes',
    '  from. A definition without a `promise` falls back to the summary in the app.',
    "- **Visibility** — each step's `visibility`. Agents sit alone outside `all` steps and are",
    '  refused content in `agents-excluded` steps; `group` keeps small-group material in the',
    '  group; `all` is the shared room.',
    '- **Release ids** — held artifacts with `reveal: release`; call',
    '  `release { artifactId, stepId? }`, where `stepId` defaults to the current step.',
    "  `reveal: never` artifacts are author-only and cannot be released. A step's **Held** line",
    '  names its held artifacts and resolution: `release`, `step-end` (opens when the step is',
    '  left), `gate` or `never`.',
    '- **Tips** — traps and variations from the definition when it declares them.',
    '- **Steps** — in order, with grouping, duration, roles, `visibility`, prompt, `say` (the',
    '  words to read aloud), the facilitator note, and any held artifacts.',
    '- **Agent moves** — hand-written agent-only moves from `reference/agent-moves.md`.',
    '',
    '**The frame step (ADR 0058).** Every session opens on a built-in frame step before entry 0:',
    'the room agrees the plan (the LS string), the decision rule (every consent step needs each',
    "eligible human's answer; silence never agrees) and any optional lazy-consent clause with its",
    "scope. Agents never answer; relay a member's own Agree / Not yet / Object with",
    '`answer_frame { option, onBehalfOf }` (`relay`). An objection or not-yet keeps the first',
    'structure from starting until the proposer amends the plan or clause (a new frame version',
    "clears answers). A lazy-consent rule from an earlier run is only an offer until this session's",
    'frame includes it. In an async or cohort room the frame is an async gate with silence',
    '`not-yet`; the steward nudges it once per person. Facilitator controls do not skip the frame.',
  ].join('\n');
  const sections = structures.map((structure) => renderStructure(structure, moves));
  return `${header}\n\n---\n\n${sections.join('\n\n')}\n`;
}

const moves = readAgentMoves();
const content = renderPlaybooks(STRUCTURES, moves);
let current;
try {
  current = readFileSync(TARGET, 'utf8');
} catch {
  current = null;
}

if (current === content) {
  console.log(`generate-playbooks: OK — ${STRUCTURES.length} structures match the definitions`);
} else if (checkOnly) {
  console.error('generate-playbooks: FAIL — playbooks.md is stale:');
  console.error(`  - ${path.relative(ROOT, TARGET)}`);
  console.error('Run `pnpm generate:playbooks` and commit the result.');
  process.exit(1);
} else {
  writeFileSync(TARGET, content);
  console.log(
    `generate-playbooks: wrote ${path.relative(ROOT, TARGET)} (${STRUCTURES.length} structures)`,
  );
}
