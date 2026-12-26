import path from 'node:path';

import { expect, type Page } from '@playwright/test';

import { displayNameOf, firstLine, InvariantError, ROOM_MS } from './case';
import { recordVisualFailure } from './failures';
import { checkMarkers } from './markers';
import { visualProbe } from './probes/bundle';
import type { IssueRect, VisualCheck, VisualIssue } from './probes/types';
import { readView, signature, type View } from './room';
import type { Run } from './walk';

export function ignoreText(run: Run): string[] {
  const texts = new Set<string>();
  for (const marker of run.markers) texts.add(marker.text);
  for (const authored of run.authored) texts.add(authored);
  for (const seat of run.seats) {
    texts.add(seat.persona.name);
    texts.add(displayNameOf(seat.persona.name));
  }
  for (const action of run.actions) {
    if (action.kind === 'fill' || action.kind === 'mark') texts.add(action.text);
  }
  return [...texts].filter((text) => text.length >= 3);
}

/**
 * Every visual invariant this state must pass, on every present page: one in-page probe for
 * the DOM families, then the sandboxed board frames' Archivo measurement.
 */
export async function checkVisual(run: Run, view: View, afterAdvance: boolean): Promise<void> {
  const at = run.key(view);
  for (const { who, page } of run.present) {
    const persona = run.seats[who]?.persona;
    let result;
    try {
      result = await visualProbe(page, {
        phone: persona?.device === 'phone',
        step: view.kind === 'step',
        staleDrafts: afterAdvance,
        ignoreText: ignoreText(run),
      });
    } catch (error) {
      throw new InvariantError(
        `visual probe failed on ${run.name(who)} at ${at}: ${firstLine(error)}`,
      );
    }
    run.contrastSkipped += result.contrastSkipped;
    const fresh: VisualCheck[] = [];
    for (const issue of result.issues) {
      if (recordVisualFailure(run, issue.check, at, who, issue)) fresh.push(issue.check);
    }
    if (result.iframeBoards > 0) {
      for (const issue of await checkBoardFonts(page)) {
        if (recordVisualFailure(run, issue.check, at, who, issue)) fresh.push(issue.check);
      }
    }
    if (run.structureId !== undefined && fresh.length > 0) {
      for (const check of new Set(fresh)) {
        const key = `${check}\u0000${who}`;
        if (run.failureShots.has(key)) continue;
        run.failureShots.add(key);
        try {
          await page.screenshot({
            path: path.join(run.out, `failure-${check}-p${who}.png`),
            animations: 'disabled',
          });
        } catch {
          // The page went away; the run's final failure screenshot still exists.
        }
      }
    }
  }
}

/** Every board iframe must render Archivo, not a fallback sans. */
export async function checkBoardFonts(page: Page): Promise<VisualIssue[]> {
  const out: VisualIssue[] = [];
  const frames = page.frames().filter((frame) => frame !== page.mainFrame());
  if (frames.length === 0) return out;
  const reference = 'Archivo board label 0123456789';
  const parent = await page.evaluate(async (text) => {
    await document.fonts.ready;
    const faces = [...document.fonts].filter(
      (face) => face.family.replace(/['"]/g, '') === 'Archivo',
    );
    const loaded =
      faces.length === 0
        ? document.fonts.check('16px Archivo')
        : faces.some((face) => face.status === 'loaded');
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    let archivo: number | null = null;
    if (context) {
      context.font = '16px sans-serif';
      context.font = '16px Archivo';
      archivo = context.measureText(text).width;
    }
    return { loaded, archivo };
  }, reference);
  if (!parent.loaded || parent.archivo === null) return out;
  for (const frame of frames) {
    let info: { family: string; width: number | null; text: string } | null;
    try {
      info = await frame.evaluate(async (text) => {
        // The frame's @font-face loads when its text first uses it; measure after it settles.
        await document.fonts.ready;
        const svg = document.querySelector('svg');
        const label = svg?.querySelector('text') ?? null;
        if (!label) return null;
        const family = getComputedStyle(label).fontFamily;
        const canvas = document.createElement('canvas');
        const context = canvas.getContext('2d');
        let width: number | null = null;
        if (context) {
          context.font = '16px sans-serif';
          context.font = `16px ${family}`;
          width = context.measureText(text).width;
        }
        return {
          family,
          width,
          text: (label.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 60),
        };
      }, reference);
    } catch {
      continue;
    }
    if (!info || info.width === null) continue;
    const asks = /archivo/i.test(info.family);
    const matches = Math.abs(info.width - parent.archivo) <= 0.5;
    if (asks && matches) continue;
    let rects: IssueRect[] = [];
    try {
      const box = await (
        await frame.frameElement()
      ).evaluate((element) => {
        const rect = (element as Element).getBoundingClientRect();
        return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
      });
      if (box.width > 0 && box.height > 0) rects = [box];
    } catch {
      // A detached frame has no box; the message still names the board.
    }
    out.push({
      check: 'content-sanity',
      selector: 'iframe[data-testid="svg-board-frame"]',
      text: info.text,
      rects,
      detail: `board iframe does not render Archivo: measured ${info.width.toFixed(1)}px for “${reference}” in ${info.family} vs ${parent.archivo.toFixed(1)}px in Archivo on the page`,
    });
  }
  return out;
}

export async function checkInvariants(
  run: Run,
  view: View,
  options?: { afterAdvance?: boolean },
): Promise<void> {
  const at = run.key(view);
  await observeInks(run, at);
  await checkComposerLabels(run, at);
  await checkMarkers(run, view);
  await checkVisual(run, view, options?.afterAdvance === true);
  run.visualDirty = false;
}

export async function observeInks(run: Run, at: string): Promise<void> {
  for (const { who, page } of run.present) {
    const peer = (
      await page
        .getByTestId('own-peer-id')
        .textContent()
        .catch(() => '')
    )?.trim();
    if (peer) run.peerToWho.set(peer, who);
  }
  for (const { page } of run.present) {
    const sightings = await page.evaluate(() => {
      const chips: { owner: string; color: string }[] = [];
      const cards: { owner: string; noteId: string; color: string }[] = [];
      for (const element of document.querySelectorAll<HTMLElement>('[data-ink-owner]')) {
        const owner = element.dataset['inkOwner'] ?? '';
        const color = getComputedStyle(element).backgroundColor;
        if (owner !== '' && color !== '' && color !== 'rgba(0, 0, 0, 0)') {
          chips.push({ owner, color });
        }
      }
      for (const element of document.querySelectorAll<HTMLElement>(
        '[data-testid="note-card"][data-owner]',
      )) {
        // A card scored blind is neutral paper until revealed, not the author's ink.
        if (element.closest('[data-blind]') !== null) continue;
        const owner = element.dataset['owner'] ?? '';
        const noteId =
          element.getAttribute('data-note-id') ?? element.getAttribute('data-note') ?? '';
        const color = getComputedStyle(element).backgroundColor;
        if (owner !== '' && noteId !== '' && color !== '' && color !== 'rgba(0, 0, 0, 0)') {
          cards.push({ owner, noteId, color });
        }
      }
      return { chips, cards };
    });
    for (const { owner, color } of sightings.chips) {
      const who = run.peerToWho.get(owner);
      if (who === undefined) continue;
      const known = run.inks.get(who);
      if (known === undefined) run.inks.set(who, color);
      else if (known !== color) {
        throw new InvariantError(
          `${run.name(who)}'s ink changed from ${known} to ${color} at ${at}`,
        );
      }
    }
    for (const { owner, noteId, color } of sightings.cards) {
      const known = run.noteInks.get(noteId);
      if (known === undefined) {
        run.noteInks.set(noteId, { who: run.peerToWho.get(owner) ?? 0, color });
      } else if (known.color !== color) {
        throw new InvariantError(
          `${run.name(known.who)}'s note “${noteId}” changed ink from ${known.color} to ${color} at ${at}`,
        );
      }
    }
  }
}

/**
 * Everyone who sees a composer sees it labelled the same for the same thing being written.
 * A role (a Troika client, a presenter) may show a composer others do not have, and a
 * segmented composer lets each person pick which of the step's artifacts they write this
 * time (the placeholder names the chosen artifact), so a field is compared only with the
 * field of the same test id and `data-artifact`. The trailing "Enter to …" hint is left out
 * of the comparison: it is shown only to a fine pointer outside the column view, so a phone
 * legitimately drops it.
 */
export async function checkComposerLabels(run: Run, at: string): Promise<void> {
  const read = (page: Page): Promise<string[]> =>
    page.evaluate(() => {
      const composerIds = new Set(['note-input', 'artifact-input']);
      return [
        ...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input, textarea'),
      ]
        .filter((element) => {
          const id = element.getAttribute('data-testid');
          return id !== null && composerIds.has(id) && element.checkVisibility();
        })
        .map((element) => {
          const id = element.getAttribute('data-testid') ?? '';
          const artifact = element.getAttribute('data-artifact') ?? '';
          return `${id}\u0000${artifact}\u0000${element.getAttribute('placeholder') ?? ''}`;
        });
    });
  const byField = (entries: string[]): Map<string, string> =>
    new Map(
      entries.map((entry) => {
        const [id = '', artifact = '', placeholder = ''] = entry.split('\u0000');
        return [`${id}\u0000${artifact}`, placeholder.replace(/\s+Enter to [^…]*$/u, '')];
      }),
    );
  const host = await read(run.host);
  const hostFields = byField(host);
  for (const { who, page } of run.present) {
    if (who === 0) continue;
    const got = await read(page);
    const mismatch = [...byField(got)].some(
      ([field, placeholder]) => hostFields.has(field) && hostFields.get(field) !== placeholder,
    );
    if (mismatch) {
      throw new InvariantError(
        `${run.name(who)} sees composer placeholders [${got.map((entry) => entry.split('\u0000').join(': ')).join(' | ')}] while the facilitator sees [${host.map((entry) => entry.split('\u0000').join(': ')).join(' | ')}] at ${at}`,
      );
    }
  }
}

/** A guest's page shows the same place as the facilitator's. */
export async function sync(run: Run, who: number, hostView: View): Promise<void> {
  const want = signature(hostView);
  let got = '';
  try {
    await expect
      .poll(async () => (got = signature(await readView(run.page(who)))), { timeout: ROOM_MS })
      .toBe(want);
  } catch {
    throw new InvariantError(`${run.name(who)} shows ${got} while the facilitator shows ${want}`);
  }
}

/**
 * Any uncaught error or console error on any page fails the run, with the page it happened on
 * (`listen` already drops the documented harness noise).
 */
export function uncaught(run: Run): void {
  for (const { seat, who } of run.present) {
    const fresh = seat.logs.slice(seat.checked);
    seat.checked = seat.logs.length;
    const thrown = fresh.filter((line) => line.startsWith('pageerror'));
    if (thrown.length > 0) {
      throw new InvariantError(`${run.name(who)} threw: ${thrown.join(' | ')}`);
    }
    const logged = fresh.filter((line) => line.startsWith('error:'));
    if (logged.length > 0) {
      throw new InvariantError(`${run.name(who)} logged console errors: ${logged.join(' | ')}`);
    }
  }
}

/** Check the state again after its markers and gestures changed the page. */
export async function checkVisualIfDirty(run: Run, view: View): Promise<void> {
  if (!run.visualDirty) return;
  run.visualDirty = false;
  await checkVisual(run, view, false);
}
