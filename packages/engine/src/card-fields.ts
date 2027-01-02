/**
 * Every field of a card value (`Artifact`), declared once with how each layer treats it
 * (ADR 0085). `satisfies` over `keyof Artifact` makes a new field a compile error until it is
 * declared here, so no layer can silently drop, leak or forget it.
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
 * - `withheld`: what a withheld card's placeholder keeps for everyone but its author (ADR 0064
 *   §1, agent-peer's view): `keep`, `strip` or `empty`. A placeholder keeps the record marks
 *   (`decision`, `ledger`) so it stays protected, and strips `deleted` so setting a withheld
 *   card aside doesn't make it vanish.
 * - `view`: how card views (`NoteCardView`, `ArtifactView`) show it: `copy`, `object` (a
 *   one-level copy), `own` (the projection renames or derives it) or `none`.
 * - `board`: how a side-board note view (`BoardNoteView`) shows it, with the same values.
 * - `decision`: whether an agreed proposal hands it to its recorded decision (`copy`) or not
 *   (`none`): the Decisions board entry, the step's decision card and the consent state that
 *   carries it between them.
 * - `ledger`: how a kept board entry treats it (`ledger.ts`): `set` (text, author, time),
 *   `copy`, `person` (a peer id on the card, a person in the ledger), `record` (only from a
 *   consent decision or a ledger-carried record), `presence` (a copied snapshot), `mark` (a
 *   board mark: only `addressed` and `retired` are kept) or `none`.
 * - `commitment`: how an open commitment in the ledger treats it: `set` (text, author), `copy`
 *   or `none`. Helpers and time come from the commitment's own record.
 * - `readable`: whether a readable board line shows it as a tag (`tag`, in `readable.ts`),
 *   another way (`own`) or not at all (`none`).
 */
import type { Artifact } from './model.js';

export type CarryRule = 'set' | 'copy' | 'object' | 'list' | 'notes' | 'drop';
export type HiddenRule = 'keep' | 'blank' | 'empty';
export type WithheldRule = 'keep' | 'strip' | 'empty';
export type ViewRule = 'copy' | 'object' | 'own' | 'none';
export type DecisionRule = 'copy' | 'none';
export type LedgerRule = 'set' | 'copy' | 'person' | 'record' | 'presence' | 'mark' | 'none';
export type CommitmentRule = 'set' | 'copy' | 'none';
export type ReadableRule = 'tag' | 'own' | 'none';

export interface CardFieldRule {
  readonly carry: CarryRule;
  readonly hidden: HiddenRule;
  readonly withheld: WithheldRule;
  readonly view: ViewRule;
  readonly board: ViewRule;
  readonly decision: DecisionRule;
  readonly ledger: LedgerRule;
  readonly commitment: CommitmentRule;
  readonly readable: ReadableRule;
}

function rule<
  C extends CarryRule,
  H extends HiddenRule,
  W extends WithheldRule,
  V extends ViewRule,
  B extends ViewRule,
  D extends DecisionRule,
  L extends LedgerRule,
  M extends CommitmentRule,
  R extends ReadableRule,
>(
  carry: C,
  hidden: H,
  withheld: W,
  view: V,
  board: B,
  decision: D,
  ledger: L,
  commitment: M,
  readable: R,
) {
  return { carry, hidden, withheld, view, board, decision, ledger, commitment, readable } as const;
}

export const CARD_FIELDS = {
  // Columns: carry, hidden, withheld, view, board, decision, ledger, commitment, readable.
  stepId: rule('set', 'keep', 'keep', 'own', 'none', 'none', 'none', 'none', 'none'),
  artifactId: rule('set', 'keep', 'keep', 'own', 'none', 'none', 'none', 'none', 'none'),
  owner: rule('set', 'keep', 'keep', 'own', 'own', 'none', 'set', 'set', 'own'),
  scope: rule('set', 'keep', 'keep', 'none', 'none', 'none', 'none', 'none', 'none'),
  text: rule('set', 'empty', 'empty', 'own', 'own', 'none', 'set', 'set', 'own'),
  // Identity travels: the card is the same card at the next rung.
  noteId: rule('copy', 'keep', 'keep', 'own', 'own', 'none', 'none', 'none', 'none'),
  // The card it hangs on keeps its place in the chain across the rung.
  attachedTo: rule('copy', 'blank', 'strip', 'copy', 'none', 'none', 'none', 'none', 'none'),
  // Where it hung before that card was folded into another (ADR 0080).
  attachedFrom: rule('copy', 'blank', 'strip', 'none', 'none', 'none', 'none', 'none', 'none'),
  // The author's chosen ink travels with the card (ADR 0041); absent means their own.
  ink: rule('notes', 'blank', 'strip', 'copy', 'none', 'none', 'none', 'none', 'none'),
  // A reply keeps its parent only when the parent is carried to the same target artifact.
  replyTo: rule('notes', 'blank', 'strip', 'copy', 'none', 'none', 'none', 'none', 'none'),
  // Whom a card in a stack answers; views give that card's author with it.
  answers: rule('notes', 'blank', 'strip', 'own', 'none', 'none', 'none', 'none', 'none'),
  // A topic card's outcome and time box travel with the card (ADR 0053).
  outcome: rule('copy', 'blank', 'strip', 'copy', 'none', 'none', 'none', 'none', 'none'),
  timeBoxMinutes: rule('copy', 'blank', 'strip', 'copy', 'none', 'none', 'none', 'none', 'none'),
  // A slot card keeps its column across the rung (ADR 0035 §8).
  slot: rule('copy', 'blank', 'strip', 'copy', 'none', 'none', 'none', 'none', 'none'),
  // A commitment's by-when date travels with the promise (ADR 0035 §11); views call it dueDate.
  due: rule('copy', 'blank', 'keep', 'own', 'none', 'none', 'none', 'copy', 'none'),
  // A proposal's version, confirmation, review date, driver line and rule travel with it (ADR 0049).
  version: rule('copy', 'keep', 'keep', 'copy', 'none', 'none', 'none', 'none', 'none'),
  confirmedVersion: rule('copy', 'keep', 'keep', 'copy', 'none', 'none', 'none', 'none', 'none'),
  review: rule('copy', 'blank', 'strip', 'copy', 'copy', 'copy', 'copy', 'none', 'tag'),
  // A decision's review is set by its proposer, stamped when it is recorded.
  reviewBy: rule('copy', 'blank', 'strip', 'copy', 'copy', 'none', 'person', 'none', 'tag'),
  // Why a decision was made stays with it: on the board, in the ledger and in exports.
  driver: rule('copy', 'blank', 'strip', 'copy', 'copy', 'copy', 'copy', 'none', 'own'),
  // Who follows it up travels with the proposal and its decision (ADR 0079).
  followUp: rule('copy', 'blank', 'strip', 'copy', 'copy', 'copy', 'copy', 'none', 'tag'),
  // Board notes show the name of whoever took the follow-up (ADR 0079 §2).
  followUpBy: rule('copy', 'blank', 'strip', 'none', 'own', 'none', 'person', 'none', 'none'),
  // A card's source travels with its claim (ADR 0074 §1).
  source: rule('object', 'blank', 'strip', 'object', 'object', 'none', 'none', 'none', 'own'),
  // A decision keeps who was there when it was recorded (ADR 0081); it is computed then.
  presence: rule('copy', 'blank', 'strip', 'copy', 'copy', 'none', 'presence', 'none', 'own'),
  // So does what was raised on the way to it; the ledger carries the decision, not its debate.
  raised: rule('copy', 'blank', 'strip', 'copy', 'copy', 'none', 'none', 'none', 'own'),
  // Folded-in cards ride with the card they joined (ADR 0080); views name their authors.
  folded: rule('list', 'blank', 'strip', 'own', 'none', 'none', 'none', 'none', 'own'),
  // A rule, charter field or room rule is exported only from a decision (ADR 0063, 0071).
  rule: rule('copy', 'blank', 'strip', 'copy', 'copy', 'copy', 'record', 'none', 'none'),
  charter: rule('copy', 'blank', 'strip', 'copy', 'copy', 'copy', 'record', 'none', 'none'),
  roomRule: rule('copy', 'blank', 'strip', 'copy', 'copy', 'copy', 'record', 'none', 'none'),
  // What an agreed decision retires is acted on when it is recorded, not kept on it.
  retires: rule('list', 'blank', 'keep', 'none', 'none', 'none', 'none', 'none', 'none'),
  // A recorded decision keeps its provenance if copied.
  decision: rule('object', 'blank', 'keep', 'none', 'none', 'none', 'none', 'none', 'none'),
  agreedBy: rule('list', 'blank', 'keep', 'none', 'none', 'none', 'none', 'none', 'tag'),
  // A card brought up from an earlier rung still says where it came from.
  broughtFrom: rule('object', 'keep', 'keep', 'none', 'none', 'none', 'none', 'none', 'none'),
  // Proxy authorship travels with the value; views show the relayer's name.
  relayedBy: rule('copy', 'blank', 'strip', 'own', 'none', 'none', 'none', 'none', 'none'),
  bornStepId: rule('set', 'keep', 'keep', 'own', 'none', 'none', 'none', 'none', 'none'),
  pos: rule('object', 'keep', 'keep', 'object', 'none', 'none', 'none', 'none', 'none'),
  // A card's zone travels with it, like its place on the board (ADR 0040 §7).
  zone: rule('copy', 'keep', 'keep', 'copy', 'copy', 'none', 'copy', 'none', 'tag'),
  // A watcher's note keeps its watcher mark across rungs (ADR 0073 §3).
  watcher: rule('copy', 'keep', 'keep', 'none', 'none', 'none', 'none', 'none', 'none'),
  // Cross-kind ledger provenance travels with an imported card (ADR 0073 §6).
  provenance: rule('copy', 'blank', 'keep', 'none', 'none', 'none', 'copy', 'copy', 'tag'),
  // A withheld card stays withheld when it moves to the next rung (ADR 0064 §1).
  withheld: rule('object', 'keep', 'keep', 'own', 'own', 'none', 'none', 'none', 'none'),
  // A card's status, and the reason it carries, travel with it.
  status: rule('copy', 'blank', 'strip', 'copy', 'copy', 'none', 'mark', 'none', 'tag'),
  statusBy: rule('copy', 'blank', 'strip', 'copy', 'copy', 'none', 'person', 'none', 'own'),
  reason: rule('copy', 'blank', 'strip', 'copy', 'none', 'none', 'none', 'none', 'none'),
  held: rule('set', 'keep', 'keep', 'own', 'none', 'none', 'none', 'none', 'none'),
  updatedAt: rule('set', 'keep', 'keep', 'none', 'none', 'none', 'none', 'none', 'none'),
  reflection: rule('drop', 'keep', 'keep', 'own', 'none', 'none', 'none', 'none', 'none'),
  // Board notes show Keep only when it is set.
  kept: rule('drop', 'keep', 'keep', 'none', 'own', 'none', 'none', 'none', 'tag'),
  // Board notes show an imported entry as imported and credit its earlier author.
  ledger: rule('drop', 'blank', 'keep', 'none', 'own', 'none', 'none', 'none', 'tag'),
  deleted: rule('drop', 'keep', 'strip', 'none', 'none', 'none', 'none', 'none', 'none'),
  external: rule('drop', 'keep', 'keep', 'none', 'none', 'none', 'none', 'none', 'none'),
  entry: rule('drop', 'keep', 'keep', 'none', 'none', 'none', 'none', 'none', 'none'),
} as const satisfies { readonly [K in keyof Artifact]-?: CardFieldRule };

type CardField = keyof typeof CARD_FIELDS;

/** The fields whose `layer` rule is one of `values`. */
type FieldsWhere<Layer extends keyof CardFieldRule, Values> = {
  [K in CardField]: (typeof CARD_FIELDS)[K][Layer] extends Values ? K : never;
}[CardField];

/** Fields carry computes rather than copies. */
export type CarrySetField = FieldsWhere<'carry', 'set'>;
/** Fields card views show under their own name. */
export type ViewField = FieldsWhere<'view', 'copy' | 'object'>;
/** Fields side-board note views show under their own name. */
export type BoardField = FieldsWhere<'board', 'copy' | 'object'>;
/** Fields an agreed proposal hands to its recorded decision. */
export type DecisionField = FieldsWhere<'decision', 'copy'>;
/** Fields a kept ledger entry carries beside its text, author and time. */
export type LedgerField = FieldsWhere<'ledger', 'copy' | 'person' | 'record' | 'presence' | 'mark'>;
/** Fields an open ledger commitment carries beside its text, author, helpers and time. */
export type CommitmentField = FieldsWhere<'commitment', 'copy'>;
/** Fields a readable board line shows as a tag. */
export type ReadableTagField = FieldsWhere<'readable', 'tag'>;

const FIELDS = Object.keys(CARD_FIELDS) as readonly CardField[];

function fieldsWhere<Layer extends keyof CardFieldRule>(
  layer: Layer,
  ...values: readonly CardFieldRule[Layer][]
): readonly CardField[] {
  return FIELDS.filter((field) => values.includes(CARD_FIELDS[field][layer]));
}

const BLANKED = fieldsWhere('hidden', 'blank');
const EMPTIED = fieldsWhere('hidden', 'empty');
const STRIPPED = fieldsWhere('withheld', 'strip');
const WITHHELD_EMPTIED = fieldsWhere('withheld', 'empty');
const VIEWED = fieldsWhere('view', 'copy', 'object');
const BOARD_SHOWN = fieldsWhere('board', 'copy', 'object');
const DECIDED = fieldsWhere('decision', 'copy');
const COMMITTED = fieldsWhere('commitment', 'copy');

function copyEntry(entry: unknown): unknown {
  return typeof entry === 'object' && entry !== null ? { ...entry } : entry;
}

/**
 * The card `source` becomes when it is carried: the `set` fields from `computed`, every other
 * field by its `carry` rule, in registry order (exports pin the key order). `notes` says
 * whether the target artifact is a notes artifact (the `notes` rule).
 */
export function carriedCard(
  source: Artifact,
  computed: { readonly [K in CarrySetField]?: Artifact[K] },
  notes: boolean,
): Artifact {
  const set = computed as Readonly<Record<string, unknown>>;
  const card: Record<string, unknown> = {};
  for (const field of FIELDS) {
    const carry: CarryRule = CARD_FIELDS[field].carry;
    if (carry === 'drop') continue;
    const value: unknown = carry === 'set' ? set[field] : source[field];
    if (value === undefined) continue;
    switch (carry) {
      case 'notes':
        if (notes) card[field] = value;
        break;
      case 'object':
        card[field] = { ...(value as object) };
        break;
      case 'list':
        card[field] = (value as readonly unknown[]).map(copyEntry);
        break;
      default:
        card[field] = value;
    }
  }
  return card as unknown as Artifact;
}

function without(
  artifact: Artifact,
  removed: readonly CardField[],
  emptied: readonly CardField[],
): Artifact {
  const copy: Record<string, unknown> = { ...artifact };
  for (const field of removed) delete copy[field];
  for (const field of emptied) copy[field] = '';
  return copy as unknown as Artifact;
}

/**
 * A value a viewer may not read, kept only for its identity: the words go, and so does
 * everything the author wrote beside them (ink, reply and hang targets, slot, status marks,
 * proposal fields, source) and the relay stamp that names who carried it. Its place on the
 * board (`pos`, `zone`), its held/withheld/deleted flags and its key stay, so the reducer
 * folds it and a placeholder can stand where the card is.
 */
export function hiddenCard(artifact: Artifact): Artifact {
  return without(artifact, BLANKED, EMPTIED);
}

/**
 * A withheld card as everyone but its author sees it (ADR 0064 §1): a placeholder with no
 * words, name marks or ink, still standing where the card is.
 */
export function withheldPlaceholder(artifact: Artifact): Artifact {
  return without(artifact, STRIPPED, WITHHELD_EMPTIED);
}

/** The defined `fields` of `value`, objects copied one level, in registry order. */
function pick(value: Partial<Artifact>, fields: readonly CardField[]): Record<string, unknown> {
  const picked: Record<string, unknown> = {};
  for (const field of fields) {
    const shown: unknown = value[field];
    if (shown === undefined) continue;
    picked[field] =
      typeof shown === 'object' && shown !== null && !Array.isArray(shown) ? { ...shown } : shown;
  }
  return picked;
}

/** The fields card views show under their own name, by their `view` rule. */
export function viewFieldsOf(value: Artifact): { readonly [K in ViewField]?: Artifact[K] } {
  return pick(value, VIEWED) as { readonly [K in ViewField]?: Artifact[K] };
}

/** The fields side-board note views show under their own name, by their `board` rule. */
export function boardFieldsOf(value: Artifact): { readonly [K in BoardField]?: Artifact[K] } {
  return pick(value, BOARD_SHOWN) as { readonly [K in BoardField]?: Artifact[K] };
}

/** The fields an agreed proposal hands to its recorded decision (`decision: 'copy'`). */
export function decisionFieldsOf(
  value: Pick<Artifact, DecisionField>,
): Pick<Artifact, DecisionField> {
  return pick(value, DECIDED) as Pick<Artifact, DecisionField>;
}

/** The fields an open ledger commitment carries (`commitment: 'copy'`). */
export function commitmentFieldsOf(
  value: Pick<Artifact, CommitmentField>,
): Pick<Artifact, CommitmentField> {
  return pick(value, COMMITTED) as Pick<Artifact, CommitmentField>;
}
