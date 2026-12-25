import { describe, expect, it } from 'vitest';

import { DEVICES, formatScreenId, parseScreenId, themeName, type ScreenId } from './screen-id.js';

describe('screen IDs', () => {
  const base: ScreenId = {
    kind: 'room',
    structureId: 'consent-round',
    stepIndex: 2,
    round: 1,
    viewer: 'participant',
    device: 'phone',
    theme: 'dark',
  };

  it('formats the documented scheme', () => {
    expect(formatScreenId(base)).toBe('consent-round/2.1/participant-phone-dark');
  });

  it('round-trips every device, theme and viewer shape', () => {
    const viewers = [
      'facilitator',
      'participant',
      'participant-devon',
      'participant-maya-b',
    ] as const;
    for (const viewer of viewers) {
      for (const device of ['phone', 'tablet', 'desktop'] as const) {
        for (const theme of ['light', 'dark'] as const) {
          const screen: ScreenId = { ...base, viewer, device, theme };
          expect(parseScreenId(formatScreenId(screen))).toEqual(screen);
        }
      }
    }
  });

  it('keeps multi-digit steps and rounds', () => {
    const screen: ScreenId = { ...base, stepIndex: 12, round: 3 };
    expect(formatScreenId(screen)).toBe('consent-round/12.3/participant-phone-dark');
    expect(parseScreenId(formatScreenId(screen))).toEqual(screen);
  });

  it('formats and round-trips a builder screen ID', () => {
    const screen: ScreenId = {
      kind: 'builder',
      scenario: 'one-structure',
      viewer: 'facilitator',
      device: 'desktop',
      theme: 'light',
    };
    expect(formatScreenId(screen)).toBe('builder/one-structure/facilitator-desktop-light');
    expect(parseScreenId(formatScreenId(screen))).toEqual(screen);
  });

  it('uses the exact device viewports from the gallery brief', () => {
    expect(DEVICES.phone).toMatchObject({ width: 390, height: 844 });
    expect(DEVICES.tablet).toMatchObject({ width: 820, height: 1180 });
    expect(DEVICES.desktop).toMatchObject({ width: 1440, height: 900 });
  });

  it('maps gallery themes to daisyUI theme names', () => {
    expect(themeName('light')).toBe('libcon-day');
    expect(themeName('dark')).toBe('libcon-night');
  });

  it.each([
    '',
    'consent-round',
    'consent-round/2.1',
    'consent-round/2/participant-phone-dark',
    'consent-round/2.0/participant-phone-dark',
    'consent-round/2.1/participant-phone-dark/extra',
    'consent-round/2.1/observer-phone-dark',
    'consent-round/2.1/participant-watch-dark',
    'consent-round/2.1/participant-phone-sepia',
    'bad id/2.1/participant-phone-dark',
    'builder',
    'builder/empty',
    'builder//facilitator-phone-dark',
    'builder/empty/facilitator-phone-sepia',
    'builder/empty/observer-phone-dark',
    'builder/empty/extra/facilitator-phone-dark',
  ])('rejects malformed id %j', (raw) => {
    expect(parseScreenId(raw)).toBeNull();
  });
});
