/**
 * Session export: the review document (JSON) and the human document (Markdown), plus the
 * clipboard summary.
 *
 * Pure module: no DOM, no clock. `exportedAt` is supplied by the caller so a golden test can
 * pin the text, and so the export panel can capture one timestamp when it opens. The JSON is
 * the full event log plus a snapshot; importing it replays whatever the log does not already
 * cover onto the snapshot, which is why a participant's partial log still reviews completely:
 * `snapshot.state.outputs` carries every value the session produced.
 */
export {
  SESSION_FILE_FORMAT,
  SESSION_FILE_VERSION,
  exportSessionJson,
  importSessionJson,
  reviewState,
  type SessionFile,
} from './format.js';
export { exportSessionMarkdown } from './markdown.js';
export { sessionSummaryText } from './summary.js';
