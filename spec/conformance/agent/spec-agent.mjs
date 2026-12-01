#!/usr/bin/env node
/**
 * The spec-only conformance agent (Phase 6 exit criterion 6.3).
 *
 * Deliberately imports **nothing** from this repository: only Node's own modules. Everything
 * it does is read from `spec/agent-interface/README.md` and `spec/protocol/README.md` — the
 * invite rules, the relay frames, HKDF/AES-GCM with the documented info and AAD, the knock
 * fields, and the flow bodies. If this file needed an import from `packages/`, the spec would
 * not be implementable on its own; the guard test next to it enforces that.
 *
 * What it does: joins a room as a `bridge` agent, waits to be admitted, knocks at the flow
 * layer with `agent: true`, adopts the state host's snapshot, and once the session runs a
 * step that declares a `notes` artifact with `visibility: 'all'`, posts one note through
 * `flow-command`. `run.mjs` runs it against the real workerd relay and asserts the note
 * arrived.
 *
 * Usage: node spec-agent.mjs <invite-link> [--name <display>] [--wait-ms <n>]
 * Prints `spec-agent: <event>` lines on stdout; exit code 0 once the note is posted.
 */
import { webcrypto } from 'node:crypto';

const PROTOCOL_VERSION = '0.1';
const KEY_BYTES = 32;
const EPOCH = 1;

/** `libcon/v0/aead` + the room and epoch, exactly as the protocol document spells it. */
function hkdfInfo(roomId, epoch) {
  return new TextEncoder().encode(`libcon/v0/aead|room:${roomId.length}:${roomId}|epoch:${epoch}`);
}

/** The AAD: `libcon-envelope|` + canonical JSON `[v, roomId, from, to ?? null, seq, type]`. */
function routingAad(meta) {
  const canonical = JSON.stringify([
    meta.v,
    meta.roomId,
    meta.from,
    meta.to ?? null,
    meta.seq,
    meta.type,
  ]);
  return new TextEncoder().encode(`libcon-envelope|${canonical}`);
}

function b64urlToBytes(value) {
  return new Uint8Array(Buffer.from(value.replace(/-/g, '+').replace(/_/g, '/'), 'base64'));
}

function bytesToB64url(bytes) {
  return Buffer.from(bytes).toString('base64url');
}

/** Parse `/r/<roomId>#k=<key>`, per the protocol document. */
function parseInvite(invite) {
  const url = new URL(invite);
  const match = /^\/(?:r|room)\/([^/]+)\/?$/.exec(url.pathname);
  if (!match) throw new Error('the invite link is missing a room id');
  const params = new URLSearchParams(url.hash.replace(/^#/, ''));
  const roomKey = params.get('k') ?? '';
  if (!/^[A-Za-z0-9_-]{43}$/.test(roomKey)) {
    throw new Error('the invite link is missing its room key');
  }
  const relay = new URL(`room/${match[1]}`, `${url.origin}/`);
  relay.protocol = relay.protocol === 'https:' ? 'wss:' : 'ws:';
  return {
    roomId: decodeURIComponent(match[1]),
    roomKey,
    relayUrl: relay.toString(),
  };
}

/** The sealed envelope for one plaintext body. */
function createSealer(roomId, roomKey) {
  let seq = 0;
  let keyPromise = null;
  const keyBytes = b64urlToBytes(roomKey);
  if (keyBytes.length !== KEY_BYTES) throw new Error('the room key must be 32 bytes');

  function key() {
    keyPromise ??= (async () => {
      const material = await webcrypto.subtle.importKey('raw', keyBytes, 'HKDF', false, [
        'deriveBits',
      ]);
      const bits = await webcrypto.subtle.deriveBits(
        { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: hkdfInfo(roomId, EPOCH) },
        material,
        KEY_BYTES * 8,
      );
      return webcrypto.subtle.importKey('raw', bits, { name: 'AES-GCM' }, false, [
        'encrypt',
        'decrypt',
      ]);
    })();
    return keyPromise;
  }

  return {
    get seq() {
      return seq;
    },
    async seal(from, body) {
      const iv = webcrypto.getRandomValues(new Uint8Array(12));
      const plaintext = new TextEncoder().encode(JSON.stringify(body));
      seq += 1;
      const meta = { v: PROTOCOL_VERSION, roomId, from, seq, type: 'relay' };
      const ciphertext = await webcrypto.subtle.encrypt(
        { name: 'AES-GCM', iv, additionalData: routingAad(meta), tagLength: 128 },
        await key(),
        plaintext,
      );
      return {
        ...meta,
        payload: {
          iv: bytesToB64url(iv),
          epoch: EPOCH,
          ct: bytesToB64url(new Uint8Array(ciphertext)),
        },
      };
    },
    async open(envelope) {
      const payload = envelope.payload;
      if (!payload || payload.epoch !== EPOCH) return null;
      const iv = b64urlToBytes(payload.iv);
      if (iv.length !== 12) return null;
      const plaintext = await webcrypto.subtle
        .decrypt(
          {
            name: 'AES-GCM',
            iv,
            additionalData: routingAad({
              v: envelope.v,
              roomId: envelope.roomId,
              from: envelope.from,
              to: envelope.to,
              seq: envelope.seq,
              type: envelope.type,
            }),
            tagLength: 128,
          },
          await key(),
          b64urlToBytes(payload.ct),
        )
        .catch(() => null);
      // A frame whose tag does not verify is rejected on arrival, as the protocol says; it
      // must not end the agent.
      if (plaintext === null) return null;
      return JSON.parse(new TextDecoder().decode(plaintext));
    },
  };
}

function clock() {
  return { offset: 0, age: 0 };
}

/** The pieces of session state this agent reads (the rest is opaque to it). */
class Agent {
  constructor(invite, name) {
    this.invite = invite;
    this.name = name;
    this.peerId = '';
    this.sealer = null;
    this.socket = null;
    this.admitted = false;
    this.flowKnocked = false;
    this.state = null;
    this.expectedSeq = 0;
    this.posted = false;
    this.hostPeerId = '';
  }

  log(line) {
    process.stdout.write(`spec-agent: ${line}\n`);
  }

  async connect() {
    const sealer = createSealer(this.invite.roomId, this.invite.roomKey);
    this.sealer = sealer;
    const socket = new WebSocket(this.invite.relayUrl);
    this.socket = socket;
    await new Promise((resolve, reject) => {
      socket.addEventListener('open', () => resolve());
      socket.addEventListener('error', () => reject(new Error('the relay socket failed')));
    });
    socket.send(JSON.stringify({ type: 'hello', v: PROTOCOL_VERSION }));
    socket.addEventListener('message', (event) => {
      // A frame that is not JSON, or will not open, is dropped: the agent's life is the room's
      // session, not any single frame.
      let frame;
      try {
        frame = JSON.parse(String(event.data));
      } catch {
        this.log('dropped a frame that was not JSON');
        return;
      }
      void this.onFrame(frame).catch((error) => {
        this.log(`dropped a frame: ${error.message}`);
      });
    });
    await this.waitFor(() => this.peerId !== '', 10_000);
    this.log(`joined ${this.invite.roomId} as ${this.peerId}`);
  }

  async onFrame(frame) {
    if (frame.type === 'welcome') {
      this.peerId = frame.peerId;
      return;
    }
    if (frame.type === 'error') {
      this.log(`relay error ${frame.code}: ${frame.message}`);
      return;
    }
    if (frame.type !== 'chat') return;
    const envelope = frame.envelope;
    if (envelope.roomId !== this.invite.roomId) return;
    const body = await this.sealer.open(envelope);
    if (body === null) return;
    if (this.hostPeerId === '' && envelope.from !== this.peerId) {
      this.hostPeerId = envelope.from;
    }
    await this.onBody(body, envelope.from);
  }

  async send(body) {
    this.socket.send(
      JSON.stringify({ type: 'chat', envelope: await this.sealer.seal(this.peerId, body) }),
    );
  }

  async onBody(body, from) {
    if (body.type === 'admit') {
      this.admitted = true;
      this.log(`admitted by ${from}`);
      await this.sendFlowKnock();
      return;
    }
    if (body.type === 'deny') {
      this.log('denied');
      process.exit(1);
    }
    if (body.type === 'roster') {
      // The hub's roster is admission order; it names the host too.
      return;
    }
    if (body.type !== 'app' || body.topic !== 'flow') return;
    await this.onFlow(body.payload, from);
  }

  async sendFlowKnock() {
    if (this.flowKnocked) return;
    this.flowKnocked = true;
    await this.send({
      type: 'app',
      seq: 0,
      clock: clock(),
      topic: 'flow',
      payload: {
        type: 'flow-knock',
        requested: ['observe', 'contribute'],
        agent: true,
        kind: 'bridge',
        name: this.name,
      },
    });
    await this.send({
      type: 'app',
      seq: 0,
      clock: clock(),
      topic: 'flow',
      payload: { type: 'flow-snapshot-request', afterSeq: 0 },
    });
    this.log('flow knock sent');
  }

  async onFlow(flow, from) {
    if (flow.type === 'flow-snapshot') {
      this.state = flow.snapshot.state;
      this.expectedSeq = flow.snapshot.seq;
      this.log(`snapshot at seq ${flow.snapshot.seq}`);
      await this.maybePost();
      return;
    }
    if (flow.type === 'flow-event') {
      for (const sequenced of flow.events) {
        if (sequenced.seq !== this.expectedSeq + 1) {
          // A gap: ask for the state rather than pretending to have applied it.
          await this.send({
            type: 'app',
            seq: 0,
            clock: clock(),
            topic: 'flow',
            payload: { type: 'flow-snapshot-request', afterSeq: this.expectedSeq },
          });
          return;
        }
        this.expectedSeq = sequenced.seq;
        this.applyEvent(sequenced.event);
      }
      await this.maybePost();
      return;
    }
    if (flow.type === 'flow-refusal') {
      this.log(`refused ${flow.command}: ${flow.reason}`);
    }
    void from;
  }

  /** The few facts this agent needs: where the session is and what the current step declares. */
  applyEvent(event) {
    if (!this.state) this.state = { string: { structures: [] }, current: null, stringIndex: null };
    if (event.type === 'sessionStarted') {
      this.state.string = event.string;
      this.state.stringIndex = event.stringIndex;
      this.state.current = { structureId: event.structureId, stepIndex: event.stepIndex };
      this.state.summary = null;
    } else if (event.type === 'stepStarted') {
      this.state.stringIndex = event.stringIndex;
      this.state.current = { structureId: event.structureId, stepIndex: event.stepIndex };
      this.state.summary = null;
    } else if (event.type === 'summarized') {
      this.state.summary = event.summary;
      this.state.current = null;
    } else if (event.type === 'memberJoined' && this.state.roster) {
      // Kept only so the flow knock's admission can be observed; not needed for the note.
    }
  }

  /** The current step, as the carried string declares it. */
  currentStep() {
    const state = this.state;
    if (!state?.current) return null;
    const structure = (state.string?.structures ?? []).find(
      (candidate) => candidate.id === state.current.structureId,
    );
    return structure?.steps?.[state.current.stepIndex] ?? null;
  }

  /**
   * Post once the session is on a step whose `notes` artifact is shared with everybody
   * (`visibility: 'all'`). That is the only place this agent may contribute, and it is the
   * exact rule the agent-interface document states.
   */
  async maybePost() {
    if (this.posted) return;
    const step = this.currentStep();
    if (!step || step.visibility !== 'all') return;
    const notes = (step.artifacts ?? []).find((artifact) => artifact.kind === 'notes');
    if (!notes) return;
    this.posted = true;
    await this.send({
      type: 'app',
      seq: 0,
      clock: clock(),
      topic: 'flow',
      payload: {
        type: 'flow-command',
        command: 'postNote',
        payload: { type: 'postNote', artifactId: notes.id, text: 'note from the spec agent' },
      },
    });
    this.log(`posted a note into ${notes.id} at step ${step.id}`);
    setTimeout(() => process.exit(0), 300);
  }

  async waitFor(predicate, timeoutMs) {
    const started = Date.now();
    while (!predicate()) {
      if (Date.now() - started > timeoutMs) throw new Error('timed out');
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  }
}

async function main() {
  const args = process.argv.slice(2);
  const invite = args[0];
  if (!invite) {
    process.stderr.write('usage: node spec-agent.mjs <invite-link> [--name <n>]\n');
    process.exit(2);
  }
  let name = 'Spec Agent';
  const nameIndex = args.indexOf('--name');
  if (nameIndex >= 0) name = args[nameIndex + 1] ?? name;

  const agent = new Agent(parseInvite(invite), name);
  await agent.connect();
  await agent.send({
    type: 'knock',
    seq: 0,
    clock: clock(),
    name,
    kind: 'bridge',
  });
  agent.log('knocked at the transport');
  // The harness stops this process when the room is over; the note is what it waits for.
  setTimeout(() => {
    agent.log('gave up waiting for a shared step');
    process.exit(1);
  }, 120_000).unref();
}

main().catch((error) => {
  process.stderr.write(`spec-agent: ${error.message}\n`);
  process.exit(1);
});
