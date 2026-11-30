/**
 * Room protocol constants shared by the Worker and the Durable Object.
 *
 * Everything in this module is about *routing*: sizes, limits and opaque IDs. No payload
 * ever passes through it in a form that could be read.
 */

/** Highest number of sockets one room accepts (ROADMAP §2 "Group size (v1)"). */
export const ROOM_CAPACITY = 30;

/** Largest frame the room accepts, in bytes (an SDP with ICE easily fits). */
export const MAX_FRAME_BYTES = 256 * 1024;

/** Envelope version spoken by the relay. */
export const RELAY_VERSION = '0.1';

/** Prefix of the opaque per-socket peer IDs (`p1`, `p2`, …). */
export const PEER_ID_PREFIX = 'p';

/** Format of an opaque peer ID. */
export const PEER_ID_PATTERN = /^p[0-9]{1,6}$/;

/** Shape of the room ID segment in `/room/:roomId`. */
export const ROOM_ID_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;

/** Room IDs minted by the web app: 16 random bytes as base64url with this prefix. */
export const ROOM_ID_USER_PREFIX = 'r';

/**
 * Per-socket rate limit: a token bucket with this capacity, refilled at this rate. It
 * protects the room from a single peer flooding frames; a joining, chatting human is far
 * below it. Thirty participants joining in the same second means roughly that many frames
 * per socket (hello, knock, presence acknowledgements), so the budget has to cover the
 * join burst as well as chat.
 */
export const RATE_LIMIT_BURST = 300;

/** Refill rate per second, per socket. */
export const RATE_LIMIT_PER_SECOND = 60;

/**
 * Usage counter window. Purely in memory: this DO never stores anything, so the counters
 * reset whenever it is evicted. They exist only so a local measurement
 * (`pnpm test:swarm`, docs/FREE_TIER_USAGE.md) can read server-side request and message
 * counts; the Worker never has a payload to count.
 */
export const USAGE_WINDOW_MS = 60_000;
