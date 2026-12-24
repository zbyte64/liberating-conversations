/**
 * Build `.cache/fuzz/sweep/report.html` from the per-structure sweep JSON files.
 *
 * Usage:
 *   node --experimental-strip-types e2e/fuzz/sweep-report.ts [sweepDir]
 *
 * The report has a Failure clusters table (one row per shared failure signature) above a
 * structure × check matrix. A failing matrix cell's tooltip is its first message, and every
 * cell links to that structure's evidence directory (its index.html when present, else
 * report.json).
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

interface SweepFailure {
  readonly at: string;
  readonly check: string;
  readonly who: number | null;
  readonly message: string;
  readonly fromSurface?: string | null;
  readonly toSurface?: string | null;
  readonly fromContext?: string | null;
  readonly toContext?: string | null;
  readonly dw?: number | null;
  readonly dh?: number | null;
  readonly page?: string | null;
  readonly selector?: string | null;
  readonly text?: string | null;
  readonly rects?: readonly { x: number; y: number; width: number; height: number }[] | null;
  readonly count?: number;
}

interface SweepResult {
  readonly structureId: string;
  readonly status: 'passed' | 'failed';
  readonly failures: readonly SweepFailure[];
  readonly markersPosted?: number;
  readonly markerSteps?: readonly string[];
  readonly statesObserved?: number;
}

interface FailureGeometry {
  readonly fromSurface: string;
  readonly toSurface: string;
  readonly fromContext: string;
  readonly toContext: string;
  readonly dw: number | null;
  readonly dh: number | null;
}

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const sweepDir = path.resolve(process.argv[2] ?? path.join(ROOT, '.cache/fuzz/sweep'));
const CHECKS = [
  'persistence',
  'size-own',
  'size-others',
  'content',
  'card-contract',
  'coverage',
  'occlusion',
  'containment',
  'contrast',
  'targets',
  'affordance',
  'face-rule',
  'content-sanity',
  'stale-draft',
  'privacy',
  'navigation/other',
] as const;

const KNOWN_CHECKS = new Set<string>(CHECKS.filter((check) => check !== 'navigation/other'));

const escapeHtml = (text: string): string =>
  text.replace(
    /[&<>"]/g,
    (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char] ?? char,
  );

const results: SweepResult[] = existsSync(sweepDir)
  ? readdirSync(sweepDir)
      .filter((name) => name.endsWith('.json'))
      .map((name) => JSON.parse(readFileSync(path.join(sweepDir, name), 'utf8')) as SweepResult)
      .sort((left, right) => left.structureId.localeCompare(right.structureId))
  : [];

const evidenceHref = (structureId: string): string => {
  const base = path.resolve(sweepDir, '..', `structure-${structureId}`);
  if (existsSync(path.join(base, 'index.html'))) return `../structure-${structureId}/index.html`;
  if (existsSync(path.join(base, 'report.json'))) return `../structure-${structureId}/report.json`;
  return `../structure-${structureId}/`;
};

/** Older sweep JSON files predate the geometry fields; recover what the message carries. */
const geometryOf = (failure: SweepFailure): FailureGeometry => {
  let fromContext = failure.fromContext ?? null;
  let toContext = failure.toContext ?? null;
  let dw = failure.dw ?? null;
  let dh = failure.dh ?? null;
  if ((dw === null || dh === null) && failure.message.includes('changed size')) {
    const match = /changed size from (\d+)×(\d+) \(([^)]+)\) to (\d+)×(\d+) \(([^)]+)\)/.exec(
      failure.message,
    );
    if (match) {
      const fromW = Number(match[1]);
      const fromH = Number(match[2]);
      fromContext ??= match[3] ?? null;
      dw ??= Number(match[4]) - fromW;
      dh ??= Number(match[5]) - fromH;
      toContext ??= match[6] ?? null;
    }
  }
  const fromSurface = failure.fromSurface ?? '?';
  const toSurface = failure.toSurface ?? (failure.at.endsWith('.summary') ? 'summary' : '?');
  return {
    fromSurface,
    toSurface,
    fromContext: fromContext ?? '?',
    toContext: toContext ?? '?',
    dw,
    dh,
  };
};

const bucket = (delta: number): number => Math.max(8, Math.round(Math.abs(delta) / 8) * 8);

/** check + surface transition + context transition + dimension change in 8px buckets. */
const signatureOf = (failure: SweepFailure): string => {
  // A visual check's selector is its shared surface (e.g. `p.step-prompt` covered by a
  // diagram across many structures); the geometry fields carry no meaning for it.
  if (failure.selector !== undefined && failure.selector !== null && failure.selector !== '') {
    return `${failure.check} | ${failure.selector}`;
  }
  const geometry = geometryOf(failure);
  const changed: string[] = [];
  if (geometry.dw !== null && Math.abs(geometry.dw) > 2) {
    changed.push(`width ${geometry.dw > 0 ? '+' : '-'}${bucket(geometry.dw)}px`);
  }
  if (geometry.dh !== null && Math.abs(geometry.dh) > 2) {
    changed.push(`height ${geometry.dh > 0 ? '+' : '-'}${bucket(geometry.dh)}px`);
  }
  const dimension =
    changed.length === 2 ? `both (${changed.join(', ')})` : (changed[0] ?? 'no size change');
  return `${failure.check} | ${geometry.fromSurface}→${geometry.toSurface} | ${geometry.fromContext}→${geometry.toContext} | ${dimension}`;
};

interface Cluster {
  readonly signature: string;
  readonly structures: Set<string>;
  readonly failures: { readonly structureId: string; readonly failure: SweepFailure }[];
}

const clusters = new Map<string, Cluster>();
for (const result of results) {
  for (const failure of result.failures) {
    const signature = signatureOf(failure);
    let cluster = clusters.get(signature);
    if (!cluster) {
      cluster = { signature, structures: new Set(), failures: [] };
      clusters.set(signature, cluster);
    }
    cluster.structures.add(result.structureId);
    cluster.failures.push({ structureId: result.structureId, failure });
  }
}

const sortedClusters = [...clusters.values()].sort(
  (left, right) =>
    right.structures.size - left.structures.size ||
    right.failures.length - left.failures.length ||
    left.signature.localeCompare(right.signature),
);

const clusterRows = sortedClusters
  .map((cluster) => {
    const structureLinks = [...cluster.structures]
      .sort()
      .map(
        (structureId) =>
          `<a href="${escapeHtml(evidenceHref(structureId))}">${escapeHtml(structureId)}</a>`,
      )
      .join(', ');
    const example = cluster.failures[0]?.failure.message ?? '';
    return `<tr><td><code>${escapeHtml(cluster.signature)}</code></td><td>${cluster.failures.length}</td><td>${cluster.structures.size}<br><small>${structureLinks}</small></td><td>${escapeHtml(example)}</td></tr>`;
  })
  .join('\n');

const clustersBlock =
  sortedClusters.length === 0
    ? '<p>No failures recorded.</p>'
    : `<table>
<tr><th>signature</th><th>count</th><th>structures affected</th><th>example message</th></tr>
${clusterRows}
</table>`;

const matrixRows = results
  .map((result) => {
    const href = evidenceHref(result.structureId);
    const cells = CHECKS.map((check) => {
      const matches = result.failures.filter((failure) =>
        check === 'navigation/other' ? !KNOWN_CHECKS.has(failure.check) : failure.check === check,
      );
      const failed = matches.length > 0;
      const title = failed ? (matches[0]?.message ?? 'failed') : 'pass';
      const label = failed ? `fail (${matches.length})` : 'pass';
      return `<td class="${failed ? 'fail' : 'pass'}"><a href="${escapeHtml(href)}" title="${escapeHtml(title)}">${label}</a></td>`;
    }).join('');
    const coverageNote =
      result.markersPosted === undefined
        ? ''
        : `<br><small>markers: ${result.markersPosted} · states: ${result.statesObserved ?? 0}</small>`;
    return `<tr><th><a href="${escapeHtml(href)}">${escapeHtml(result.structureId)}</a><br><small>${escapeHtml(result.status)} · ${result.failures.length} failure(s)</small>${coverageNote}</th>${cells}</tr>`;
  })
  .join('\n');

const html = `<!doctype html><meta charset="utf-8"><title>Structure sweep report</title>
<style>
body{font:14px system-ui;margin:16px;color:#111}
table{border-collapse:collapse;min-width:min(100%,56rem);margin-bottom:24px}
th,td{border:1px solid #ccc;padding:6px 8px;text-align:left;vertical-align:top}
th small{font-weight:400;color:#555}
td.pass a{color:#176b2c}
td.fail a{color:#b00020;font-weight:600}
a{text-decoration:none}
</style>
<h1>Structure sweep report</h1>
<p>${results.length} structure(s), from <code>${escapeHtml(path.relative(ROOT, sweepDir) || sweepDir)}</code>. Hover a matrix cell for its first failure message; click for that structure's evidence.</p>
<h2>Failure clusters</h2>
${clustersBlock}
<h2>Structures × checks</h2>
<table>
<tr><th>structure</th>${CHECKS.map((check) => `<th>${escapeHtml(check)}</th>`).join('')}</tr>
${matrixRows}
</table>
`;

mkdirSync(sweepDir, { recursive: true });
const reportPath = path.join(sweepDir, 'report.html');
writeFileSync(reportPath, html);
console.log(`sweep report: ${path.relative(ROOT, reportPath)}`);
