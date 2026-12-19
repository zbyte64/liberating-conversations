import { describe, expect, it } from 'vitest';

import { axisTemplateOf, boardTemplateOf } from '#lib/surfaces/layout';
import type { AxisTemplate, BoardTemplate, TemplateText } from '#lib/surfaces/template';

const AGREEMENT = boardTemplateOf({
  kind: 'scene',
  scene: 'nested-corners',
  zones: [
    { id: 'simple', label: 'Simple' },
    { id: 'complicated', label: 'Complicated' },
    { id: 'complex', label: 'Complex' },
    { id: 'chaotic', label: 'Chaotic' },
  ],
  x: { low: 'Close to certainty', high: 'Far from certainty →' },
  y: { low: 'Close to agreement', high: '↑ Far from agreement' },
}) as BoardTemplate;

const SPECTRUM = axisTemplateOf({
  kind: 'spectrum',
  id: 'stance',
  low: 'Strongly disagree',
  high: 'Strongly agree',
}) as AxisTemplate;

function textsOf(template: BoardTemplate | AxisTemplate): readonly TemplateText[] {
  return template.texts ?? [];
}

describe('Agreement & Certainty axis labels', () => {
  it('puts "far from agreement" at the top-left and "close to agreement" at the bottom-left', () => {
    const texts = textsOf(AGREEMENT);
    const high = texts.find((text) => text.text === '↑ Far from agreement');
    const low = texts.find((text) => text.text === 'Close to agreement');
    expect(high).toBeDefined();
    expect(low).toBeDefined();
    expect(high?.rotate).toBeUndefined();
    expect(low?.rotate).toBeUndefined();
    expect(high?.anchor).toBe('start');
    expect(low?.anchor).toBe('start');
    expect(high?.at.x).toBeCloseTo(low?.at.x ?? 0);
    expect(high?.at.y ?? 1).toBeLessThan(low?.at.y ?? 0);
  });

  it('keeps the agreement-axis words clear of the certainty-axis words along the bottom', () => {
    const texts = textsOf(AGREEMENT);
    const high = texts.find((text) => text.text === '↑ Far from agreement');
    const low = texts.find((text) => text.text === 'Close to agreement');
    const certaintyLow = texts.find((text) => text.text === 'Close to certainty');
    const certaintyHigh = texts.find((text) => text.text === 'Far from certainty →');
    expect(certaintyLow).toBeDefined();
    expect(certaintyHigh).toBeDefined();
    expect(high?.at.y ?? 1).toBeGreaterThan(0);
    expect(low?.at.y ?? 0).toBeGreaterThan(0.8);
    // A small label is about 20/625 of the board tall: keep the top word off the bottom word
    // and the bottom word off the x-axis row.
    expect(low?.at.y ?? 1).toBeGreaterThan((high?.at.y ?? 1) + 0.04);
    expect(low?.at.y ?? 1).toBeLessThan((certaintyLow?.at.y ?? 0) - 0.04);
    expect(high?.at.y ?? 1).toBeLessThan((certaintyLow?.at.y ?? 0) - 0.04);
    expect(certaintyHigh?.at.y).toBeCloseTo(certaintyLow?.at.y ?? 0);
  });
});

describe('Spectrogram labels', () => {
  it('moves the fold and end labels above the line, with long end words on two lines', () => {
    const texts = textsOf(SPECTRUM);
    const fold = texts.find((text) => text.text === 'the fold');
    const low = texts.find((text) => text.text.startsWith('Strongly'));
    const high = texts.find((text) => text.text.startsWith('Strongly') && text !== low);
    expect(fold?.at.y).toBeLessThan(0.5);
    expect(low?.text).toBe('Strongly\ndisagree');
    expect(high?.text).toBe('Strongly\nagree');
    expect(low?.at.y).toBeLessThan(0.5);
    expect(high?.at.y).toBeLessThan(0.5);
  });

  it('keeps stop labels above the axis line', () => {
    const spectrum = axisTemplateOf({
      kind: 'spectrum',
      id: 'stance',
      low: 'No',
      high: 'Yes',
      stops: ['No', 'Unsure', 'Yes'],
    }) as AxisTemplate;
    const stops = textsOf(spectrum).filter(
      (text) => text.size === 'small' && text.text !== 'the fold',
    );
    expect(stops.length).toBeGreaterThanOrEqual(3);
    for (const stop of stops) expect(stop.at.y).toBeLessThan(0.62);
  });
});
