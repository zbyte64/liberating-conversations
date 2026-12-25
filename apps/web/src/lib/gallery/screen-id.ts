/**
 * The gallery's screen ID: one addressable screen in the design review gallery.
 *
 * The ID is plain text so it can be pasted into a note, a filename or a feedback export:
 *
 *   structureId/step.round/viewer-device-theme
 *   consent-round/2.1/participant-phone-dark
 *
 * - `step` is the example frame's 0-based step index; `round` is its 1-based round.
 * - `viewer` is `facilitator`, `participant` (the first participant persona), or
 *   `participant-<personaId>` to act as a specific participant.
 * - `device` fixes the frame viewport: phone 390×844, tablet 820×1180, desktop 1440×900.
 * - `theme` picks the daisyUI theme the frame renders with (`light` or `dark`).
 *
 * The `stress` variant is a query on the frame URL, not part of the ID.
 */

/** Who the screen is rendered for. */
export type ViewerId = 'facilitator' | 'participant' | `participant-${string}`;

/** The viewport a frame is rendered at. */
export type DeviceId = 'phone' | 'tablet' | 'desktop';

/** The daisyUI theme a frame is rendered with. */
export type ThemeId = 'light' | 'dark';

export interface DeviceSpec {
  readonly id: DeviceId;
  readonly label: string;
  readonly width: number;
  readonly height: number;
}

/** The three device viewports, in filter order. */
export const DEVICE_IDS: readonly DeviceId[] = Object.freeze(['phone', 'tablet', 'desktop']);

export const DEVICES: Readonly<Record<DeviceId, DeviceSpec>> = Object.freeze({
  phone: { id: 'phone', label: 'Phone', width: 390, height: 844 },
  tablet: { id: 'tablet', label: 'Tablet', width: 820, height: 1180 },
  desktop: { id: 'desktop', label: 'Desktop', width: 1440, height: 900 },
});

export const THEME_IDS: readonly ThemeId[] = Object.freeze(['light', 'dark']);

export const THEME_LABELS: Readonly<Record<ThemeId, string>> = Object.freeze({
  light: 'Light',
  dark: 'Dark',
});

/** The daisyUI theme name a gallery theme selects. */
export function themeName(theme: ThemeId): 'libcon-day' | 'libcon-night' {
  return theme === 'dark' ? 'libcon-night' : 'libcon-day';
}

/** A parsed screen ID. */
export interface ScreenId {
  readonly structureId: string;
  readonly stepIndex: number;
  readonly round: number;
  readonly viewer: ViewerId;
  readonly device: DeviceId;
  readonly theme: ThemeId;
}

const STRUCTURE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
const STEP_ROUND = /^(\d+)\.(\d+)$/;
const VIEWER = /^(facilitator|participant(?:-[A-Za-z0-9][A-Za-z0-9_-]*)?)$/;

/** True when `value` is a viewer ID this gallery understands. */
export function isViewerId(value: string): value is ViewerId {
  return VIEWER.test(value);
}

/** True when `value` is a device this gallery renders. */
export function isDeviceId(value: string): value is DeviceId {
  return (DEVICE_IDS as readonly string[]).includes(value);
}

/** True when `value` is a theme this gallery renders. */
export function isThemeId(value: string): value is ThemeId {
  return (THEME_IDS as readonly string[]).includes(value);
}

/** Format a screen ID: `structureId/step.round/viewer-device-theme`. */
export function formatScreenId(screen: ScreenId): string {
  return (
    `${screen.structureId}/${screen.stepIndex}.${screen.round}/` +
    `${screen.viewer}-${screen.device}-${screen.theme}`
  );
}

/**
 * Parse a screen ID back into its parts. Returns null for anything malformed so routes can
 * answer 404 instead of rendering a half-understood screen.
 */
export function parseScreenId(raw: string): ScreenId | null {
  const trimmed = raw.trim();
  const parts = trimmed.split('/');
  if (parts.length !== 3) return null;
  const [structureId, stepPart, tail] = parts as [string, string, string];
  if (!STRUCTURE_ID.test(structureId)) return null;
  const stepMatch = STEP_ROUND.exec(stepPart);
  if (stepMatch === null) return null;
  const stepIndex = Number(stepMatch[1]);
  const round = Number(stepMatch[2]);
  if (!Number.isSafeInteger(stepIndex) || !Number.isSafeInteger(round) || round < 1) return null;

  // The viewer may contain hyphens (`participant-maya`), so take theme and device from the
  // right and leave everything before them as the viewer.
  const tokens = tail.split('-');
  if (tokens.length < 3) return null;
  const theme = tokens.at(-1) ?? '';
  const device = tokens.at(-2) ?? '';
  const viewer = tokens.slice(0, -2).join('-');
  if (!isThemeId(theme) || !isDeviceId(device) || !isViewerId(viewer)) return null;

  return { structureId, stepIndex, round, viewer, device, theme };
}
