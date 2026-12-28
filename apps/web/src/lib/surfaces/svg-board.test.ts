import { describe, expect, it } from 'vitest';

import { textBounds, zoneBounds, zonesAtPage } from './svg-board';

/**
 * A board frame mid-swap (a reload or a new `srcdoc`): it has a document, but that document has
 * no root yet. The fuzz walk caught a tablet's room crashing to the error page here.
 */
function swappingFrame(): HTMLIFrameElement {
  const doc = {
    documentElement: null,
    querySelector: () => null,
    querySelectorAll: () => [],
    elementsFromPoint: () => [],
  };
  return {
    contentDocument: doc,
    clientWidth: 320,
    clientHeight: 200,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 320, height: 200 }),
  } as unknown as HTMLIFrameElement;
}

describe('a board frame whose document has no root yet', () => {
  it('reads as not loaded instead of throwing', () => {
    const frame = swappingFrame();
    expect(textBounds(frame)).toEqual([]);
    expect(zoneBounds(frame, 'simple')).toBeNull();
    expect(zonesAtPage(frame, 10, 10)).toEqual([]);
  });
});
