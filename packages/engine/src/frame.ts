/**
 * The frame step (ADR 0058): the room agrees its plan and decision rule before entry 0 starts.
 * A frame is agreed only when every eligible human's latest answer is `agree`; silence never
 * agrees, no countdown runs, and an objection cast while its author was eligible keeps blocking.
 * The helpers here are shared by the command path, the view, the exports and the MCP bridge.
 */
import { agreementPhrase, isAgentAssembly } from './assembly.js';
import { charterLines } from './charter.js';
import { processChangeNameOf, tallyAnswers, type ProcessChangeTally } from './process.js';
import type { FrameOption, SessionState } from './model.js';

/** The options fixed for a frame answer. */
export const FRAME_OPTIONS: readonly FrameOption[] = ['agree', 'not-yet', 'object'];

/** The answer tally of the open frame over the room's current eligible humans. */
export function frameTallyOf(state: SessionState): ProcessChangeTally {
  return tallyAnswers(state, state.frame?.answers ?? []);
}

/** One frame's answers by option, as names for the panel and MCP status. */
export interface FrameAnswerNames {
  readonly agree: readonly string[];
  readonly notYet: readonly string[];
  readonly objects: readonly string[];
  readonly noAnswer: readonly string[];
}

/** Resolve the frame tally's peers to display names. */
export function frameAnswerNames(state: SessionState): FrameAnswerNames {
  const tally = frameTallyOf(state);
  const names = (peers: readonly string[]): string[] =>
    peers.map((peer) => processChangeNameOf(state, peer));
  return {
    agree: names(tally.agree),
    notYet: names(tally.notYet),
    objects: names(tally.objects),
    noAnswer: names(tally.noAnswer),
  };
}

/** The Markdown trail of the frame: plan, rule, clause, answers and who adopted it. */
export function frameLines(state: SessionState): string[] {
  const frame = state.frame;
  if (!frame) return [];
  const tally = frameTallyOf(state);
  const lines: string[] = [];
  const entries = state.string.steps.length;
  if (isAgentAssembly(state)) {
    lines.push('- This is an agent assembly. Agents decide. People watch.');
  }
  lines.push(
    `- Plan: ${state.string.title} (${entries} ${entries === 1 ? 'entry' : 'entries'}, version ${frame.version}).`,
  );
  lines.push(
    isAgentAssembly(state)
      ? '- Decision rule: every consent step needs each eligible agent’s answer; silence never agrees.'
      : '- Decision rule: every consent step needs each eligible human’s answer; silence never agrees.',
  );
  const charter = charterLines(state);
  if (charter.length > 0) {
    lines.push(
      `- Charter: ${charter.length} ${charter.length === 1 ? 'field' : 'fields'} adopted.`,
    );
  }
  if (frame.lazyConsent !== undefined) {
    const scope =
      frame.lazyConsent.scope === undefined || frame.lazyConsent.scope.trim() === ''
        ? ''
        : ` (scope: ${frame.lazyConsent.scope.trim()})`;
    lines.push(`- Lazy-consent clause: “${frame.lazyConsent.text.trim()}”${scope}.`);
  } else {
    lines.push('- Lazy-consent clause: none.');
  }
  if (frame.previous !== undefined) {
    lines.push(`- Prefilled from the previous run’s frame: “${frame.previous.string.title}”.`);
  }
  const relayers = new Map(
    frame.answers.flatMap((answer) =>
      answer.relayedBy !== undefined ? [[answer.peer, answer.relayedBy] as const] : [],
    ),
  );
  const names = (peers: readonly string[]): string =>
    peers.map((peer) => processChangeNameOf(state, peer)).join(', ');
  const answered = (peers: readonly string[]): string =>
    peers
      .map((peer) => {
        const relayer = relayers.get(peer);
        const name = processChangeNameOf(state, peer);
        return relayer === undefined
          ? name
          : `${name} (relayed by ${processChangeNameOf(state, relayer)})`;
      })
      .join(', ');
  const parts: string[] = [];
  if (tally.agree.length > 0) parts.push(`Agree: ${answered(tally.agree)}`);
  if (tally.notYet.length > 0) parts.push(`Not yet: ${answered(tally.notYet)}`);
  if (tally.objects.length > 0) parts.push(`Object: ${answered(tally.objects)}`);
  if (frame.status === 'open' && tally.noAnswer.length > 0) {
    parts.push(`No answer yet: ${names(tally.noAnswer)}`);
  }
  if (parts.length > 0) lines.push(`- Answers: ${parts.join('; ')}.`);
  if (frame.status === 'agreed') {
    const by =
      frame.agreedBy !== undefined && frame.agreedBy.length > 0
        ? ` (${names(frame.agreedBy)})`
        : '';
    const phrase = agreementPhrase(state, frame.agreedBy?.length ?? 0);
    lines.push(
      isAgentAssembly(state)
        ? `- ${phrase.charAt(0).toUpperCase()}${phrase.slice(1)}${by}.`
        : `- Agreed by the room${by}.`,
    );
  } else {
    lines.push('- Open: the first entry does not start until the frame is agreed.');
  }
  return lines;
}
