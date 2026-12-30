/**
 * Starter templates as builder drafts: a picker entry opens a ready-made recipe in the builder
 * rather than dropping a file on the planner, while keeping a title or invitation the planner
 * already typed.
 */
import {
  FOUND_A_PUBLIC_GROUP_TEMPLATE_ID,
  TEMPLATES,
  buildTemplate,
  findTemplate,
  templateLanguages,
} from '@libcon/structures';

import { draftOf } from './import.js';
import { DEFAULT_INVITATION, DEFAULT_TITLE, newBuilder, type BuilderDraft } from './model.js';
import { seedLocally, type BuilderStorage } from './storage.js';

/**
 * The starter templates as drafts, so the picker opens one in the builder rather than
 * dropping a file on the planner. The templates are built from the shipped definitions
 * (`buildTemplate`), so a picker entry always matches what the library can run.
 */
/** The browser's preferred languages, as BCP 47 tags for a charter default (ADR 0071 §3). */
export function browserLanguages(): readonly string[] {
  if (typeof navigator === 'undefined') return ['en'];
  const raw =
    Array.isArray(navigator.languages) && navigator.languages.length > 0
      ? navigator.languages
      : navigator.language !== undefined && navigator.language !== ''
        ? [navigator.language]
        : [];
  return templateLanguages(raw);
}

export function templateDrafts(): readonly {
  readonly id: string;
  readonly title: string;
  /** The one-line situation the recipe is for. */
  readonly summary: string;
  /** A short help line the picker shows, when the template has one. */
  readonly help?: string;
  readonly draft: BuilderDraft;
}[] {
  const languages = browserLanguages();
  return TEMPLATES.map((template) => ({
    id: template.id,
    title: template.title,
    summary: template.summary,
    ...(template.help !== undefined ? { help: template.help } : {}),
    draft: draftOf(buildTemplate(template, { languages })),
  }));
}

/**
 * Seed a new room's builder with "Found a public group" (ADR 0071 §3, ADR 0072), so the host
 * opens on a string whose membership cards propose knock to join and a public listing. The
 * charter still takes effect only when the group consents. Returns the save error, if any.
 */
export function seedPublicGroup(storage: BuilderStorage, roomId: string): string | undefined {
  const template = findTemplate(FOUND_A_PUBLIC_GROUP_TEMPLATE_ID);
  if (!template) return 'the public group template is missing';
  const draft = draftOf(buildTemplate(template, { languages: browserLanguages() }));
  return seedLocally(
    draft,
    storage,
    roomId,
    'Started from “Found a public group”: the membership cards propose knock to join and a public listing, and the group consents to each one.',
  );
}

/** One template's draft by id. */
export function draftFromTemplate(templateId: string): BuilderDraft | undefined {
  return templateDrafts().find((template) => template.id === templateId)?.draft;
}

/** True when a field still holds a stock value rather than something the planner typed. */
function isStockTitle(title: string): boolean {
  return (
    title === DEFAULT_TITLE || templateDrafts().some((template) => template.draft.title === title)
  );
}

function isStockInvitation(invitation: string): boolean {
  return (
    invitation === DEFAULT_INVITATION ||
    templateDrafts().some((template) => template.draft.invitation === invitation)
  );
}

/** Keep a title or invitation the planner typed; otherwise take the replacement's. */
function keepTyped(
  replacement: string,
  current: string,
  isStock: (value: string) => boolean,
): string {
  return current.trim() !== '' && !isStock(current) ? current : replacement;
}

/**
 * Apply a template without silently discarding a title or invitation the planner typed:
 * stock values (the new-draft defaults or another template's own) are replaced.
 */
export function applyTemplate(draft: BuilderDraft, template: BuilderDraft): BuilderDraft {
  return {
    ...template,
    title: keepTyped(template.title, draft.title, isStockTitle),
    invitation: keepTyped(template.invitation, draft.invitation, isStockInvitation),
  };
}

/**
 * Start a new string, keeping a non-empty title and invitation the planner typed. The fresh
 * string starts with the three shipped side boards like any other new draft.
 */
export function startFresh(draft: BuilderDraft): BuilderDraft {
  const fresh = newBuilder();
  return {
    ...fresh,
    title: keepTyped(fresh.title, draft.title, isStockTitle),
    invitation: keepTyped(fresh.invitation, draft.invitation, isStockInvitation),
  };
}
