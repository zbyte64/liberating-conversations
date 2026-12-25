import { seatHash } from '@libcon/engine';

/**
 * One seat, one tab (ADR 0033 rule 6). The seat secret lives in browser storage, so every tab of
 * one browser can hold the same seat. A tab that takes the seat says so on a BroadcastChannel
 * for the room; a tab already holding that seat hears it and is displaced: it stops talking to
 * the room and says the room is open in another tab. The newer tab keeps the seat.
 *
 * Only the seat's hash crosses the channel, never the secret.
 */

interface SeatClaimMessage {
  readonly kind: 'claim';
  readonly tab: string;
  readonly seat: string;
}

/** The slice of `BroadcastChannel` the claim needs (injectable for tests). */
export interface SeatChannel {
  postMessage(message: SeatClaimMessage): void;
  onmessage: ((event: { readonly data: unknown }) => void) | null;
  close(): void;
}

export interface SeatClaimOptions {
  readonly roomId: string;
  /** The seat secret this tab holds. */
  readonly seat: string;
  /** Called once when a newer tab of this browser takes the seat. */
  readonly onDisplaced: () => void;
  readonly openChannel?: (name: string) => SeatChannel;
  /** This tab's id on the channel (random unless a test pins it). */
  readonly tab?: string;
}

function isClaim(data: unknown): data is SeatClaimMessage {
  if (typeof data !== 'object' || data === null) return false;
  const record = data as Record<string, unknown>;
  return (
    record.kind === 'claim' && typeof record.tab === 'string' && typeof record.seat === 'string'
  );
}

/**
 * Take the seat for this tab: announce the claim, and watch for a newer tab claiming the same
 * seat. Returns the release, which closes the channel (call it when the tab leaves the room).
 */
export function claimSeat(options: SeatClaimOptions): () => void {
  const open = options.openChannel ?? ((name: string) => new BroadcastChannel(name));
  const channel = open(`libcon.seat.${options.roomId}`);
  const tab = options.tab ?? crypto.randomUUID();
  const hash = seatHash(options.seat);
  let held = true;
  channel.onmessage = (event: MessageEvent) => {
    if (!held || !isClaim(event.data)) return;
    if (event.data.tab === tab || event.data.seat !== hash) return;
    held = false;
    options.onDisplaced();
  };
  channel.postMessage({ kind: 'claim', tab, seat: hash });
  return () => {
    held = false;
    channel.close();
  };
}
