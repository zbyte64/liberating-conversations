/**
 * The one place gallery pins map severity to colour, shared by the markers on a preview and the
 * list in the feedback panel.
 */
import type { PinSeverity } from './feedback.js';

export const SEVERITY_CLASS: Readonly<Record<PinSeverity, string>> = Object.freeze({
  blocker: 'bg-error text-error-content',
  major: 'bg-warning text-warning-content',
  minor: 'bg-info text-info-content',
  nit: 'bg-base-content text-base-100',
});
