/**
 * What each structure produces for the room to carry forward (or read on the transition
 * screen), in priority order. A structure's raw personal notes are deliberately absent: its
 * harvest is the released wall, the group list, the commitments, or the declared final output.
 *
 * The definitions remain the source of truth for artifact kinds and scopes; this table only
 * names which of a structure's artifacts count as its harvest, so the builder's default
 * carry-over can offer the output instead of every note a structure happened to hold.
 */
import { findStructure } from './library.js';
import type { CarryOver } from './string.js';

/** The artifact ids a structure finishes with, most important first. */
const HARVEST_OUTPUTS: Readonly<Record<string, readonly string[]>> = {
  '1-2-4-all': ['ideas', 'harvest'],
  'impromptu-networking': ['harvest'],
  'what-so-what-now-what': ['next-step', 'what-list', 'so-what-list'],
  'fifteen-percent-solutions': ['my-next-step', 'solo-notes'],
  'ecocycle-planning': ['actions', 'activities'],
  'agreement-and-certainty': ['approaches', 'challenges'],
  'critical-uncertainties': ['strategies', 'first-steps', 'scenario'],
  'folding-spectrogram': ['stance'],
  'generative-relationships-star': ['actions', 'patterns'],
  'drawing-together': ['themes'],
  'social-network-webbing': ['commitments', 'people'],
  '25-10-crowdsourcing': ['ideas', 'wildcards'],
  'next-step': ['my-next-step'],
  'spiral-journal': ['insights'],
  'troika-consulting': ['insights'],
  'wise-crowds': ['insights', 'takeaways'],
  'min-specs': ['specs', 'my-first-step'],
  'creative-destruction': ['ways', 'first-steps'],
  'shift-and-share': ['inspired', 'feedback'],
};

/** The artifact ids a structure produces, most important first. */
export function harvestOutputIds(structureId: string): readonly string[] {
  return HARVEST_OUTPUTS[structureId] ?? [];
}

/**
 * The default carry-over from one structure into the next: the previous structure's harvest
 * output (in priority order) into the next structure's first step, when the artifact kinds
 * match and the target is a participant-writable artifact. Framing artifacts (a facilitator's
 * purpose or worst result) and artifacts that do not carry are never chosen.
 */
export function defaultCarryOver(fromId: string, toId: string): CarryOver | undefined {
  const previous = findStructure(fromId);
  const next = findStructure(toId);
  const first = next?.steps[0];
  if (!previous || !next || !first) return undefined;
  for (const id of harvestOutputIds(fromId)) {
    const source = previous.steps.flatMap((step) => step.artifacts).find((a) => a.id === id);
    if (!source) continue;
    const target = first.artifacts.find(
      (artifact) =>
        artifact.kind.kind === source.kind.kind &&
        artifact.kind.kind !== 'none' &&
        artifact.kind.kind !== 'votes' &&
        artifact.kind.kind !== 'drawing' &&
        artifact.kind.kind !== 'rating' &&
        artifact.writer !== 'facilitator' &&
        artifact.carry !== 'none',
    );
    if (!target) continue;
    const scope: 'own' | 'group' =
      target.kind.kind === 'commitment'
        ? 'own'
        : source.scope === 'group' || target.scope === 'group'
          ? 'group'
          : 'own';
    return { fromArtifact: source.id, toArtifact: target.id, scope };
  }
  return undefined;
}
