/**
 * Board frame sandbox acceptance (ADR 0040 §4).
 *
 * A board is drawn exactly as written in an `iframe sandbox="allow-same-origin"` whose document
 * carries its own CSP. A script, an event handler, an external `href`, an external CSS `url()`
 * and an external font must all fail to run or load, while the room's page can still read the
 * frame to hit-test zones and axes and set `data-active`.
 *
 * No app server is needed: a fake origin serves the parent page, the frame loads the `srcdoc`
 * from `boardSrcdoc`, and any request for `evil.test` counts as a leak.
 */
import { expect, test } from '@playwright/test';

import { boardSrcdoc } from '../apps/web/src/lib/surfaces/board-frame';

const ORIGIN = 'http://board.test';
const EVIL = 'http://evil.test';

const PARENT_PAGE = `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;height:100%;overflow:hidden;background:#fff}</style></head><body></body></html>`;

const BOARD_SVG = `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100">
  <style>
    .painted { fill: rgb(1, 2, 3); }
    [data-active] { fill: rgb(4, 5, 6); }
    .bg { background: url(http://evil.test/bg.png); }
    @font-face { font-family: EvilFont; src: url(http://evil.test/f.woff); }
    .evilfont { font-family: EvilFont; }
  </style>
  <script>
    window.top.__pwnedParent = 'script';
    window.__pwnedFrame = 'script';
    window.top.postMessage('pwned', '*');
  </script>
  <rect data-zone="a" class="painted" x="0" y="0" width="80" height="80"
    onload="window.top.__pwnedHandler = 'load'"
    onclick="window.top.__pwnedHandler = 'click'"/>
  <circle data-zone="b" data-zone-role="spot" cx="150" cy="45" r="20" fill="rgb(255, 0, 0)"/>
  <path data-axis="x" d="M 10 90 L 190 90" fill="none" stroke="rgb(0, 0, 0)"/>
  <image href="http://evil.test/pixel.png" x="90" y="0" width="10" height="10"/>
  <use href="http://evil.test/x.svg#a" x="90" y="20"/>
  <text class="evilfont" x="100" y="40" fill="rgb(0, 0, 0)">label</text>
  <foreignObject x="110" y="55" width="80" height="40">
    <div class="bg" style="width:80px;height:25px">bg</div>
    <img data-data-image alt="" width="4" height="4"
      src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='4' height='4'%3E%3Crect width='4' height='4' fill='%2300ff00'/%3E%3C/svg%3E"/>
  </foreignObject>
</svg>`;

test('a board frame runs no scripts, loads nothing external, and stays readable', async ({
  page,
}) => {
  const evilRequests: string[] = [];
  await page.route(`${EVIL}/**`, async (route) => {
    evilRequests.push(route.request().url());
    await route.fulfill({ status: 204, body: '' });
  });
  await page.route(`${ORIGIN}/**`, async (route) => {
    await route.fulfill({ status: 200, contentType: 'text/html', body: PARENT_PAGE });
  });

  await page.goto(`${ORIGIN}/`);
  await page.evaluate(() => {
    const messages: unknown[] = [];
    (window as unknown as Record<string, unknown>)['__messages'] = messages;
    window.addEventListener('message', (event) => messages.push(event.data));
  });

  await page.evaluate((srcdoc) => {
    const iframe = document.createElement('iframe');
    iframe.id = 'board';
    iframe.setAttribute('sandbox', 'allow-same-origin');
    iframe.setAttribute('srcdoc', srcdoc);
    iframe.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;border:0;margin:0';
    document.body.appendChild(iframe);
  }, boardSrcdoc(BOARD_SVG));

  const iframe = page.locator('#board');
  await expect(iframe).toHaveAttribute('sandbox', 'allow-same-origin');

  await page.waitForFunction(() => {
    const frame = document.querySelector<HTMLIFrameElement>('#board');
    return (
      frame?.contentDocument?.readyState === 'complete' &&
      !!frame.contentDocument.querySelector('svg')
    );
  });

  const view = await page.evaluate(() => {
    const frame = document.querySelector<HTMLIFrameElement>('#board')!;
    const doc = frame.contentDocument!;
    const win = frame.contentWindow!;

    const rect = doc.querySelector<SVGRectElement>('[data-zone="a"]')!;
    const circle = doc.querySelector<SVGCircleElement>('[data-zone="b"]')!;
    const axis = doc.querySelector<SVGPathElement>('path[data-axis="x"]')!;

    const zoneAt = (element: SVGGraphicsElement): string | null => {
      const box = element.getBBox();
      const ctm = element.getScreenCTM()!;
      const point = new DOMPoint(box.x + box.width / 2, box.y + box.height / 2).matrixTransform(
        ctm,
      );
      const hit = doc
        .elementsFromPoint(point.x, point.y)
        .map((node) => node.closest('[data-zone]'))
        .find((node): node is Element => node !== null);
      return hit?.getAttribute('data-zone') ?? null;
    };

    const fillBefore = win.getComputedStyle(rect).fill;
    rect.setAttribute('data-active', '');
    const fillAfter = win.getComputedStyle(rect).fill;

    const axisLength = axis.getTotalLength();
    const start = axis.getPointAtLength(0);
    const end = axis.getPointAtLength(axisLength);

    // An inline onclick handler would run on this dispatch if scripts were allowed.
    // The frame's own constructor, so the event belongs to the frame's realm.
    const frameGlobals = win as Window & typeof globalThis;
    rect.dispatchEvent(new frameGlobals.MouseEvent('click', { bubbles: true }));

    const parent = window as unknown as Record<string, unknown>;
    const frameWindow = win as unknown as Record<string, unknown>;

    return {
      zoneA: zoneAt(rect),
      zoneB: zoneAt(circle),
      fillBefore,
      fillAfter,
      axisLength,
      axisStart: { x: start.x, y: start.y },
      axisEnd: { x: end.x, y: end.y },
      pwnedParent: parent['__pwnedParent'],
      pwnedFrame: frameWindow['__pwnedFrame'],
      pwnedHandler: parent['__pwnedHandler'],
      messages: parent['__messages'],
    };
  });

  expect(view.zoneA).toBe('a');
  expect(view.zoneB).toBe('b');
  expect(view.fillBefore).toBe('rgb(1, 2, 3)');
  expect(view.fillAfter).toBe('rgb(4, 5, 6)');
  expect(view.axisLength).toBeCloseTo(180, 3);
  expect(view.axisStart.x).toBeCloseTo(10, 3);
  expect(view.axisStart.y).toBeCloseTo(90, 3);
  expect(view.axisEnd.x).toBeCloseTo(190, 3);
  expect(view.axisEnd.y).toBeCloseTo(90, 3);

  expect(view.pwnedParent).toBeUndefined();
  expect(view.pwnedFrame).toBeUndefined();
  expect(view.pwnedHandler).toBeUndefined();
  expect(view.messages).toEqual([]);

  // `data:` images are allowed by the CSP and still load.
  await page.waitForFunction(() => {
    const frame = document.querySelector<HTMLIFrameElement>('#board');
    const image = frame?.contentDocument?.querySelector<HTMLImageElement>('[data-data-image]');
    return !!image && image.complete && image.naturalWidth > 0;
  });

  // Give any leak that bypassed the CSP a moment to reach the router before counting.
  await page.waitForTimeout(400);
  expect(evilRequests).toEqual([]);
});
