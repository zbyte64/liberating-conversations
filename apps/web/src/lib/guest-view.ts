/**
 * Pure view helpers for the guest respondent page (ADR 0047): the consent sentence, the
 * score/choice/note shapes the page renders from a GuestView, and the short status line.
 */
import type { ScoreView } from '@libcon/agent-peer';
import {
  choicesOf,
  parseScoreText,
  type CardSource,
  type GuestView,
  type ScoreValue,
} from '@libcon/engine';

import { sourceAddOptions, type SourceDraft } from '#lib/room/composer';

/**
 * The plain sentence a guest agrees to before answering. An anonymous survey never shows a
 * name, so its sentence says the answer joins the totals instead.
 */
export function guestConsentSentence(ask: Pick<GuestView['ask'], 'anonymous'>): string {
  if (ask.anonymous === true) {
    return 'Your answer is added to this room’s totals without your name. You can change or remove it until the step closes.';
  }
  return 'Your answer goes to this room’s members, marked as from a guest, with the name you were invited under. You can change or remove it until the step closes.';
}

/** Whether the guest has sent an answer yet. */
export function hasAnswered(view: GuestView): boolean {
  return view.values.some((value) => value.deleted !== true);
}

/** The short status line under the answer form. */
export function guestStatusLine(view: GuestView): string {
  if (!view.consented) return 'Waiting for your consent.';
  if (!view.open) return 'This step is closed. Your answer stays as it is.';
  if (hasAnswered(view)) {
    return 'Thanks — you can close this page. You can change or remove your answer until the step closes.';
  }
  return 'Your answer has not been sent yet.';
}

/**
 * Build the ScorePanel shape for a guest's score/survey ask. Guests never see totals of
 * their own target artifact; only their own selected levels appear.
 */
export function guestScoreView(view: GuestView): ScoreView | null {
  const ask = view.ask;
  if (ask.kind !== 'score' || ask.scale === undefined) return null;
  const own = view.values.find((value) => value.deleted !== true);
  const parsed = own === undefined ? null : parseScoreText(own.text);
  const scale = ask.scale;
  const criteria = ask.criteria ?? [];
  const questions = ask.questions ?? [];
  const cards = ask.cards ?? [];
  const mineFor = (key: string): Record<string, ScoreValue> => {
    if (parsed === null || parsed.aggregate !== null) return {};
    if (questions.length > 0) {
      const value = parsed.answers[key];
      return value === undefined ? {} : { [key]: value };
    }
    return { ...(parsed.scores[key] ?? {}) };
  };
  return {
    artifactId: ask.artifactId,
    label: ask.label,
    form: questions.length > 0 ? 'questions' : 'cards',
    scale,
    criteria,
    questions,
    anonymous: ask.anonymous === true,
    revealed: false,
    items:
      questions.length > 0
        ? questions.map((question) => ({
            key: question.id,
            text: question.label,
            mine: mineFor(question.id),
            spreads: [],
          }))
        : cards.map((card) => ({
            key: card.noteId,
            text: card.text,
            ...(card.source !== undefined ? { source: card.source } : {}),
            mine: mineFor(card.noteId),
            spreads: [],
          })),
  };
}

/** The choice cards and the guest's own selection for a choice ask. */
export function guestChoiceView(view: GuestView): {
  readonly options: readonly { readonly id: string; readonly label: string }[];
  readonly cards: readonly {
    readonly noteId: string;
    readonly text: string;
    readonly mine: string | null;
    readonly source?: CardSource;
  }[];
} | null {
  if (view.ask.kind !== 'choice') return null;
  const own = view.values.find((value) => value.deleted !== true);
  const choices = own === undefined ? {} : choicesOf(own);
  return {
    options: view.ask.options ?? [],
    cards: (view.ask.cards ?? []).map((card) => ({
      noteId: card.noteId,
      text: card.text,
      mine: choices[card.noteId] ?? null,
      ...(card.source !== undefined ? { source: card.source } : {}),
    })),
  };
}

/** The guest's own live note cards for a notes ask. */
export function guestNoteCards(view: GuestView): {
  readonly noteId: string;
  readonly text: string;
  readonly zone?: string;
  readonly source?: CardSource;
}[] {
  if (view.ask.kind !== 'notes') return [];
  return view.values
    .filter((value) => value.deleted !== true && value.noteId !== undefined)
    .map((value) => ({
      noteId: value.noteId as string,
      text: value.text,
      ...(value.zone !== undefined ? { zone: value.zone } : {}),
      ...(value.source !== undefined ? { source: value.source } : {}),
    }));
}

/** The source a guest's new note posts, checked with the composer's own source rules. */
export function guestNotePostSource(
  view: GuestView,
  draft: SourceDraft | undefined,
):
  | { readonly ok: true; readonly source?: CardSource }
  | { readonly ok: false; readonly detail: string } {
  return sourceAddOptions({ sources: view.ask.sources }, draft);
}

/** One zoned notes column a guest may choose, with its label and prompt. */
export interface GuestZone {
  readonly id: string;
  readonly label: string;
  readonly prompt?: string;
}

/** Look up a zone by id in the guest's ask, for the column label or its prompt. */
export function guestZoneOf(view: GuestView, zoneId: string | undefined): GuestZone | undefined {
  if (zoneId === undefined) return undefined;
  return view.ask.zones?.find((column) => column.id === zoneId);
}
