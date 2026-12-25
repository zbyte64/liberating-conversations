import { describe, expect, it } from 'vitest';

import {
  feedbackDate,
  formatFeedbackJson,
  formatFeedbackMarkdown,
  formatPinLine,
  groupFeedback,
  nextPinNumber,
  type FeedbackDocument,
  type FeedbackPin,
  type PointPin,
  type ScreenPin,
} from './feedback.js';

function pin(overrides: Partial<PointPin> = {}): PointPin {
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
    ...(overrides.rect !== undefined ? { rect: overrides.rect } : {}),
    ...(overrides.board !== undefined ? { board: overrides.board } : {}),
  };
}

function screenPin(overrides: Partial<ScreenPin> = {}): ScreenPin {
  return {
    scope: 'screen',
    id: overrides.id ?? 'screen-1',
    screenId: overrides.screenId ?? '1-2-4-all/3.1/participant-desktop-light',
    number: overrides.number ?? 1,
    comment: overrides.comment ?? 'I have to scroll to take part.',
    severity: overrides.severity ?? 'blocker',
    ...(overrides.tag !== undefined ? { tag: overrides.tag } : {}),
    ...(overrides.board !== undefined ? { board: overrides.board } : {}),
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

  it('puts the element box and board overflow on an indented context line', () => {
    const lines = formatPinLine(
      pin({
        tag: 'flow',
        rect: { x: 96, y: 322, width: 410, height: 36 },
        board: { scrollTop: 400, scrollHeight: 1800, clientHeight: 820 },
      }),
    ).split('\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/— tag: flow$/);
    expect(lines[1]).toBe(
      '  - element 96,322 410×36 · board scrolled 400px of 1800px in a 820px view (580px below)',
    );
  });

  it('says the board fits when it does not overflow', () => {
    const line = formatPinLine(
      pin({ board: { scrollTop: 0, scrollHeight: 700, clientHeight: 700 } }),
    );
    expect(line.split('\n')[1]).toBe('  - board fits (700px view, no scroll)');
  });

  it('prints a whole-screen pin with no position', () => {
    const lines = formatPinLine(
      screenPin({ tag: 'flow', board: { scrollTop: 0, scrollHeight: 1500, clientHeight: 800 } }),
    ).split('\n');
    expect(lines[0]).toBe(
      '- [blocker] (#1 · whole screen) I have to scroll to take part. — tag: flow',
    );
    expect(lines[1]).toBe('  - board scrolled 0px of 1500px in a 800px view (700px below)');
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

  it('names each screen’s step, viewer persona and frame path', () => {
    const screens = groupFeedback([
      pin({ id: 'f', screenId: 'consent-round/2.1/facilitator-desktop-light' }),
      pin({ id: 'p', screenId: 'consent-round/2.1/participant-phone-dark' }),
    ])[0]?.screens;
    expect(screens?.[0]).toMatchObject({
      stepTitle: '2 · Quick reactions',
      viewer: { id: 'facilitator', name: 'Maya Chen', role: 'facilitator' },
      framePath: '/gallery/frame/consent-round/2.1/facilitator-desktop-light',
    });
    expect(screens?.[1]?.viewer).toEqual({
      id: 'participant',
      name: 'Devon Brooks',
      role: 'participant',
    });
  });

  it('names the round of a later round', () => {
    const screen = groupFeedback([pin({ screenId: 'consent-round/1.2/participant-phone-dark' })])[0]
      ?.screens[0];
    expect(screen?.stepTitle).toBe('1 · Clarifying questions (round 2)');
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
      {
        pins: [
          pin({ id: 'p1', number: 1 }),
          pin({
            id: 'p2',
            screenId: 'consent-round/2.1/facilitator-desktop-light',
            number: 1,
            comment: 'Button is clipped.',
          }),
        ],
      },
      { date: '2026-12-24', origin: 'http://localhost:5173' },
    );
    expect(markdown).toContain('# Gallery feedback — 2026-12-24');
    expect(markdown).toContain('structureId/step.round/viewer-device-theme');
    expect(markdown).toContain('## Consent Round (`consent-round`)');
    expect(markdown).toContain('### `consent-round/2.1/participant-phone-dark`');
    expect(markdown).toContain(
      '### `consent-round/2.1/facilitator-desktop-light`\n\n' +
        'Step 2 · Quick reactions · viewer Maya Chen (facilitator) · ' +
        'frame <http://localhost:5173/gallery/frame/consent-round/2.1/facilitator-desktop-light>\n',
    );
    expect(markdown).toContain('Button is clipped.');
    expect(markdown).not.toContain('## General notes');
  });

  it('renders the general notes before the scheme and every screen', () => {
    const markdown = formatFeedbackMarkdown(
      { pins: [pin()], notes: '  Sticky notes change size between scenes.\n\nStack replies.  ' },
      { date: '2026-12-24' },
    );
    const notesAt = markdown.indexOf(
      '## General notes\n\nSticky notes change size between scenes.',
    );
    expect(notesAt).toBeGreaterThan(0);
    expect(markdown).toContain('between scenes.\n\nStack replies.\n');
    expect(notesAt).toBeLessThan(markdown.indexOf('Screen IDs are'));
    expect(notesAt).toBeLessThan(markdown.indexOf('## Consent Round'));
  });

  it('writes an empty markdown note when there are no pins', () => {
    const markdown = formatFeedbackMarkdown({ pins: [] }, { date: '2026-12-24' });
    expect(markdown).toContain('No pins recorded.');
  });

  it('serialises the same grouped structure as JSON, with notes and screen context', () => {
    const pins: FeedbackPin[] = [
      pin({
        tag: 'copy',
        rect: { x: 1, y: 2, width: 3, height: 4 },
        board: { scrollTop: 10, scrollHeight: 900, clientHeight: 600 },
      }),
      screenPin({ screenId: 'consent-round/2.1/participant-phone-dark', number: 2 }),
    ];
    const document = JSON.parse(
      formatFeedbackJson(
        { pins, notes: 'Overall fine.' },
        { date: '2026-12-24', origin: 'http://localhost:5173' },
      ),
    ) as FeedbackDocument;
    expect(document.date).toBe('2026-12-24');
    expect(document.notes).toBe('Overall fine.');
    expect(document.scheme).toContain('structureId/step.round/viewer-device-theme');
    expect(document.groups[0]?.structureId).toBe('consent-round');
    const screen = document.groups[0]?.screens[0];
    expect(screen).toMatchObject({
      screenId: 'consent-round/2.1/participant-phone-dark',
      stepTitle: '2 · Quick reactions',
      viewer: { name: 'Devon Brooks', role: 'participant' },
      frameUrl: 'http://localhost:5173/gallery/frame/consent-round/2.1/participant-phone-dark',
    });
    expect(screen?.pins[0]).toMatchObject({
      tag: 'copy',
      rect: { x: 1, y: 2, width: 3, height: 4 },
      board: { scrollTop: 10, scrollHeight: 900, clientHeight: 600 },
    });
    expect(screen?.pins[1]).toMatchObject({ scope: 'screen', number: 2 });
    expect(screen?.pins[1]).not.toHaveProperty('x');
  });

  it('formats the local date and the next pin number', () => {
    expect(feedbackDate(new Date(2026, 11, 24, 10, 30))).toBe('2026-12-24');
    expect(nextPinNumber([])).toBe(1);
    expect(nextPinNumber([pin({ number: 1 }), screenPin({ number: 4 })])).toBe(5);
  });

  it('groups a builder screen under a Builder group', () => {
    const groups = groupFeedback([
      pin({ screenId: 'builder/empty/facilitator-desktop-light', id: 'builder-pin' }),
    ]);
    expect(groups.map((group) => group.structureId)).toEqual(['builder/empty']);
    expect(groups[0]?.title).toBe('Builder: empty');
    expect(groups[0]?.screens[0]?.screenId).toBe('builder/empty/facilitator-desktop-light');
    expect(groups[0]?.screens[0]?.stepTitle).toBe('');
    expect(groups[0]?.screens[0]?.viewer).toEqual({
      id: 'facilitator',
      name: 'Builder',
      role: 'builder',
    });
    const markdown = formatFeedbackMarkdown({ pins: groups[0]?.screens[0]?.pins ?? [] });
    expect(markdown).toContain('Builder: empty');
    expect(markdown).toContain(
      'viewer Builder (builder) · frame </gallery/frame/builder/empty/facilitator-desktop-light>',
    );
  });
});
