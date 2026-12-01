/**
 * A bounded, always-on trace of what this browser's room did, for a failing browser test or a
 * person debugging a session.
 *
 * The problem it solves is the one the Phase 4 browser tests kept hitting: a multi-context
 * Playwright run fails with "the role line says participant", and the interesting part — who
 * won the election, which socket the page follows, whether the claim reached the host — is
 * three event handlers away from anything the DOM shows. Console lines are not enough: they
 * are unbounded, they drown the useful ones, and a page that has been closed or backgrounded
 * stops delivering them.
 *
 * So the app records a small ring buffer of named events (the last {@link TRACE_LIMIT}), and
 * exposes it as `window.__libcon` for a test to read *after* the fact. Recording is cheap and
 * silent: no console output, no network, no storage. It is dropped with the page.
 */

/** How many events the ring buffer keeps. A failing test reads the tail, not the history. */
export const TRACE_LIMIT = 400;

/** One traced event: what happened, and the detail that makes it identifiable. */
export interface TraceEntry {
  /** Milliseconds since the epoch, on this browser's clock (compare within one page). */
  readonly at: number;
  /** Where it happened: a module name (`flow`, `room`, `transport`) or a body type. */
  readonly source: string;
  /** The detail, already flattened to one string (a socket id, a step title, a reason). */
  readonly detail: string;
  /**
   * How many times this exact event repeated in a row. A feedback loop must not evict the
   * history that explains it: the burst becomes one line, and the count is the diagnosis.
   */
  readonly count: number;
}

const entries: TraceEntry[] = [];

/** Flatten a detail argument to one line: a string, or a JSON object without whitespace. */
function flatten(detail: string | Record<string, unknown> | undefined): string {
  if (detail === undefined) return '';
  if (typeof detail === 'string') return detail;
  try {
    return JSON.stringify(detail);
  } catch {
    return String(detail);
  }
}

/** Live listeners: a CLI (`--verbose`), a test, or a console bridge can print as it happens. */
const sinks = new Set<(entry: TraceEntry) => void>();

/**
 * Observe every traced event as it is recorded. Returns an unsubscribe. A throwing sink is
 * ignored: observability must never break the thing it observes.
 */
export function onTrace(listener: (entry: TraceEntry) => void): () => void {
  sinks.add(listener);
  return () => sinks.delete(listener);
}

/** Record one event. A repeat of the previous event folds into it; older entries age out. */
export function trace(
  source: string,
  detail?: string | Record<string, unknown>,
  now = Date.now(),
): void {
  const line = flatten(detail);
  const last = entries.at(-1);
  if (last !== undefined && last.source === source && last.detail === line) {
    entries[entries.length - 1] = { ...last, at: now, count: last.count + 1 };
    return;
  }
  const entry: TraceEntry = { at: now, source, detail: line, count: 1 };
  entries.push(entry);
  if (entries.length > TRACE_LIMIT) entries.splice(0, entries.length - TRACE_LIMIT);
  for (const sink of sinks) {
    try {
      sink(entry);
    } catch {
      // A failing observer is not the session's problem.
    }
  }
}

/** The last `limit` events, oldest first. */
export function traceTail(limit = 60): TraceEntry[] {
  const start = Math.max(0, entries.length - Math.max(1, limit));
  return entries.slice(start);
}

/** The last `limit` events as one line each (what a failure attachment wants). */
export function traceText(limit = 60): string {
  return traceTail(limit)
    .map((entry) => {
      const line = `${entry.at} ${entry.source} ${entry.detail}`.trimEnd();
      return entry.count > 1 ? `${line} (x${entry.count})` : line;
    })
    .join('\n');
}

/** Drop everything (tests; a page never needs this). */
export function traceClear(): void {
  entries.length = 0;
}

/** The surface exposed on `window.__libcon` for a browser test to read. */
export interface DiagnosticsApi {
  tail(limit?: number): TraceEntry[];
  text(limit?: number): string;
  clear(): void;
}

/** Expose the trace on `window.__libcon` (the page's onMount; idempotent). */
export function exposeDiagnostics(
  target: { __libcon?: DiagnosticsApi } = globalThis as { __libcon?: DiagnosticsApi },
): void {
  target.__libcon = { tail: traceTail, text: traceText, clear: traceClear };
}
