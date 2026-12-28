/**
 * Room capacity and the relay budgets that scale with it (ADR 0002).
 *
 * Dependency-free on purpose: the signaling Worker imports this module alone
 * (`@libcon/protocol/capacity`) and never pulls in the schemas.
 */

/** Highest number of sockets one room accepts, state host included. */
export const ROOM_CAPACITY = 40;

/**
 * Per-socket token bucket capacity at the relay. The hub's socket is the one that multiplies
 * traffic: in a relayed star each broadcast is one frame per participant, and each join sends
 * the roster to everyone, so N joins in one second are 1 + 2 + … + N = N(N + 1) / 2 roster
 * copies. The burst holds twice that (1,640 at 40).
 */
export const RATE_LIMIT_BURST = ROOM_CAPACITY * (ROOM_CAPACITY + 1);

/**
 * Refill per second, per socket. A full room drawing at about ten committed strokes a second
 * is 10 × (N − 1) frames a second from the hub; ten per seat leaves one seat of margin
 * (400 at 40).
 */
export const RATE_LIMIT_PER_SECOND = 10 * ROOM_CAPACITY;
