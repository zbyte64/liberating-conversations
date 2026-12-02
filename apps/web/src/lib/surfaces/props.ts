import type { FlowView } from '@libcon/agent-peer';

/**
 * What every structure surface receives (Phase 7).
 *
 * One shape for all of them, so the dispatcher (`surfaces/index.ts`) can render whichever
 * component a step declared without a per-component prop list. A surface reads `view` for its
 * data and calls back for the three things a person can do from it: write a note, cast a dot,
 * and flag one of their own list entries.
 */
export interface SurfaceProps {
  readonly view: FlowView;
  /** The countdown to render now, measured by the page between flow events. */
  readonly timeLeft: string;
  /** This browser's own peer id, so a surface can say "mine" without guessing. */
  readonly ownPeerId: string;
  readonly onSaveNote: (artifactId: string, text: string) => void;
  readonly onVote: (options: { artifactId: string; forOwner: string; forId: string }) => void;
  readonly onFlagEntry: (artifactId: string, entry: string, tags: readonly string[]) => void;
}
