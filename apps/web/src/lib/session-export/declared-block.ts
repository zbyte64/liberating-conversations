/**
 * One declared artifact of one step as Markdown bullets, plus the assembled sentence a slotted
 * statement adds once on its last step.
 */
import {
  bundlesOf,
  linesOf,
  ownerLabel,
  type Artifact,
  type ArtifactPlan,
  type SessionState,
  type StepPlan,
  type StructurePlan,
} from '@libcon/engine';
import { assembleStatement, slotDotCounts, type StatementCardInput } from '@libcon/agent-peer';

import { sourceMarkdownLine } from '../notes/card-source.js';
import {
  chainBullets,
  lastDeclaration,
  reachedStep,
  slottedCards,
  zoneLabelsFor,
} from './values.js';

/** The assembled sentence of a slotted statement, emitted once under the structure's last step. */
function assembledStatement(
  state: SessionState,
  structure: StructurePlan,
  entryIndex: number,
  stepIndex: number,
  declared: ArtifactPlan,
  instance: readonly Artifact[],
): string | undefined {
  if (
    declared.kind !== 'notes' ||
    declared.slots === undefined ||
    declared.slots.length === 0 ||
    declared.sentence === undefined ||
    !lastDeclaration(structure, stepIndex, declared.id) ||
    !reachedStep(state, entryIndex, structure, stepIndex)
  ) {
    return undefined;
  }
  const cards = slottedCards(structure, declared, instance);
  const dots = slotDotCounts(structure.steps, declared.id, instance);
  const inputs: StatementCardInput[] = cards.flatMap((card) => {
    if (card.noteId === undefined || card.slot === undefined) return [];
    return [
      {
        artifactId: declared.id,
        noteId: card.noteId,
        owner: card.owner,
        ownerName: ownerLabel(state, card.owner),
        text: card.text,
        slot: card.slot,
        dots: dots.get(card.noteId) ?? 0,
      },
    ];
  });
  if (inputs.length === 0) return undefined;
  const sentence = assembleStatement(declared.sentence, declared.slots, inputs).sentence;
  return `#### Assembled statement\n\n${sentence}`;
}

/**
 * One declared artifact of one step, as Markdown bullets under its heading; none when nothing
 * live was recorded. `instance` is the structure instance's values, so a card reads its text.
 * A slotted statement adds its assembled sentence before the cards, once, on its last step.
 */
export function declaredBlock(
  state: SessionState,
  structure: StructurePlan,
  entryIndex: number,
  stepIndex: number,
  instance: readonly Artifact[],
  outputs: readonly Artifact[],
  step: StepPlan,
  declared: ArtifactPlan,
  values: readonly Artifact[],
): string | undefined {
  const statement = assembledStatement(state, structure, entryIndex, stepIndex, declared, instance);
  // A reply (ADR 0041) follows the card it answers, one level in; an orphan stays a root.
  const shown = new Set(values.map((value) => value.noteId));
  const isReply = (value: Artifact): boolean =>
    value.replyTo !== undefined && shown.has(value.replyTo);
  const ordered = values.flatMap((value) =>
    isReply(value)
      ? []
      : [value, ...values.filter((reply) => isReply(reply) && reply.replyTo === value.noteId)],
  );
  const bullets =
    declared.kind === 'votes' ||
    declared.kind === 'score' ||
    (declared.kind === 'choice' && declared.consent === true)
      ? linesOf(state, declared, values, instance, step.artifacts, outputs).map(
          (line) => `- ${line}`,
        )
      : declared.kind === 'notes' && declared.attachTo === declared.id
        ? chainBullets(state, structure, stepIndex, declared, instance, values)
        : ordered.flatMap((value) => {
            const who = ownerLabel(state, value.owner);
            const indent = isReply(value) ? '  ' : '';
            const relayed =
              value.relayedBy === undefined
                ? ''
                : ` (relayed by ${ownerLabel(state, value.relayedBy)})`;
            const zones = declared.kind === 'notes' ? zoneLabelsFor(step, declared, value) : [];
            const suffix = zones.length > 0 ? ` — ${zones.join(', ')}` : '';
            const lines = linesOf(state, declared, [value], instance, step.artifacts, outputs).map(
              (line) => `${line}${suffix}`,
            );
            if (declared.kind === 'list') {
              return lines.length === 0
                ? []
                : [`- ${who}${relayed}:`, ...lines.map((item, i) => `  ${i + 1}. ${item}`)];
            }
            const sourceLine =
              declared.kind === 'notes' ? sourceMarkdownLine(value.source, `${indent}  `) : null;
            return lines.flatMap((line, index) => [
              `${indent}- ${who}${relayed}: ${line}`,
              ...(index === lines.length - 1 && sourceLine !== null ? [sourceLine] : []),
            ]);
          });
  // A links artifact with a wholes zone exports as one heading per bundle (ADR 0074 §2):
  // each heading is the whole's text, listing its live visible parts and their sources.
  if (declared.kind === 'links' && declared.wholes !== undefined) {
    const newest = new Map<string, Artifact>();
    for (const value of [...instance, ...outputs]) {
      if (value.artifactId !== declared.between || value.noteId === undefined) continue;
      const previous = newest.get(value.noteId);
      if (previous === undefined || value.updatedAt >= previous.updatedAt) {
        newest.set(value.noteId, value);
      }
    }
    const liveCards = [...newest.values()].filter((value) => value.deleted !== true);
    const bundles = bundlesOf(values, liveCards);
    const bundleBlocks = bundles.map((bundle) =>
      [
        `##### ${bundle.whole.text.replace(/\n/g, ' ')}`,
        ...bundle.parts.flatMap((part) => {
          const sourceLine = sourceMarkdownLine(part.source, '  ');
          return [
            `- ${ownerLabel(state, part.owner)}: ${part.text.replace(/\n/g, ' ')}`,
            ...(sourceLine !== null ? [sourceLine] : []),
          ];
        }),
      ].join('\n'),
    );
    if (bundleBlocks.length === 0) return statement;
    const cards = `#### ${declared.label ?? declared.id}\n\n${bundleBlocks.join('\n\n')}`;
    return statement === undefined ? cards : `${statement}\n\n${cards}`;
  }
  if (bullets.length === 0) return statement;
  const cards = `#### ${declared.label ?? declared.id}\n\n${bullets.join('\n')}`;
  return statement === undefined ? cards : `${statement}\n\n${cards}`;
}
