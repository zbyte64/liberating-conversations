import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { CollectedInvariantError, escapeHtml, firstLine, ROOT } from './case';
import { readView, signature } from './room';
import type { FuzzCase, MarkerTimeline, ShotRow, SweepFailure } from './types';
import type { Run } from './walk';

export async function shoot(run: Run, at: string): Promise<void> {
  if (!run.settings.shots || run.shot.has(at)) return;
  run.shot.add(at);
  run.shotSeq += 1;
  const caption = signature(await readView(run.host));
  const files: ShotRow['files'] = [];
  for (const { who, page } of run.present) {
    const file = `${String(run.shotSeq).padStart(3, '0')}-${at.replace(/\W+/g, '-')}-p${who}.png`;
    // Marker reads and containment checks may have scrolled the stage; a state's shot is its
    // first view (the per-note crops already captured the cards where they sit).
    await page.evaluate(() => {
      for (const element of document.querySelectorAll<HTMLElement>(
        '.stage-board, .stage-board *, .stage-anchor, .stage-dock',
      )) {
        if (element.scrollTop !== 0) element.scrollTop = 0;
        if (element.scrollLeft !== 0) element.scrollLeft = 0;
      }
      const scrolling = document.scrollingElement as HTMLElement | null;
      if (scrolling) {
        if (scrolling.scrollTop !== 0) scrolling.scrollTop = 0;
        if (scrolling.scrollLeft !== 0) scrolling.scrollLeft = 0;
      }
    });
    await page.screenshot({ path: path.join(run.out, file), animations: 'disabled' });
    files.push({ who, file });
  }
  run.shots.push({ seq: run.shotSeq, at, caption, files });
}

export function fuzzCase(run: Run): FuzzCase {
  return {
    version: 1,
    seed: run.seed,
    personas: run.seats.map((seat) => seat.persona),
    builder: run.builder,
    stringFile: run.stringFile,
    actions: run.actions,
  };
}

/** Write every marker's cropped card images, timeline.json and timeline.html. */
export function persistTimelines(run: Run): void {
  if (run.timelinesPersisted) return;
  run.timelinesPersisted = true;
  for (const timeline of run.timelines.values()) {
    if (timeline.entries.length === 0) continue;
    const dir = path.join(run.out, 'cards', timeline.slug);
    mkdirSync(dir, { recursive: true });
    for (const [name, buffer] of timeline.images) writeFileSync(path.join(dir, name), buffer);
    writeFileSync(
      path.join(dir, 'timeline.json'),
      `${JSON.stringify(
        {
          marker: timeline.marker.text,
          structureId: timeline.marker.structureId,
          structureTitle: timeline.marker.structureTitle,
          author: run.seats[timeline.marker.who]?.persona.name ?? '',
          entries: timeline.entries,
        },
        null,
        2,
      )}\n`,
    );
    writeFileSync(path.join(dir, 'timeline.html'), timelineHtml(timeline));
  }
}

export function timelineHtml(timeline: MarkerTimeline): string {
  const rows = timeline.entries
    .map((entry, index) => {
      const image =
        entry.image === ''
          ? ''
          : `<a href="${escapeHtml(entry.image)}"><img src="${escapeHtml(entry.image)}" loading="lazy" alt="card at ${escapeHtml(entry.at)}"></a>`;
      return `<tr><td>${index + 1}</td><td><code>${escapeHtml(entry.at)}</code></td><td>${entry.step === null ? '—' : escapeHtml(entry.step)}</td><td>${entry.round === null ? '—' : String(entry.round)}</td><td>${escapeHtml(entry.viewer)}</td><td>${escapeHtml(entry.surface)}</td><td>${entry.width}×${entry.height}</td><td>${entry.context}</td><td><code>${escapeHtml(entry.ink)}</code></td><td>${escapeHtml(entry.text)}</td><td>${image}</td></tr>`;
    })
    .join('\n');
  return `<!doctype html><meta charset="utf-8"><title>Card timeline ${escapeHtml(timeline.marker.text)}</title>
<style>body{font:14px system-ui;margin:16px}table{border-collapse:collapse}th,td{border:1px solid #ccc;padding:4px;vertical-align:top;text-align:left}img{max-width:360px;max-height:240px}</style>
<h1>Card timeline — ${escapeHtml(timeline.marker.text)}</h1>
<p><a href="../../index.html">Back to the run</a> · <a href="timeline.json">timeline.json</a> · ${escapeHtml(timeline.marker.structureTitle)} (${escapeHtml(timeline.marker.structureId)})</p>
<table><tr><th>#</th><th>at</th><th>step</th><th>round</th><th>viewer</th><th>surface</th><th>size</th><th>context</th><th>ink</th><th>text</th><th>image</th></tr>
${rows}</table>\n`;
}

/** Write one structure sweep's collected result to <out>/sweep/<id>.json. */
export function writeSweep(
  run: Run,
  status: 'passed' | 'failed',
  failures: readonly SweepFailure[],
): void {
  if (run.structureId === undefined) return;
  const dir = path.join(run.settings.out, 'sweep');
  mkdirSync(dir, { recursive: true });
  const coverage = run.coverage.get(1);
  writeFileSync(
    path.join(dir, `${run.structureId}.json`),
    `${JSON.stringify(
      {
        structureId: run.structureId,
        status,
        failures,
        markersPosted: coverage?.markersPosted ?? 0,
        markerSteps: coverage?.markerSteps ?? [],
        statesObserved: coverage?.statesObserved ?? 0,
        contrastSkipped: run.contrastSkipped,
      },
      null,
      2,
    )}\n`,
  );
}

export function report(run: Run, status: 'passed' | 'failed', failure?: string): void {
  const recorded = fuzzCase(run);
  writeFileSync(path.join(run.out, 'case.json'), `${JSON.stringify(recorded, null, 2)}\n`);
  let titles: string[] = [];
  try {
    titles = run.entries.map(
      (entry) => run.plans.get(entry.structureId)?.title ?? entry.structureId,
    );
  } catch {
    // The string was never read.
  }
  const consoleErrors = run.seats.flatMap((seat, who) =>
    seat.logs
      .filter((line) => line.startsWith('error:'))
      .map((line) => `${run.name(who)}: ${line}`),
  );
  const report = {
    status,
    seed: run.seed,
    failure,
    string: titles,
    room: run.seats.map((seat) => seat.persona),
    states: run.states,
    gestures: run.gestures,
    missed: run.missed,
    notes: run.notes,
    contrastSkipped: run.contrastSkipped,
    failures: run.failures,
    consoleErrors,
  };
  writeFileSync(path.join(run.out, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
  const timelines = run.timelinesPersisted
    ? [...run.timelines.values()].filter((timeline) => timeline.entries.length > 0)
    : [];
  if (run.shots.length > 0 || timelines.length > 0) {
    writeIndex(run, titles, failure, timelines);
  }
  console.log(
    [
      `fuzz ${status}: seed ${run.seed} · ${titles.join(' → ') || '(no string)'} · ${run.seats.length === 1 ? 'the facilitator alone' : `${run.seats.length} people`}`,
      `  ${run.states} states, ${run.gestures} gestures (${run.missed} missed), ${run.notes.length} notes, ${consoleErrors.length} console errors`,
      `  evidence: ${path.relative(ROOT, run.out)}/`,
      ...(status === 'failed'
        ? [
            `  rerun the seed:   FUZZ_SEED=${run.seed} pnpm fuzz`,
            `  replay the case:  FUZZ_CASE=${path.relative(ROOT, path.join(run.out, 'case.json'))} pnpm fuzz`,
            `  pin it as a test: copy case.json to e2e/fuzz/cases/<what-broke>.json`,
          ]
        : []),
    ].join('\n'),
  );
}

/** A contact sheet: one row per state, one column per person. */
export function writeIndex(
  run: Run,
  titles: readonly string[],
  failure: string | undefined,
  timelines: readonly MarkerTimeline[],
): void {
  const head = run.seats
    .map(
      (seat, who) =>
        `<th>${escapeHtml(who === 0 ? 'facilitator' : seat.persona.name)}<br><small>${seat.persona.device} · ${seat.persona.colorScheme}</small></th>`,
    )
    .join('');
  const rows = run.shots
    .map((row) => {
      const cells = run.seats
        .map((_, who) => {
          const file = row.files.find((shot) => shot.who === who)?.file;
          return `<td>${file ? `<a href="${file}"><img src="${file}" loading="lazy"></a>` : ''}</td>`;
        })
        .join('');
      return `<tr><th><code>${escapeHtml(row.at)}</code><br>${escapeHtml(row.caption)}</th>${cells}</tr>`;
    })
    .join('\n');
  const failed = failure ? `<p class="fail">${escapeHtml(failure)}</p>` : '';
  const timelineLinks = timelines
    .map(
      (timeline) =>
        `<li><a href="cards/${escapeHtml(timeline.slug)}/timeline.html">${escapeHtml(timeline.marker.text)}</a> — ${timeline.entries.length} observation(s) · <a href="cards/${escapeHtml(timeline.slug)}/timeline.json">json</a></li>`,
    )
    .join('\n');
  const timelineBlock = timelineLinks ? `<h2>Card timelines</h2><ul>${timelineLinks}</ul>` : '';
  writeFileSync(
    path.join(run.out, 'index.html'),
    `<!doctype html><meta charset="utf-8"><title>fuzz ${run.seed}</title>
<style>body{font:14px system-ui;margin:16px}table{border-collapse:collapse}th,td{border:1px solid #ccc;padding:4px;vertical-align:top;text-align:left}th{max-width:16rem}img{max-height:320px;max-width:360px}.fail{color:#b00;font-weight:600;white-space:pre-wrap}</style>
<h1>Seed ${run.seed}</h1><p>${escapeHtml(titles.join(' → '))}</p>${failed}${timelineBlock}
<table><tr><th>state</th>${head}</tr>
${rows}</table>\n`,
  );
}

/** On failure: every page as it is, the case to replay, and the report. */
export async function fail(run: Run, error: unknown): Promise<void> {
  const message = error instanceof Error ? error.message : String(error);
  for (const { who, page } of run.present) {
    try {
      const body = await page.screenshot({ path: path.join(run.out, `failure-p${who}.png`) });
      await run.testInfo.attach(`failure-${run.name(who)}.png`, {
        body,
        contentType: 'image/png',
      });
    } catch {
      // A closed page has nothing to show.
    }
  }
  if (run.shots.length > 0) {
    run.shots.push({
      seq: run.shotSeq + 1,
      at: 'failure',
      caption: firstLine(error),
      files: run.present.map(({ who }) => ({ who, file: `failure-p${who}.png` })),
    });
  }
  persistTimelines(run);
  if (run.structureId !== undefined) {
    if (!(error instanceof CollectedInvariantError)) {
      run.failures.push({
        at: run.currentAt,
        check: 'navigation/other',
        who: null,
        message: firstLine(error),
        fromSurface: null,
        toSurface: null,
        fromContext: null,
        toContext: null,
        dw: null,
        dh: null,
        page: null,
        selector: null,
        text: null,
        rects: null,
      });
    }
    writeSweep(run, 'failed', run.failures);
  }
  for (const markerText of run.timelineFailMarkers) {
    const timeline = run.timelines.get(markerText);
    if (!timeline || timeline.entries.length === 0) continue;
    const dir = path.join(run.out, 'cards', timeline.slug);
    await run.testInfo.attach(`timeline-${timeline.slug}.html`, {
      path: path.join(dir, 'timeline.html'),
      contentType: 'text/html',
    });
    await run.testInfo.attach(`timeline-${timeline.slug}.json`, {
      path: path.join(dir, 'timeline.json'),
      contentType: 'application/json',
    });
  }
  report(run, 'failed', message);
  await run.testInfo.attach('case.json', {
    path: path.join(run.out, 'case.json'),
    contentType: 'application/json',
  });
}
