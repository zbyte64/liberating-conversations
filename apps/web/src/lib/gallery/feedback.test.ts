import { describe, expect, it } from 'vitest';

import {
  feedbackDate,
  formatFeedbackJson,
  formatFeedbackMarkdown,
  formatPinLine,
  groupFeedback,
  nextPinNumber,
  type FeedbackPin,
} from './feedback.js';

function pin(overrides: Partial<FeedbackPin> = {}): FeedbackPin {
  return {
    id: overrides.id ?? 'pin-1',
    screenId: overrides.screenId ?? 'consent-round/2.1/participant-phone-dark',
    number: overrides.number ?? 1,
    x: overrides.x ?? 120,
    y: overrides.y ?? 340,
    selector: overrides.selector ?? '[data-testid="step-title"]',
    text: overrides.text ?? 'Clarifying questions',
    comment: overrides.comment ?? 'The title wraps badly.',
    severity: overrides.severity ?? 'major',
    ...(overrides.tag !== undefined ? { tag: overrides.tag } : {}),
  };
}

describe('feedback formatting', () => {
  it('prints one pin in the documented line shape', () => {
    expect(formatPinLine(pin())).toBe(
      '- [major] (#1 @ 120,340 → [data-testid="step-title"] "Clarifying questions") The title wraps badly.',
    );
  });

  it('includes an optional tag without losing the documented prefix', () => {
    expect(formatPinLine(pin({ tag: 'layout' }))).toMatch(
      /\) The title wraps badly\. — tag: layout$/,
    );
  });

  it('groups by structure, then step.round, then pin number', () => {
    const pins = [
      pin({ id: 'b', screenId: 'check-in/0.1/facilitator-desktop-light', number: 2 }),
      pin({ id: 'a', screenId: 'consent-round/2.1/participant-phone-dark', number: 2 }),
      pin({ id: 'c', screenId: 'consent-round/1.1/participant-phone-dark', number: 1 }),
      pin({ id: 'd', screenId: 'consent-round/2.1/participant-phone-dark', number: 1 }),
      pin({ id: 'e', screenId: 'consent-round/2.1/facilitator-desktop-light', number: 3 }),
    ];
    const groups = groupFeedback(pins);
    expect(groups.map((group) => group.structureId)).toEqual(['check-in', 'consent-round']);
    const consent = groups[1];
    expect(consent?.title).toBe('Consent Round');
    expect(consent?.screens.map((screen) => screen.screenId)).toEqual([
      'consent-round/1.1/participant-phone-dark',
      'consent-round/2.1/facilitator-desktop-light',
      'consent-round/2.1/participant-phone-dark',
    ]);
    expect(consent?.screens[2]?.pins.map((entry) => entry.number)).toEqual([1, 2]);
  });

  it('orders numeric steps and rounds, not strings', () => {
    const pins = [
      pin({ id: 'slow', screenId: 'consent-round/2.1/participant-phone-dark' }),
      pin({ id: 'step10', screenId: 'consent-round/10.1/participant-phone-dark' }),
      pin({ id: 'round2', screenId: 'consent-round/1.2/participant-phone-dark' }),
    ];
    const screens = groupFeedback(pins)[0]?.screens.map((screen) => screen.screenId);
    expect(screens).toEqual([
      'consent-round/1.2/participant-phone-dark',
      'consent-round/2.1/participant-phone-dark',
      'consent-round/10.1/participant-phone-dark',
    ]);
  });

  it('escapes quotes, backslashes and line breaks in the markdown', () => {
    const line = formatPinLine(
      pin({
        selector: '[data-testid="a b"]',
        text: 'He said "hello" \\o/',
        comment: 'first line\nsecond line',
      }),
    );
    expect(line).toContain('→ [data-testid="a b"] "He said \\"hello\\" \\\\o/"');
    expect(line).toContain('first line\\nsecond line');
    expect(line.split('\n')).toHaveLength(1);
  });

  it('writes a header explaining the screen ID scheme and every screen group', () => {
    const markdown = formatFeedbackMarkdown(
      [
        pin({ id: 'p1', number: 1 }),
        pin({
          id: 'p2',
          screenId: 'consent-round/2.1/facilitator-desktop-light',
          number: 1,
          comment: 'Button is clipped.',
        }),
      ],
      { date: '2026-12-24' },
    );
    expect(markdown).toContain('# Gallery feedback — 2026-12-24');
    expect(markdown).toContain('structureId/step.round/viewer-device-theme');
    expect(markdown).toContain('## Consent Round (`consent-round`)');
    expect(markdown).toContain('### `consent-round/2.1/participant-phone-dark`');
    expect(markdown).toContain('### `consent-round/2.1/facilitator-desktop-light`');
    expect(markdown).toContain('Button is clipped.');
  });

  it('writes an empty markdown note when there are no pins', () => {
    const markdown = formatFeedbackMarkdown([], { date: '2026-12-24' });
    expect(markdown).toContain('No pins recorded.');
  });

  it('serialises the same grouped structure as JSON', () => {
    const document = JSON.parse(
      formatFeedbackJson([pin({ tag: 'copy' })], { date: '2026-12-24' }),
    ) as {
      date: string;
      scheme: string;
      groups: { structureId: string; screens: { screenId: string; pins: FeedbackPin[] }[] }[];
    };
    expect(document.date).toBe('2026-12-24');
    expect(document.scheme).toContain('structureId/step.round/viewer-device-theme');
    expect(document.groups[0]?.structureId).toBe('consent-round');
    expect(document.groups[0]?.screens[0]?.screenId).toBe(
      'consent-round/2.1/participant-phone-dark',
    );
    expect(document.groups[0]?.screens[0]?.pins[0]?.tag).toBe('copy');
  });

  it('formats the local date and the next pin number', () => {
    expect(feedbackDate(new Date(2026, 11, 24, 10, 30))).toBe('2026-12-24');
    expect(nextPinNumber([])).toBe(1);
    expect(nextPinNumber([pin({ number: 1 }), pin({ number: 4 })])).toBe(5);
  });

  it('groups a builder screen under a Builder group', () => {
    const groups = groupFeedback([
      pin({ screenId: 'builder/empty/facilitator-desktop-light', id: 'builder-pin' }),
    ]);
    expect(groups.map((group) => group.structureId)).toEqual(['builder/empty']);
    expect(groups[0]?.title).toBe('Builder: empty');
    expect(groups[0]?.screens[0]?.screenId).toBe('builder/empty/facilitator-desktop-light');
    expect(formatFeedbackMarkdown(groups[0]?.screens[0]?.pins ?? [])).toContain('Builder: empty');
  });
});
