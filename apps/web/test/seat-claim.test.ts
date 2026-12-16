import { describe, expect, it } from 'vitest';
import { claimSeat, type SeatChannel } from '../src/lib/seat-claim.js';

/** A set of same-named channels that deliver to every other open channel (BroadcastChannel). */
function channelBus() {
  const channels = new Set<SeatChannel>();
  return {
    open(): SeatChannel {
      const channel: SeatChannel = {
        onmessage: null,
        postMessage(message) {
          for (const other of channels) {
            if (other !== channel) other.onmessage?.({ data: message });
          }
        },
        close() {
          channels.delete(channel);
        },
      };
      channels.add(channel);
      return channel;
    },
  };
}

describe('claimSeat (one seat, one tab)', () => {
  it('displaces the older tab holding the same seat when a newer tab claims it', () => {
    const bus = channelBus();
    const older: string[] = [];
    const newer: string[] = [];
    claimSeat({
      roomId: 'r1',
      seat: 'secret-a',
      tab: 'older',
      openChannel: () => bus.open(),
      onDisplaced: () => older.push('displaced'),
    });
    claimSeat({
      roomId: 'r1',
      seat: 'secret-a',
      tab: 'newer',
      openChannel: () => bus.open(),
      onDisplaced: () => newer.push('displaced'),
    });
    expect(older).toEqual(['displaced']);
    expect(newer).toEqual([]);
  });

  it('leaves tabs holding other seats alone', () => {
    const bus = channelBus();
    const other: string[] = [];
    claimSeat({
      roomId: 'r1',
      seat: 'secret-b',
      tab: 'other',
      openChannel: () => bus.open(),
      onDisplaced: () => other.push('displaced'),
    });
    claimSeat({
      roomId: 'r1',
      seat: 'secret-a',
      tab: 'newer',
      openChannel: () => bus.open(),
      onDisplaced: () => {},
    });
    expect(other).toEqual([]);
  });

  it('does not displace a tab that has released its seat', () => {
    const bus = channelBus();
    const older: string[] = [];
    const release = claimSeat({
      roomId: 'r1',
      seat: 'secret-a',
      tab: 'older',
      openChannel: () => bus.open(),
      onDisplaced: () => older.push('displaced'),
    });
    release();
    claimSeat({
      roomId: 'r1',
      seat: 'secret-a',
      tab: 'newer',
      openChannel: () => bus.open(),
      onDisplaced: () => {},
    });
    expect(older).toEqual([]);
  });
});
