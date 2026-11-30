import { describe, it } from 'vitest';

describe('probe63', () => {
  it('worker-initiated abort', async () => {
    const raw = new WebSocket('ws://127.0.0.1:8899/__abort/rProbeRoomIdAAAAAAAAAA');
    const ev: string[] = [];
    raw.addEventListener('open', () => ev.push('open'));
    raw.addEventListener('close', (e) => ev.push(`close:${(e as CloseEvent).code}`));
    raw.addEventListener('error', () => ev.push('error'));
    await new Promise((r) => setTimeout(r, 1500));
    process.stderr.write(`P63 rs=${raw.readyState} ev=${ev.join(',')}\n`);
  }, 15000);
});
