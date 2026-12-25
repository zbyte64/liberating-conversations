/**
 * Seeded randomness and the random LS string for the fuzzer: one 32-bit seed decides the
 * string, the room and every gesture, so a run is named by its seed and a failure can be rerun
 * from it. Shared by the browser fuzzer (`e2e/fuzz/walk.ts`) and the in-process property tests
 * in `packages/examples/test/`, so both exercise the same string generator.
 */
import {
  SHIPPED_BOARDS,
  STRUCTURES,
  TEMPLATES,
  buildTemplate,
  consumedArtifacts,
  defaultCarryOver,
  findStructure,
  findTemplate,
  parseLsString,
  toStringFile,
  type CarryOver,
  type LsString,
  type SideBoard,
  type StringFile,
  type StringStep,
} from '@libcon/structures';
import { planString, type LsStringPlan } from '@libcon/engine';

export class Rng {
  #state: number;

  constructor(seed: number) {
    this.#state = seed >>> 0;
  }

  /** Mulberry32: small, fast, and good enough to spread gestures over a page. */
  next(): number {
    this.#state = (this.#state + 0x6d2b79f5) >>> 0;
    let t = this.#state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  }

  /** An integer in `[min, max]`. */
  int(min: number, max: number): number {
    return min + Math.floor(this.next() * (max - min + 1));
  }

  chance(probability: number): boolean {
    return this.next() < probability;
  }

  pick<T>(items: readonly T[]): T {
    if (items.length === 0) throw new Error('pick from an empty list');
    return items[Math.floor(this.next() * items.length)] as T;
  }

  /** One of `items`, each with its own weight. */
  weighted<T>(items: readonly (readonly [T, number])[]): T {
    const total = items.reduce((sum, [, weight]) => sum + weight, 0);
    let roll = this.next() * total;
    for (const [item, weight] of items) {
      roll -= weight;
      if (roll < 0) return item;
    }
    return (items.at(-1) as readonly [T, number])[0];
  }

  shuffle<T>(items: readonly T[]): T[] {
    const out = [...items];
    for (let index = out.length - 1; index > 0; index -= 1) {
      const other = Math.floor(this.next() * (index + 1));
      [out[index], out[other]] = [out[other] as T, out[index] as T];
    }
    return out;
  }
}

/** A fresh seed for a run nobody asked to repeat. */
export function freshSeed(): number {
  return Math.floor(Math.random() * 4_294_967_296) >>> 0;
}

const WORDS = [
  'budget',
  'onboarding',
  'trust',
  'handoff',
  'roadmap',
  'customers',
  'silence',
  'deadline',
  'pilot',
  'risk',
  'coffee',
  'why',
  'because',
  'meetings',
  'ownership',
  'the',
  'and',
  'we',
  'should',
  'stop',
  'try',
  'more',
  'less',
];

/** Text that has broken text handling somewhere before: scripts, marks, markup, odd numbers. */
const STRANGE = [
  '🙂👍🏽',
  '👩‍👩‍👧‍👦 family',
  '漢字とかなのテスト',
  'مرحبا بالعالم',
  'שלום עולם',
  'Z̤͔ͧ̑̓ä͖̭̈̇lͮ̒ͫǧ̗͚̚o̙̔ͮ̇͐̇',
  '<script>alert(1)</script>',
  '<b>bold</b> & "double" \'single\'',
  '**markdown** _em_ `code` [link](x)',
  '${template} {{handlebars}} %s %d',
  'line one\nline two\n\nline four',
  '   leading and trailing   ',
  'NULL',
  'undefined',
  '0',
  '-1',
  '1e309',
  'a\u200bb',
  'https://example.com/?q=1&x=<y>',
  'Ω≈ç√∫˜µ≤≥÷',
  '😀'.repeat(30),
  'x',
];

/** Display names, including the awkward ones: duplicates, scripts, length, punctuation. */
const NAMES = [
  'Ada',
  'Bo',
  'Cy',
  'Dee',
  'Émile',
  '李雷',
  'محمد',
  "Zoë-Anne O'Neil",
  'A',
  'Ada',
  'A very long display name that keeps on going past any sensible label',
  '🙂',
];

export type TextShape = 'phrase' | 'strange' | 'long' | 'blank' | 'mixed';

/** Text a person might type, from ordinary to hostile. `nonBlank` keeps it to visible text. */
export function randomText(rng: Rng, options: { nonBlank?: boolean; max?: number } = {}): string {
  const shape = rng.weighted<TextShape>([
    ['phrase', 50],
    ['strange', 22],
    ['long', options.max === undefined ? 10 : 0],
    ['blank', options.nonBlank ? 0 : 8],
    ['mixed', 10],
  ]);
  const phrase = (): string =>
    Array.from({ length: rng.int(1, 8) }, () => rng.pick(WORDS)).join(' ');
  let text: string;
  switch (shape) {
    case 'phrase':
      text = phrase();
      break;
    case 'strange':
      text = rng.pick(STRANGE);
      break;
    case 'long': {
      const length = rng.int(200, 1500);
      let long = '';
      while (long.length < length) long += `${phrase()} `;
      text = long.slice(0, length);
      break;
    }
    case 'blank':
      text = rng.pick(['', ' ', '   ', '\t']);
      break;
    case 'mixed':
      text = `${phrase()} ${rng.pick(STRANGE)} ${phrase()}`;
      break;
  }
  if (options.nonBlank && text.trim() === '') text = phrase();
  const result = options.max === undefined ? text : [...text].slice(0, options.max).join('');
  // The fuzzer protects its marker notes by their text; a random field must never forge one.
  if (result.includes('KEEP ')) {
    throw new Error('randomText produced the note marker prefix “KEEP ”');
  }
  return result;
}

export function randomName(rng: Rng): string {
  return rng.pick(NAMES);
}

// --- The random LS string ---------------------------------------------------------------

/** The builder's stock text and limits, matching the web builder's draft defaults. */
const DEFAULT_TITLE = 'My LS string';
const DEFAULT_SUMMARY = 'A string to shape together.';
const DEFAULT_INVITATION = 'What do we want to make progress on?';
const FULL_DURATION = 1000;
const DURATION_MIN = 250;
const DURATION_MAX = 3000;
const MAX_ENTRIES = 12;
const DURATION_SCALES = [250, 300, 400, 500, 750, 1000] as const;

/** One gesture the browser fuzzer makes in the real builder. */
export type BuilderOp =
  | { readonly kind: 'template'; readonly templateId: string }
  | { readonly kind: 'remove'; readonly index: number }
  | { readonly kind: 'add'; readonly structureId: string }
  | { readonly kind: 'move'; readonly index: number; readonly direction: 'up' | 'down' }
  | { readonly kind: 'duration'; readonly index: number; readonly scale: number }
  | { readonly kind: 'invitation'; readonly index: number; readonly text: string }
  | { readonly kind: 'title'; readonly text: string };

/** A random string's builder script, the log a fuzz case records, and its final file. */
export interface RandomStringScript {
  readonly ops: readonly BuilderOp[];
  readonly log: readonly string[];
}

interface DraftEntryState {
  readonly structureId: string;
  readonly invitation?: string;
  readonly prompt?: string;
  readonly durationMs: number;
  readonly carryOver: readonly CarryOver[];
}

interface DraftState {
  readonly title: string;
  readonly summary: string;
  readonly invitation: string;
  readonly boards: readonly SideBoard[];
  readonly entries: readonly DraftEntryState[];
}

function copyBoard(board: SideBoard): SideBoard {
  return {
    ...board,
    ...(board.zones !== undefined ? { zones: board.zones.map((zone) => ({ ...zone })) } : {}),
  };
}

function emptyDraft(): DraftState {
  return {
    title: DEFAULT_TITLE,
    summary: DEFAULT_SUMMARY,
    invitation: DEFAULT_INVITATION,
    boards: SHIPPED_BOARDS.map(copyBoard),
    entries: [],
  };
}

/** The entries a template opens in the builder, copied from its built string. */
function templateEntries(templateId: string): DraftEntryState[] {
  const template = findTemplate(templateId);
  if (!template) throw new Error(`no template ${templateId}`);
  const built: LsString = buildTemplate(template);
  return built.steps.map((step) => ({
    structureId: step.structureId,
    durationMs: step.durationMs ?? FULL_DURATION,
    carryOver: step.carryOver.map((carry) => ({ ...carry })),
    ...(step.invitation !== undefined ? { invitation: step.invitation } : {}),
    ...(step.prompt !== undefined ? { prompt: step.prompt } : {}),
  }));
}

/** Every artifact id a structure collects, as the builder's carry-over repair reads them. */
function allArtifactIds(structureId: string): string[] {
  const structure = findStructure(structureId);
  if (!structure) return [];
  const ids = new Set<string>();
  for (const step of structure.steps) {
    for (const artifact of step.artifacts) {
      if (artifact.kind.kind === 'none' || artifact.kind.kind === 'votes') continue;
      ids.add(artifact.id);
    }
  }
  return [...ids];
}

/** The opening-step writable artifact ids a structure accepts carried cards into. */
function firstArtifactIds(structureId: string): string[] {
  const structure = findStructure(structureId);
  return structure ? consumedArtifacts(structure).map((artifact) => artifact.id) : [];
}

function carryPossible(
  entries: readonly DraftEntryState[],
  index: number,
  carry: CarryOver,
): boolean {
  const entry = entries[index];
  const previous = entries[index - 1];
  if (!entry || !previous) return false;
  return (
    allArtifactIds(previous.structureId).includes(carry.fromArtifact) &&
    firstArtifactIds(entry.structureId).includes(carry.toArtifact)
  );
}

function repairCarryOvers(entries: readonly DraftEntryState[]): DraftEntryState[] {
  return entries.map((entry, index) => {
    if (index === 0) {
      return entry.carryOver.length > 0 ? { ...entry, carryOver: [] } : entry;
    }
    if (entry.carryOver.length === 0) return entry;
    const valid = entry.carryOver.filter((carry) => carryPossible(entries, index, carry));
    if (valid.length > 0) return { ...entry, carryOver: valid };
    const previous = entries[index - 1];
    const suggestion =
      previous === undefined
        ? undefined
        : defaultCarryOver(previous.structureId, entry.structureId, undefined);
    return { ...entry, carryOver: suggestion ? [suggestion] : [] };
  });
}

function suggestCarryOvers(entries: readonly DraftEntryState[]): DraftEntryState[] {
  return entries.map((entry, index) => {
    if (entry.carryOver.length > 0 || index === 0) return entry;
    const previous = entries[index - 1];
    const suggestion =
      previous === undefined
        ? undefined
        : defaultCarryOver(previous.structureId, entry.structureId, undefined);
    return suggestion ? { ...entry, carryOver: [suggestion] } : entry;
  });
}

function applyBuilderOps(ops: readonly BuilderOp[]): DraftState {
  let draft = emptyDraft();
  for (const op of ops) {
    switch (op.kind) {
      case 'template': {
        const template = findTemplate(op.templateId);
        if (!template) throw new Error(`no template ${op.templateId}`);
        const built = buildTemplate(template);
        draft = {
          title: built.title,
          summary: built.summary,
          invitation: built.invitation,
          boards: (built.boards ?? SHIPPED_BOARDS).map(copyBoard),
          entries: templateEntries(op.templateId),
        };
        break;
      }
      case 'add': {
        if (draft.entries.length >= MAX_ENTRIES || !findStructure(op.structureId)) break;
        const entry: DraftEntryState = {
          structureId: op.structureId,
          durationMs: FULL_DURATION,
          carryOver: [],
        };
        draft = { ...draft, entries: suggestCarryOvers([...draft.entries, entry]) };
        break;
      }
      case 'remove': {
        if (op.index < 0 || op.index >= draft.entries.length) break;
        const entries = draft.entries.filter((_, position) => position !== op.index);
        draft = { ...draft, entries: repairCarryOvers(entries) };
        break;
      }
      case 'move': {
        if (op.index < 0 || op.index >= draft.entries.length) break;
        const target = op.direction === 'up' ? op.index - 1 : op.index + 1;
        if (target < 0 || target >= draft.entries.length) break;
        const entries = [...draft.entries];
        const [entry] = entries.splice(op.index, 1);
        if (entry) entries.splice(target, 0, entry);
        draft = { ...draft, entries: repairCarryOvers(entries) };
        break;
      }
      case 'duration': {
        const entry = draft.entries[op.index];
        if (!entry) break;
        const scale = Math.max(DURATION_MIN, Math.min(DURATION_MAX, Math.round(op.scale)));
        draft = {
          ...draft,
          entries: draft.entries.map((candidate, position) =>
            position === op.index ? { ...candidate, durationMs: scale } : candidate,
          ),
        };
        break;
      }
      case 'invitation': {
        const entry = draft.entries[op.index];
        if (!entry) break;
        const text = op.text.trim();
        draft = {
          ...draft,
          entries: draft.entries.map((candidate, position) => {
            if (position !== op.index) return candidate;
            const { invitation: _cleared, ...rest } = candidate;
            return text === '' ? rest : { ...rest, invitation: text };
          }),
        };
        break;
      }
      case 'title':
        draft = { ...draft, title: op.text };
        break;
    }
  }
  return draft;
}

/** Turn a builder script into the string file the builder exports. */
export function stringFileFromScript(script: RandomStringScript): StringFile {
  const draft = applyBuilderOps(script.ops);
  const steps: StringStep[] = draft.entries.map((entry) => ({
    structureId: entry.structureId,
    ...(entry.invitation !== undefined ? { invitation: entry.invitation } : {}),
    ...(entry.prompt !== undefined ? { prompt: entry.prompt } : {}),
    ...(entry.durationMs !== FULL_DURATION ? { durationMs: entry.durationMs } : {}),
    run: 'full' as const,
    carryOver: entry.carryOver.map((carry) => ({ ...carry })),
  }));
  const string = parseLsString({
    id: 'my-string',
    title: draft.title,
    summary: draft.summary,
    invitation: draft.invitation,
    ...(draft.boards.length > 0 ? { boards: draft.boards } : {}),
    steps,
  });
  return toStringFile(string);
}

/** The engine plan for a builder script (the resolved string plus its structure plans). */
export function stringPlanFromScript(script: RandomStringScript): LsStringPlan {
  const file = stringFileFromScript(script);
  return planString({
    ...file.string,
    structures: file.structures as unknown as LsStringPlan['structures'],
  });
}

/**
 * Pick a random string the way the browser fuzzer builds one in the real builder: maybe start
 * from a template, trim or grow to a random size, move a couple of entries, scale durations,
 * and maybe overtype an invitation and the title. The returned [`BuilderOp`] list is executed
 * by `walk.ts` against the builder UI and applied purely by {@link stringFileFromScript}, so
 * both the browser fuzzer and the fast property test consume the same generator.
 */
export function randomStringScript(
  rng: Rng,
  options: { readonly maxStructures?: number } = {},
): RandomStringScript {
  const maxStructures = Math.max(1, Math.min(MAX_ENTRIES, options.maxStructures ?? 3));
  const ops: BuilderOp[] = [];
  const log: string[] = [];
  let entries: DraftEntryState[] = [];

  if (rng.chance(0.35)) {
    const template = rng.pick(TEMPLATES);
    ops.push({ kind: 'template', templateId: template.id });
    log.push(`template “${template.title.split('\n')[0]}”`);
    entries = templateEntries(template.id);
  }
  const size = rng.int(1, maxStructures);
  while (entries.length > size) {
    const index = rng.int(0, entries.length - 1);
    const removed = entries[index]?.structureId ?? '?';
    ops.push({ kind: 'remove', index });
    log.push(`remove ${index + 1} (${removed})`);
    entries = entries.filter((_, position) => position !== index);
    entries = repairCarryOvers(entries);
  }
  while (entries.length < size) {
    const structure = rng.pick(STRUCTURES);
    ops.push({ kind: 'add', structureId: structure.id });
    log.push(`add ${structure.id}`);
    entries = suggestCarryOvers([
      ...entries,
      { structureId: structure.id, durationMs: FULL_DURATION, carryOver: [] },
    ]);
  }
  for (let moves = rng.int(0, 2); moves > 0; moves -= 1) {
    if (entries.length < 2) break;
    const index = rng.int(0, entries.length - 1);
    const direction = rng.pick(['up', 'down'] as const);
    const target = direction === 'up' ? index - 1 : index + 1;
    if (target < 0 || target >= entries.length) continue;
    ops.push({ kind: 'move', index, direction });
    log.push(`${direction === 'up' ? 'move-up' : 'move-down'} ${index + 1}`);
    const moved = [...entries];
    const [entry] = moved.splice(index, 1);
    if (entry) moved.splice(target, 0, entry);
    entries = repairCarryOvers(moved);
  }
  for (let index = 0; index < entries.length; index += 1) {
    if (rng.chance(0.85)) {
      const scale = rng.pick(DURATION_SCALES);
      ops.push({ kind: 'duration', index, scale });
      log.push(`duration ${index + 1} ${scale / 10}%`);
    }
    if (rng.chance(0.3)) {
      const invitation = randomText(rng, { nonBlank: true, max: 200 });
      ops.push({ kind: 'invitation', index, text: invitation });
      log.push(`invitation ${index + 1} ${JSON.stringify(invitation)}`);
    }
  }
  if (rng.chance(0.5)) {
    const title = randomText(rng, { nonBlank: true, max: 60 });
    ops.push({ kind: 'title', text: title });
    log.push(`title ${JSON.stringify(title)}`);
  }
  return { ops, log };
}
