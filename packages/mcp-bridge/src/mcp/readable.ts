/**
 * What a model reads instead of what the record stores. Some kinds keep their value as JSON in
 * `text` (votes, choices, lists): served as it is, a reader gets JSON escaped inside JSON, and
 * a carried board is listed again under every step that carried it.
 */
import type { FlowView } from '@libcon/agent-peer';
import type { ArtifactPlan, SessionState } from '@libcon/engine';

type FrameView = NonNullable<FlowView['frame']>;

/** The kinds whose `text` is what somebody wrote, so it is served as written. */
const WRITTEN_KINDS: ReadonlySet<string> = new Set(['notes', 'commitment', 'none']);

/** A stored value as data, or undefined when its text is not JSON for an object or an array. */
function storedValue(kind: string, text: string): unknown {
  if (WRITTEN_KINDS.has(kind) || text === '') return undefined;
  try {
    const value = JSON.parse(text) as unknown;
    return typeof value === 'object' && value !== null ? value : undefined;
  } catch {
    return undefined;
  }
}

/**
 * One artifact value as a model reads it: a list has its `entries` and no `text`; any other
 * stored value has `value` in place of `text`. Written text is untouched.
 */
export function readableValue<T extends { readonly kind: string; readonly text: string }>(
  artifact: T,
): T | (Omit<T, 'text'> & { readonly value?: unknown }) {
  const value = storedValue(artifact.kind, artifact.text);
  if (value === undefined) return artifact;
  const { text: _text, ...rest } = artifact;
  return artifact.kind === 'list' ? rest : { ...rest, value };
}

type Rung = FlowView['priorRungs'][number];
type RungEntry = Rung['entries'][number];

/**
 * The earlier steps' values as a model reads them. A card carried unchanged into a later step is
 * listed once, where it first appears, and the later step says how many it `carried`; a card
 * that was reworded, moved or voted on since is listed again with what changed.
 */
export function readableRungs(
  rungs: FlowView['priorRungs'],
  kindOf: (rung: Rung) => ArtifactPlan['kind'] | undefined,
): readonly Record<string, unknown>[] {
  const seen = new Map<string, string>();
  return rungs.map((rung) => {
    const kind = kindOf(rung) ?? 'notes';
    const fresh: RungEntry[] = [];
    for (const entry of rung.entries) {
      if (entry.noteId === undefined) {
        fresh.push(entry);
        continue;
      }
      const key = `${rung.artifactId}\u0000${entry.noteId}`;
      // Dots are the step's own count: a card that drew some there is news even if its words stand.
      const { dots, ...card } = entry;
      const copy = JSON.stringify(card);
      if (seen.get(key) !== copy || dots !== undefined) fresh.push(entry);
      seen.set(key, copy);
    }
    const carried = rung.entries.length - fresh.length;
    return {
      ...rung,
      entries: fresh.map((entry) => {
        // A rung lists each entry of a list on its own, so its text is already what was written.
        const value = kind === 'list' ? undefined : storedValue(kind, entry.text);
        if (value === undefined) return entry;
        const { text: _text, ...rest } = entry;
        return { ...rest, value };
      }),
      ...(carried > 0 ? { carried } : {}),
    };
  });
}

/** The frame without `decisionRule`, whose id says "human" in a room where agents decide. */
export function readableFrame(
  state: SessionState,
  frame: FrameView,
): FrameView | Omit<FrameView, 'decisionRule'> {
  if (state.assembly !== 'agents') return frame;
  const { decisionRule: _rule, ...rest } = frame;
  return rest;
}

/**
 * What moves an open frame on, in words: a reader who finds it still open otherwise sees the
 * counts and has to guess. Undefined once the frame is agreed.
 */
export function frameNext(frame: FrameView): string | undefined {
  if (frame.status !== 'open') return undefined;
  const { noAnswer, notYet, objects } = frame.answers;
  const parts: string[] = [];
  if (frame.canAnswer && frame.mine === null) {
    parts.push(
      'You have not answered: read the plan in frame_status, then call answer_frame { option: "agree" } (or "not-yet" or "object").',
    );
  }
  if (noAnswer.length > 0) parts.push(`No answer yet from ${noAnswer.join(', ')}.`);
  const against = [...objects, ...notYet];
  if (against.length > 0) {
    parts.push(
      `${against.join(', ')} did not agree: ask what would have to change. Somebody with the design scope can change the plan (propose_string, then accept_proposal), and then everyone answers again. An answer can be changed with answer_frame until the frame is agreed.`,
    );
  }
  parts.push('The first step starts once every eligible member agrees.');
  return parts.join(' ');
}
