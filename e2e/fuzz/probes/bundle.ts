import { build } from 'esbuild';
import path from 'node:path';

import type { Page } from '@playwright/test';

import { PROBE_GLOBAL, type VisualProbeInput, type VisualProbeResult } from './types';

/** The probe bundle is built once per worker process and injected into each page on demand. */
let bundle: Promise<string> | undefined;

function probeBundle(): Promise<string> {
  bundle ??= build({
    entryPoints: [path.join(import.meta.dirname, 'entry.ts')],
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: 'es2022',
    write: false,
    logLevel: 'silent',
  }).then((result) => {
    const code = result.outputFiles[0]?.text;
    if (code === undefined) throw new Error('the visual probe bundle produced no output');
    return code;
  });
  return bundle;
}

/** Run the visual probe in `page`, installing the cached bundle into its document if needed. */
export async function visualProbe(page: Page, input: VisualProbeInput): Promise<VisualProbeResult> {
  const content = await probeBundle();
  const installed = await page.evaluate(
    (name) => typeof (globalThis as unknown as Record<string, unknown>)[name] === 'function',
    PROBE_GLOBAL,
  );
  if (!installed) await page.addScriptTag({ content });
  return page.evaluate(
    ({ name, probeInput }) => {
      const probe = (globalThis as unknown as Record<string, unknown>)[name];
      if (typeof probe !== 'function') throw new Error(`the visual probe ${name} is not installed`);
      return (probe as (value: VisualProbeInput) => VisualProbeResult)(probeInput);
    },
    { name: PROBE_GLOBAL, probeInput: input },
  );
}
