import { test } from '@playwright/test';

// Host loss and refresh rejoin are parked in `.cache/wip-phase4/host-loss.spec.ts` while the
// granular units pin the rules (see the lead's order): this file exists only so the suite keeps
// a stable count until they move back into `e2e/`.
test.skip('host loss and rejoin (parked: covered by units until moved back)', () => {});
