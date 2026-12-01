/**
 * The Node WebRTC spike (Phase 6, ADR 0027): two werift ends in one process establish a data
 * channel and exchange a string, through the same `RtcConnection` surface the transport uses
 * in a browser. If this passes, the bridge may offer peer-to-peer; if it does not, the bridge
 * ships relay-only and the ADR records the measurement.
 *
 * No STUN is used: both ends are on the loopback interface, so host candidates are enough and
 * the test needs no network. The waits are event-driven (the channel's own open/message
 * events), so the test costs a real DTLS handshake and nothing else.
 */
import { describe, expect, it } from 'vitest';

import type { RtcCandidate, RtcConnection } from '@libcon/transport';

import { weriftWebRtcFactory, type WeriftModule } from '../src/webrtc.js';

let werift: WeriftModule | null = null;
try {
  werift = (await import('werift')) as WeriftModule;
} catch {
  werift = null;
}

describe.skipIf(werift === null)('werift as the bridge’s WebRTC stack', () => {
  it('connects two ends and carries a message over a data channel', async () => {
    const factory = weriftWebRtcFactory(werift as WeriftModule);
    const offerer: RtcConnection = factory.create([]);
    const answerer: RtcConnection = factory.create([]);

    const candidates: Array<Promise<void>> = [];
    offerer.onCandidate((candidate: RtcCandidate) => {
      candidates.push(answerer.addCandidate(candidate));
    });
    answerer.onCandidate((candidate: RtcCandidate) => {
      candidates.push(offerer.addCandidate(candidate));
    });

    const message = Promise.withResolvers<string>();
    const remoteReady = Promise.withResolvers<void>();
    answerer.onChannel((name, channel) => {
      expect(name).toBe('data');
      channel.addEventListener?.('message', (event: { data?: unknown }) => {
        message.resolve(String(event.data));
      });
      remoteReady.resolve();
    });

    const channel = offerer.createChannel('data');
    const channelOpen = Promise.withResolvers<void>();
    channel.addEventListener?.('open', () => channelOpen.resolve());
    if (channel.readyState === 1) channelOpen.resolve();

    const offer = await offerer.createOffer();
    await offerer.setLocalDescription(offer);
    await answerer.setRemoteDescription(offer);
    const answer = await answerer.createAnswer();
    await answerer.setLocalDescription(answer);
    await offerer.setRemoteDescription(answer);
    await Promise.all(candidates);

    await channelOpen.promise;
    await remoteReady.promise;
    channel.send('hello from the bridge');
    expect(await message.promise).toBe('hello from the bridge');

    offerer.close();
    answerer.close();
  }, 20_000);
});
