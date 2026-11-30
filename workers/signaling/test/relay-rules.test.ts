import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

/**
 * The relay's forwarding rules, read from the DO source: each client frame type must reach
 * exactly the sockets the protocol says, with the payload untouched.
 *
 * The storage-never test drives the same class end to end; this file states the routing
 * contract itself in terms the protocol uses (targeted vs broadcast, presence on join and
 * leave, error codes), so a change in routing shows up as a named failure rather than as a
 * timeout in the swarm harness.
 */

const source = readFileSync(fileURLToPath(new URL('../src/room.ts', import.meta.url)), 'utf8');

/** The body of one method, from its signature to the next `#`/`override`/`async` member. */
function methodBody(name: string): string {
  const start = source.indexOf(name);
  expect(start, `${name} is missing from the Room DO`).toBeGreaterThan(-1);
  const rest = source.slice(start + name.length);
  // Members are indented two spaces; a method body's own block is never split here because
  // only the next member declaration at that indentation ends it.
  const end = rest.search(/\n {2}(?:override |async |#|get |static |constructor)/);
  return end === -1 ? rest : rest.slice(0, end);
}

describe('room relay: forwarding rules', () => {
  const message = methodBody('override webSocketMessage(');

  it('forwards targeted frames to the named peer and to nobody else', () => {
    expect(message).toMatch(/envelope\.to !== undefined/);
    expect(message).toMatch(/const target = this\.#sockets\(\)\.get\(envelope\.to\)/);
    expect(message).toMatch(/if \(!target\) \{\s*this\.#sendError\(ws, 'unknown_recipient'/);
    expect(message).toMatch(/#send\(target, outgoing\)/);
  });

  it('forwards broadcast frames to every peer except the sender', () => {
    const loop = message.slice(message.indexOf('for (const [id, socket] of this.#sockets())'));
    expect(loop).toMatch(/if \(id === peer\) continue;/);
    expect(loop).toMatch(/#send\(socket, outgoing\)/);
  });

  it('relays the ciphertext verbatim (the outgoing envelope is the incoming one)', () => {
    expect(message).toMatch(/const outgoing = frame\(\{ type: 'chat', envelope \}\)/);
    // Nothing in the relay rewrites, opens or logs the payload.
    expect(message).not.toMatch(/payload\.(ct|iv|epoch)\s*=/);
    expect(message).not.toMatch(/console\./);
  });

  it('answers hello with hello-ack, and a major mismatch with an error', () => {
    const version = source.slice(source.indexOf('#checkVersion('));
    expect(version).toMatch(/type: 'hello-ack'/);
    expect(version).toMatch(/'major_mismatch'/);
  });

  it('refuses an envelope for another room and an unsupported major version', () => {
    expect(message).toMatch(/'invalid_envelope'[\s\S]*Envelope room does not match/);
    expect(message).toMatch(/'major_mismatch'[\s\S]*Unsupported envelope major/);
  });

  it('rate-limits per socket and reports it as `rate_limited`', () => {
    expect(message).toMatch(/if \(!bucket\.take\(\)\)/);
    expect(message).toMatch(/'rate_limited'/);
  });

  it('sends presence to everyone on join and on leave', () => {
    const join = source.slice(source.indexOf('override async fetch('));
    expect(join).toMatch(/this\.#broadcastPresence\(\)/);
    expect(join).toMatch(/type: 'welcome'/);
    const leave = source.slice(source.indexOf('#forget(ws: WebSocket): void {'));
    expect(leave.slice(0, 400)).toMatch(/this\.#broadcastPresence\(\)/);
  });

  it('refuses oversized frames and binary frames by shape only', () => {
    expect(message).toMatch(/typeof raw !== 'string' \|\| message\.length > MAX_FRAME_BYTES/);
    expect(message).toMatch(/'invalid_message'/);
  });
});
