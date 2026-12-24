/**
 * Seeded randomness for the LS-string fuzzer: one 32-bit seed decides the string, the room and
 * every gesture, so a run is named by its seed and a failure can be rerun from it.
 */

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
