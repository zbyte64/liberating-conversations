/**
 * Every built-in board matches its definition (ADR 0040 §6).
 *
 * Each library structure step that names a board renders that board in the same sandboxed
 * frame the app uses (`boardSrcdoc`). Every zone the step declares has a `[data-zone]`, every
 * `data-text` reference resolves through `resolveBoardText`, and every axis the board declares
 * has a `[data-axis]` with a positive measured length.
 *
 * No app server is needed: a fake origin serves the parent page, the frame loads the `srcdoc`.
 */
import { expect, test } from '@playwright/test';

import { boardSrcdoc } from '../apps/web/src/lib/surfaces/board-frame';
import { resolveBoardText } from '../packages/structures/src/board-text';
import { STRUCTURES } from '../packages/structures/src/library';
import type { Board, Zone } from '../packages/protocol/src/index';
import { stepBoard } from '../packages/structures/src/schema';

const ORIGIN = 'http://builtin-boards.test';

const PARENT_PAGE = `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;height:100%;overflow:hidden;background:#fff}</style></head><body></body></html>`;

interface BoardCase {
  readonly name: string;
  readonly board: Board;
  readonly zones: readonly Zone[];
}

const zonesOf = (step: (typeof STRUCTURES)[number]['steps'][number]): Zone[] => {
  const chosen = new Set(step.surface?.artifacts ?? []);
  const zones = new Map<string, Zone>();
  for (const artifact of step.artifacts) {
    if (artifact.kind.kind !== 'notes') continue;
    if (chosen.size > 0 && !chosen.has(artifact.id)) continue;
    for (const zone of artifact.kind.zones ?? []) {
      if (!zones.has(zone.id)) zones.set(zone.id, zone);
    }
  }
  return [...zones.values()];
};

const CASES: readonly BoardCase[] = STRUCTURES.flatMap((structure) =>
  structure.steps.flatMap((step) => {
    const board = stepBoard(structure, step);
    return board === undefined
      ? []
      : [{ name: `${structure.id}/${step.id}`, board, zones: zonesOf(step) }];
  }),
);

for (const entry of CASES) {
  test(`${entry.name}: zones, text references and axes match the definition`, async ({ page }) => {
    await page.route(`${ORIGIN}/**`, async (route) => {
      await route.fulfill({ status: 200, contentType: 'text/html', body: PARENT_PAGE });
    });
    await page.goto(`${ORIGIN}/`);
    await page.evaluate((srcdoc) => {
      const iframe = document.createElement('iframe');
      iframe.id = 'board';
      iframe.setAttribute('sandbox', 'allow-same-origin');
      iframe.setAttribute('srcdoc', srcdoc);
      iframe.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;border:0;margin:0';
      document.body.appendChild(iframe);
    }, boardSrcdoc(entry.board.svg));

    await page.waitForFunction(() => {
      const frame = document.querySelector<HTMLIFrameElement>('#board');
      return (
        frame?.contentDocument?.readyState === 'complete' &&
        !!frame.contentDocument.querySelector('svg')
      );
    });

    const rendered = await page.evaluate(() => {
      const frame = document.querySelector<HTMLIFrameElement>('#board')!;
      const doc = frame.contentDocument!;
      const zoneIds = [...doc.querySelectorAll('[data-zone]')].flatMap((element) => {
        const id = element.getAttribute('data-zone');
        return id === null ? [] : [id];
      });
      const textRefs = [...doc.querySelectorAll('[data-text]')].flatMap((element) => {
        const ref = element.getAttribute('data-text');
        return ref === null ? [] : [ref];
      });
      const axes: Record<string, number> = {};
      for (const element of doc.querySelectorAll<SVGGeometryElement>('[data-axis]')) {
        const id = element.getAttribute('data-axis');
        if (id !== null) axes[id] = element.getTotalLength();
      }
      return { zoneIds, textRefs, axes };
    });

    for (const zone of entry.zones) {
      expect(rendered.zoneIds, `${entry.name} draws zone ${zone.id}`).toContain(zone.id);
    }
    const slotText = (slotId: string): string | undefined => {
      const slot = entry.board.slots?.find((candidate) => candidate.id === slotId);
      if (slot === undefined) return undefined;
      return 'text' in slot ? slot.text : 'Ranked title';
    };
    for (const ref of rendered.textRefs) {
      expect(
        resolveBoardText(ref, { zones: entry.zones, board: entry.board, slotText }),
        `${entry.name} resolves data-text="${ref}"`,
      ).toBeDefined();
    }
    for (const axis of entry.board.axes ?? []) {
      expect(rendered.axes[axis.id], `${entry.name} draws axis ${axis.id}`).toBeGreaterThan(0);
    }
  });
}
