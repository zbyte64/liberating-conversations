/**
 * Board generators render on the board contract (ADR 0040 §5, §9).
 *
 * Each generator's SVG is inserted through `boardSrcdoc` into a sandboxed frame on a routed
 * standalone page (no app server). Every zone's centre must hit-test back to that zone, and
 * every axis path must measure a positive length.
 */
import { expect, test } from '@playwright/test';

import { boardSrcdoc } from '../apps/web/src/lib/surfaces/board-frame';
import {
  balanceBoard,
  gridBoard,
  lanesBoard,
  planeBoard,
  radialBoard,
  ringsBoard,
  spectrumBoard,
  storyArcBoard,
} from '../packages/structures/src/board-generators';

const ORIGIN = 'http://board-generators.test';

const PARENT_PAGE = `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;height:100%;overflow:hidden;background:#fff}</style></head><body></body></html>`;

interface BoardCase {
  readonly name: string;
  readonly svg: string;
  readonly zones: readonly string[];
  readonly axes: readonly string[];
}

const CASES: readonly BoardCase[] = [
  {
    name: 'grid columns',
    svg: gridBoard({ columns: ['one', 'two', 'three'] }),
    zones: ['one', 'two', 'three'],
    axes: [],
  },
  {
    name: 'grid cells',
    svg: gridBoard({ columns: ['left', 'right'], rows: ['top', 'bottom'] }),
    zones: ['top-left', 'top-right', 'bottom-left', 'bottom-right'],
    axes: [],
  },
  {
    name: 'plane with quadrants and centre',
    svg: planeBoard({
      x: 'effort',
      y: 'impact',
      quadrants: ['q1', 'q2', 'q3', 'q4'],
      centre: 'mid',
    }),
    zones: ['q1', 'q2', 'q3', 'q4', 'mid'],
    axes: ['effort', 'impact'],
  },
  {
    name: 'spectrum',
    svg: spectrumBoard({ axis: 'stance', stops: 5 }),
    zones: [],
    axes: ['stance'],
  },
  {
    name: 'radial',
    svg: radialBoard({ arms: ['n', 'e', 's', 'w'] }),
    zones: [],
    axes: ['n', 'e', 's', 'w'],
  },
  {
    name: 'rings',
    svg: ringsBoard({ rings: ['why', 'how', 'what'] }),
    zones: ['why', 'how', 'what'],
    axes: [],
  },
  {
    name: 'balance',
    svg: balanceBoard({
      goal: 'goal',
      for: ['drivers', 'enablers'],
      against: ['blockers'],
    }),
    zones: ['drivers', 'enablers', 'blockers', 'goal'],
    axes: [],
  },
  {
    name: 'story arc',
    svg: storyArcBoard({
      time: 'time',
      fortune: 'fortune',
      beats: ['beat-one', 'beat-two', 'beat-three'],
      arc: 'dip',
    }),
    zones: [],
    axes: ['time', 'fortune'],
  },
  {
    name: 'lanes',
    svg: lanesBoard({ lanes: ['show', 'tell'], time: 'time' }),
    zones: ['show', 'tell'],
    axes: ['time'],
  },
];

for (const board of CASES) {
  test(`${board.name}: each zone centre hits its zone and each axis has length`, async ({
    page,
  }) => {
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
    }, boardSrcdoc(board.svg));

    await page.waitForFunction(() => {
      const frame = document.querySelector<HTMLIFrameElement>('#board');
      return (
        frame?.contentDocument?.readyState === 'complete' &&
        !!frame.contentDocument.querySelector('svg')
      );
    });

    const result = await page.evaluate(() => {
      const frame = document.querySelector<HTMLIFrameElement>('#board')!;
      const doc = frame.contentDocument!;

      const hits: Record<string, string | null> = {};
      for (const element of doc.querySelectorAll<SVGGraphicsElement>('[data-zone]')) {
        const id = element.getAttribute('data-zone');
        if (id === null || id in hits) continue;
        // Probe the zone's label when it has one: it sits inside the zone even for an
        // annulus whose bounding-box centre is the hole (rings).
        const probe =
          element.querySelector<SVGGraphicsElement>(`[data-text="zone.${id}"]`) ?? element;
        const box = probe.getBBox();
        const matrix = probe.getScreenCTM()!;
        const point = new DOMPoint(box.x + box.width / 2, box.y + box.height / 2).matrixTransform(
          matrix,
        );
        const hit = doc
          .elementsFromPoint(point.x, point.y)
          .map((node) => node.closest('[data-zone]'))
          .find((node): node is Element => node !== null);
        hits[id] = hit?.getAttribute('data-zone') ?? null;
      }

      const axes: Record<string, number> = {};
      for (const element of doc.querySelectorAll<SVGGeometryElement>('[data-axis]')) {
        const id = element.getAttribute('data-axis');
        if (id !== null) axes[id] = element.getTotalLength();
      }

      return { hits, axes };
    });

    expect(result.hits).toEqual(Object.fromEntries(board.zones.map((zone) => [zone, zone])));
    expect(Object.keys(result.axes)).toEqual(board.axes);
    for (const length of Object.values(result.axes)) {
      expect(length).toBeGreaterThan(0);
    }
  });
}
