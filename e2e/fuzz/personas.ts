import { devices, type BrowserContextOptions } from '@playwright/test';

import { randomName, type Rng } from '../../packages/examples/src/fuzz.js';
import type { DeviceName, Persona, Seat } from './types';

const DEVICES: Record<DeviceName, BrowserContextOptions> = {
  desktop: { viewport: { width: 1280, height: 800 } },
  laptop: { viewport: { width: 1440, height: 900 } },
  tablet: { viewport: { width: 820, height: 1180 }, hasTouch: true },
  phone: {
    viewport: devices['Pixel 7'].viewport,
    deviceScaleFactor: devices['Pixel 7'].deviceScaleFactor,
    isMobile: true,
    hasTouch: true,
  },
};

export function contextOptions(persona: Persona): BrowserContextOptions {
  return { ...DEVICES[persona.device], colorScheme: persona.colorScheme };
}

/** The random room for a seed: the host plus 0..maxGuests guests, in RNG order. */
export function randomRoom(rng: Rng, maxGuests: number): Persona[] {
  const device = (host: boolean): DeviceName =>
    rng.weighted<DeviceName>([
      ['desktop', 4],
      ['laptop', 2],
      ['tablet', 2],
      ['phone', host ? 1 : 4],
    ]);
  const scheme = (): 'light' | 'dark' => (rng.chance(0.5) ? 'light' : 'dark');
  const host: Persona = {
    name: 'Hosty',
    device: device(true),
    colorScheme: scheme(),
    late: false,
  };
  const guests = Array.from({ length: rng.int(0, maxGuests) }, () => ({
    name: randomName(rng),
    device: device(false),
    colorScheme: scheme(),
    late: rng.chance(0.25),
  }));
  return [host, ...guests];
}

/** A page/persona label for failure evidence. */
export function personaLabelOf(seats: readonly Seat[], who: number | null): string | null {
  if (who === null) return null;
  const persona = seats[who]?.persona;
  if (!persona) return null;
  return who === 0
    ? `${persona.name} (facilitator, ${persona.device}, ${persona.colorScheme})`
    : `${persona.name} (${persona.device}, ${persona.colorScheme})`;
}
