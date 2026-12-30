/**
 * Carrying artifact values from one step (or cohort node) into the next. Pure: everything it
 * reads is passed in, so both the command path and the reducer can use it.
 */
import { artifactHeldIn } from './assembly.js';
import type { Artifact, ArtifactPlan, CarryOver, StepPlan } from './model.js';
import { BOARD_STEP_ID } from './model.js';

/**
 * The artifacts a step starts with. Three sources, all structure-agnostic:
 *
 * 1. **the step's own earlier value** — an artifact id the step declares that already exists
 *    starts from what was written. For `notes` and `links` that is **every card** the session
 *    holds under the id (a board that follows its authors across steps); for other kinds it is the latest
 *    value per owner, so a list started in one step continues in another without losing work;
 * 2. **the previous step's carried value** — the same id with `carry: own`/`group`;
 * 3. **the string's carry-overs** — an entry moves `fromArtifact` of the previous entry into
 *    `toArtifact` of this one, each person's (`own`) or each group's (`group`).
 *
 * A carried note keeps its identity, place and provenance (`noteId`, `pos`, `bornStepId`),
 * so the board can animate the same card into the wider group instead of re-typing it.
 * Config objects (`votes`) are not copied: their value is per-voter and starts empty.
 */
export function carryArtifacts(
  step: StepPlan,
  previous: readonly Artifact[],
  carryOver: readonly CarryOver[],
  stringIndex: number,
  outputs: readonly Artifact[] = [],
  structureStepIds?: ReadonlySet<string>,
  /**
   * False when `previous` is the structure before this one (the first step of a new entry): its
   * values reach this structure only through the string's carry-overs, never because a step id
   * or an artifact id happens to repeat (Ecocycle's `actions` is not STAR's `actions`).
   */
  previousIsThisStructure = true,
  /**
   * Old group ids remapped to the group of the new step with the same members, so a
   * group-scoped value stays its group's after the step changes (ADR 0035 §2, §14).
   */
  groupOwners?: ReadonlyMap<string, string>,
  /** The steps of the running structure, so a `reveal: 'never'` declaration travels with its value. */
  sourceSteps?: readonly StepPlan[],
  /** The room kind (ADR 0073 §2): an assembly's choice steps default to held. */
  assembly?: 'agents',
): Artifact[] {
  const carried: Artifact[] = [];
  const own = previousIsThisStructure ? previous : [];
  // The session record of this entry only: another entry's values stay in its own record.
  const ownOutputs = outputs.filter(
    (value) => value.entry === undefined || value.entry === stringIndex,
  );
  // A string carry-over reads the previous entry's whole record (its newest copy per card)
  // plus the last step's live values, so a source from an earlier step of that structure is
  // not silently empty.
  const previousEntry = stringIndex - 1;
  const carrySources =
    carryOver.length === 0
      ? []
      : newestCopies([
          ...previous,
          ...outputs.filter(
            (value) =>
              value.entry === previousEntry &&
              value.stepId !== BOARD_STEP_ID &&
              value.deleted !== true,
          ),
        ]);
  const seen = new Set<string>();
  const push = (source: Artifact, declared: ArtifactPlan, scope: Artifact['scope']): void => {
    // A slotted notes artifact takes only cards that fill one of its slots (ADR 0035 §8):
    // slotless cards from a plain notes board never land in a column.
    if (declared.kind === 'notes' && declared.slots !== undefined) {
      const slot = source.slot;
      if (slot === undefined || !declared.slots.some((candidate) => candidate.id === slot)) return;
    }
    const declaredId = declared.id;
    const sourceDeclared =
      sourceSteps
        ?.find((candidate) => candidate.id === source.stepId)
        ?.artifacts.find((artifact) => artifact.id === source.artifactId) ??
      step.artifacts.find((artifact) => artifact.id === source.artifactId);
    const alwaysPrivate = sourceDeclared?.reveal === 'never' || declared.reveal === 'never';
    const carriedScope = source.scope === 'participant' ? 'participant' : scope;
    const owner =
      carriedScope === 'group' ? (groupOwners?.get(source.owner) ?? source.owner) : source.owner;
    const key = `${declaredId}\u0000${owner}\u0000${source.noteId ?? ''}`;
    if (seen.has(key)) return;
    seen.add(key);
    carried.push({
      stepId: step.id,
      artifactId: declaredId,
      owner,
      scope: carriedScope,
      text: source.text,
      // Identity travels: the card is the same card at the next rung.
      ...(source.noteId !== undefined ? { noteId: source.noteId } : {}),
      // The card it hangs on keeps its place in the chain across the rung.
      ...(source.attachedTo !== undefined ? { attachedTo: source.attachedTo } : {}),
      // The author's chosen ink travels with the card (ADR 0041); absent means their own.
      ...(declared.kind === 'notes' && source.ink !== undefined ? { ink: source.ink } : {}),
      // A reply keeps its parent only when the parent is carried to the same target artifact.
      ...(declared.kind === 'notes' && source.replyTo !== undefined
        ? { replyTo: source.replyTo }
        : {}),
      // A topic card's outcome and time box travel with the card (ADR 0053).
      ...(source.outcome !== undefined ? { outcome: source.outcome } : {}),
      ...(source.timeBoxMinutes !== undefined ? { timeBoxMinutes: source.timeBoxMinutes } : {}),
      // A slot card keeps its column across the rung (ADR 0035 §8).
      ...(source.slot !== undefined ? { slot: source.slot } : {}),
      // A commitment's by-when date travels with the promise (ADR 0035 §11).
      ...(source.due !== undefined ? { due: source.due } : {}),
      // A proposal card's version, confirmation, review date, driver line and rule travel with
      // it (ADR 0049); a recorded decision keeps its provenance if copied.
      ...(source.version !== undefined ? { version: source.version } : {}),
      ...(source.confirmedVersion !== undefined
        ? { confirmedVersion: source.confirmedVersion }
        : {}),
      ...(source.review !== undefined ? { review: source.review } : {}),
      ...(source.reviewBy !== undefined ? { reviewBy: source.reviewBy } : {}),
      ...(source.driver !== undefined ? { driver: source.driver } : {}),
      // Who follows it up travels with the proposal and its decision (ADR 0079).
      ...(source.followUp !== undefined ? { followUp: source.followUp } : {}),
      ...(source.followUpBy !== undefined ? { followUpBy: source.followUpBy } : {}),
      // A card's source travels with its claim (ADR 0074 §1).
      ...(source.source !== undefined ? { source: { ...source.source } } : {}),
      // A decision keeps who was there when it was recorded (ADR 0081).
      ...(source.presence !== undefined ? { presence: source.presence } : {}),
      // Folded-in cards ride with the card they joined (ADR 0080).
      ...(source.folded !== undefined
        ? { folded: source.folded.map((entry) => ({ ...entry })) }
        : {}),
      ...(source.rule !== undefined ? { rule: source.rule } : {}),
      // A charter or room-rule proposal keeps the field it would set (ADR 0071 §1).
      ...(source.charter !== undefined ? { charter: source.charter } : {}),
      ...(source.roomRule !== undefined ? { roomRule: source.roomRule } : {}),
      ...(source.retires !== undefined
        ? { retires: source.retires.map((target) => ({ ...target })) }
        : {}),
      ...(source.decision !== undefined ? { decision: { ...source.decision } } : {}),
      ...(source.agreedBy !== undefined ? { agreedBy: [...source.agreedBy] } : {}),
      // A card brought up from an earlier rung still says where it came from.
      ...(source.broughtFrom !== undefined ? { broughtFrom: { ...source.broughtFrom } } : {}),
      // Proxy authorship travels with the value: the card is still the person's, relayed by the same peer.
      ...(source.relayedBy !== undefined ? { relayedBy: source.relayedBy } : {}),
      bornStepId: source.bornStepId ?? source.stepId,
      ...(source.pos !== undefined ? { pos: { ...source.pos } } : {}),
      // A card's zone travels with it, like its place on the board (ADR 0040 §7).
      ...(source.zone !== undefined ? { zone: source.zone } : {}),
      // A watcher's note keeps its watcher mark across rungs (ADR 0073 §3).
      ...(source.watcher === true ? { watcher: true as const } : {}),
      // Cross-kind ledger provenance travels with an imported card (ADR 0073 §6).
      ...(source.provenance !== undefined ? { provenance: source.provenance } : {}),
      // A withheld card stays withheld when it moves to the next rung (ADR 0064 §1).
      ...(source.withheld !== undefined ? { withheld: { ...source.withheld } } : {}),
      // A card's status, and the reason it carries, travel with it.
      ...(source.status !== undefined ? { status: source.status } : {}),
      ...(source.statusBy !== undefined ? { statusBy: source.statusBy } : {}),
      ...(source.reason !== undefined ? { reason: source.reason } : {}),
      // A value still held stays held while the step it moves into declares that artifact held:
      // that is the step the facilitator releases in. Carried into a step that does not hold
      // it, the value is shared (nothing there could release it). An author-only artifact
      // (`reveal: 'never'`) is always private to its author, wherever it travels.
      ...(source.held === true && (alwaysPrivate || artifactHeldIn({ assembly }, declared))
        ? { held: true }
        : {}),
      updatedAt: source.updatedAt,
    });
  };
  for (const declared of step.artifacts) {
    if (declared.kind === 'votes' || declared.carry === 'none') continue;
    if (declared.kind === 'notes' || declared.kind === 'links') {
      // 1 — a notes board (or a links map) is every card of the running structure written under the id, in
      // the order the session produced them. The current step's values shadow older copies
      // of the same card (an edit made after the last carry), so a round never loses what
      // was just written. Another structure's cards stay in that structure's record. A card is
      // its note id: a group card's owner changes when the groups re-form, so an older copy
      // under the previous group's owner is the same card, not a second one.
      const cards = new Map<string, Artifact>();
      for (const value of [...ownOutputs, ...own]) {
        if (value.artifactId !== declared.id || value.noteId === undefined) continue;
        if (value.deleted === true) continue;
        // String-level board notes are never carried into a step or structure.
        if (value.stepId === BOARD_STEP_ID) continue;
        if (structureStepIds && !structureStepIds.has(value.stepId)) continue;
        cards.set(value.noteId, value);
      }
      for (const card of cards.values()) {
        // A card torn off anywhere in the structure stays off every board.
        if (card.deleted === true) continue;
        // A status filter (`carryStatus`) carries only the cards marked with a listed status.
        if (declared.carryStatus !== undefined) {
          if (card.status === undefined || !declared.carryStatus.includes(card.status)) continue;
        }
        // A drop filter (`dropStatus`) carries every card except those marked with a listed status.
        if (declared.dropStatus !== undefined && card.status !== undefined) {
          if (declared.dropStatus.includes(card.status)) continue;
        }
        push(card, declared, declared.scope);
      }
    } else {
      // 1 — the step declares an id that already exists: it starts from the latest value per
      // owner, so a structure can reopen a list in a later step without losing it.
      for (const artifact of latestOf(own, declared.id)) {
        push(artifact, declared, declared.scope);
      }
    }
    // 2 — the string's carry-overs move one artifact id into another across entries. The
    // source is the previous entry's whole record (its newest copy per card), so a carry-over
    // from an earlier step of that structure is not silently empty (FlowContent C11).
    // A held submission nobody released is still its author's: it does not travel to the next
    // structure (the next step has no way to release it there).
    for (const carry of carryOver) {
      if (carry.toArtifact !== declared.id) continue;
      for (const artifact of carrySources) {
        if (artifact.artifactId !== carry.fromArtifact) continue;
        if (artifact.stepId === BOARD_STEP_ID) continue;
        if (artifact.held === true) continue;
        if (carry.scope === 'own' && artifact.scope !== 'participant') continue;
        push(artifact, declared, carry.scope === 'group' ? 'group' : declared.scope);
      }
    }
  }
  // A reply stacks only under a parent that reached the same target artifact; a parent that was
  // filtered out, deleted or carried elsewhere leaves the reply as a root.
  const carriedNotes = new Set(
    carried.flatMap((value) =>
      value.noteId !== undefined ? [`${value.artifactId}\u0000${value.noteId}`] : [],
    ),
  );
  return carried.map((value) => {
    if (value.replyTo === undefined) return value;
    if (carriedNotes.has(`${value.artifactId}\u0000${value.replyTo}`)) return value;
    const { replyTo: _replyTo, ...rest } = value;
    return rest;
  });
}

/** The newest copy of each value: one per card (`noteId`) or one per owner for other kinds. */
function newestCopies(values: readonly Artifact[]): Artifact[] {
  const newest = new Map<string, Artifact>();
  for (const value of values) {
    const key = `${value.artifactId}\u0000${value.owner}\u0000${value.noteId ?? ''}`;
    const current = newest.get(key);
    if (current === undefined || value.updatedAt >= current.updatedAt) newest.set(key, value);
  }
  return [...newest.values()];
}

/** The newest value of one artifact id per owner, in first-seen order. */
function latestOf(previous: readonly Artifact[], artifactId: string): Artifact[] {
  const newest = new Map<string, Artifact>();
  for (const artifact of previous) {
    if (artifact.artifactId !== artifactId) continue;
    if (artifact.stepId === BOARD_STEP_ID) continue;
    const current = newest.get(artifact.owner);
    if (!current || artifact.updatedAt >= current.updatedAt) newest.set(artifact.owner, artifact);
  }
  return [...newest.values()];
}
