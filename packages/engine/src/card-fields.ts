/**
 * Every field of a card value (`Artifact`), declared once with how each layer treats it
 * (ADR 0085). `satisfies` over `keyof Artifact` makes a new field a compile error until it is
 * declared here, so carry and privacy can't silently drop or leak it.
 *
 * - `carry`: what happens when the card moves to the next rung or structure (`carry.ts`):
 *   - `set`: carry computes it (identity, owner, text, place in the chain of rungs, held);
 *   - `copy`: the value travels as is;
 *   - `object`: a one-level copy travels (`{ ...value }`);
 *   - `list`: a copy of the list travels, each object entry copied one level;
 *   - `notes`: travels as is, onto a notes artifact only;
 *   - `drop`: stays behind.
 * - `hidden`: what a viewer who may not read the card keeps of it (`privacy.ts`):
 *   - `keep`: the field stays, so the card keeps its identity and place;
 *   - `blank`: the field goes with the words;
 *   - `empty`: the field stays as an empty string (the text).
 */
import type { Artifact } from './model.js';

export type CarryRule = 'set' | 'copy' | 'object' | 'list' | 'notes' | 'drop';
export type HiddenRule = 'keep' | 'blank' | 'empty';

export interface CardFieldRule {
  readonly carry: CarryRule;
  readonly hidden: HiddenRule;
}

export const CARD_FIELDS = {
  stepId: { carry: 'set', hidden: 'keep' },
  artifactId: { carry: 'set', hidden: 'keep' },
  owner: { carry: 'set', hidden: 'keep' },
  scope: { carry: 'set', hidden: 'keep' },
  text: { carry: 'set', hidden: 'empty' },
  // Identity travels: the card is the same card at the next rung.
  noteId: { carry: 'copy', hidden: 'keep' },
  // The card it hangs on keeps its place in the chain across the rung.
  attachedTo: { carry: 'copy', hidden: 'blank' },
  // The author's chosen ink travels with the card (ADR 0041); absent means their own.
  ink: { carry: 'notes', hidden: 'blank' },
  // A reply keeps its parent only when the parent is carried to the same target artifact.
  replyTo: { carry: 'notes', hidden: 'blank' },
  // A topic card's outcome and time box travel with the card (ADR 0053).
  outcome: { carry: 'copy', hidden: 'blank' },
  timeBoxMinutes: { carry: 'copy', hidden: 'blank' },
  // A slot card keeps its column across the rung (ADR 0035 §8).
  slot: { carry: 'copy', hidden: 'blank' },
  // A commitment's by-when date travels with the promise (ADR 0035 §11).
  due: { carry: 'copy', hidden: 'blank' },
  // A proposal's version, confirmation, review date, driver line and rule travel with it (ADR 0049).
  version: { carry: 'copy', hidden: 'keep' },
  confirmedVersion: { carry: 'copy', hidden: 'keep' },
  review: { carry: 'copy', hidden: 'blank' },
  reviewBy: { carry: 'copy', hidden: 'blank' },
  driver: { carry: 'copy', hidden: 'blank' },
  // Who follows it up travels with the proposal and its decision (ADR 0079).
  followUp: { carry: 'copy', hidden: 'blank' },
  followUpBy: { carry: 'copy', hidden: 'blank' },
  // A card's source travels with its claim (ADR 0074 §1).
  source: { carry: 'object', hidden: 'blank' },
  // A decision keeps who was there when it was recorded (ADR 0081).
  presence: { carry: 'copy', hidden: 'blank' },
  // Folded-in cards ride with the card they joined (ADR 0080).
  folded: { carry: 'list', hidden: 'blank' },
  rule: { carry: 'copy', hidden: 'blank' },
  // A charter or room-rule proposal keeps the field it would set (ADR 0071 §1).
  charter: { carry: 'copy', hidden: 'blank' },
  roomRule: { carry: 'copy', hidden: 'blank' },
  retires: { carry: 'list', hidden: 'blank' },
  // A recorded decision keeps its provenance if copied.
  decision: { carry: 'object', hidden: 'blank' },
  agreedBy: { carry: 'list', hidden: 'blank' },
  // A card brought up from an earlier rung still says where it came from.
  broughtFrom: { carry: 'object', hidden: 'keep' },
  // Proxy authorship travels with the value: the card is still the person's, relayed by the same peer.
  relayedBy: { carry: 'copy', hidden: 'blank' },
  bornStepId: { carry: 'set', hidden: 'keep' },
  pos: { carry: 'object', hidden: 'keep' },
  // A card's zone travels with it, like its place on the board (ADR 0040 §7).
  zone: { carry: 'copy', hidden: 'keep' },
  // A watcher's note keeps its watcher mark across rungs (ADR 0073 §3).
  watcher: { carry: 'copy', hidden: 'keep' },
  // Cross-kind ledger provenance travels with an imported card (ADR 0073 §6).
  provenance: { carry: 'copy', hidden: 'blank' },
  // A withheld card stays withheld when it moves to the next rung (ADR 0064 §1).
  withheld: { carry: 'object', hidden: 'keep' },
  // A card's status, and the reason it carries, travel with it.
  status: { carry: 'copy', hidden: 'blank' },
  statusBy: { carry: 'copy', hidden: 'blank' },
  reason: { carry: 'copy', hidden: 'blank' },
  held: { carry: 'set', hidden: 'keep' },
  updatedAt: { carry: 'set', hidden: 'keep' },
  reflection: { carry: 'drop', hidden: 'keep' },
  kept: { carry: 'drop', hidden: 'keep' },
  ledger: { carry: 'drop', hidden: 'blank' },
  deleted: { carry: 'drop', hidden: 'keep' },
  external: { carry: 'drop', hidden: 'keep' },
  entry: { carry: 'drop', hidden: 'keep' },
} as const satisfies { readonly [K in keyof Artifact]-?: CardFieldRule };

type CardField = keyof typeof CARD_FIELDS;

const FIELDS = Object.keys(CARD_FIELDS) as readonly CardField[];

/** The fields `copyCarriedFields` moves, in declaration order. */
const CARRIED = FIELDS.filter((field) => {
  const rule: CarryRule = CARD_FIELDS[field].carry;
  return rule !== 'set' && rule !== 'drop';
});

/** The fields a hidden copy leaves out. */
const BLANKED = FIELDS.filter((field) => CARD_FIELDS[field].hidden === 'blank');

/** The fields a hidden copy keeps as an empty string. */
const EMPTIED = FIELDS.filter((field) => CARD_FIELDS[field].hidden === 'empty');

function copyEntry(entry: unknown): unknown {
  return typeof entry === 'object' && entry !== null ? { ...entry } : entry;
}

/**
 * Copy onto `target` every field of `source` that travels with a carried card. `notes` says
 * whether the target artifact is a notes artifact (the `notes` rule).
 */
export function copyCarriedFields(
  source: Artifact,
  target: Record<string, unknown>,
  notes: boolean,
): void {
  for (const field of CARRIED) {
    const value: unknown = source[field];
    if (value === undefined) continue;
    switch (CARD_FIELDS[field].carry as CarryRule) {
      case 'notes':
        if (notes) target[field] = value;
        break;
      case 'object':
        target[field] = { ...(value as object) };
        break;
      case 'list':
        target[field] = (value as readonly unknown[]).map(copyEntry);
        break;
      default:
        target[field] = value;
    }
  }
}

/**
 * A value a viewer may not read, kept only for its identity: the words go, and so does
 * everything the author wrote beside them (ink, reply and hang targets, slot, status marks,
 * proposal fields, source) and the relay stamp that names who carried it. Its place on the
 * board (`pos`, `zone`), its held/withheld/deleted flags and its key stay, so the reducer
 * folds it and a placeholder can stand where the card is.
 */
export function hiddenCard(artifact: Artifact): Artifact {
  const copy: Record<string, unknown> = { ...artifact };
  for (const field of BLANKED) delete copy[field];
  for (const field of EMPTIED) copy[field] = '';
  return copy as unknown as Artifact;
}
