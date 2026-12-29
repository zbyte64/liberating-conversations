import { describe, expect, it, vi } from 'vitest';

import {
  FAST_REKNOCK_MS,
  FAST_REKNOCK_WINDOW_MS,
  REKNOCK_MS,
  RoomSession,
  type KnockEntry,
  type RoomTransport,
  type RosterEntry,
  type TransportEvents,
} from '#lib/room-session';

/**
 * The room page's state machine, driven by a **fake transport**.
 *
 * This is the flow `e2e/room.spec.ts` exercises in two browsers, asserted step by step here:
 *
 *   start as host → connected, roster visible and empty lobby
 *   → a participant knocks → the knock appears on the host
 *   → the host admits → the knock leaves the lobby and the roster shows the participant
 *   → messages travel both ways, and the participant's own line is not echoed back to it
 *
 * A failing e2e then points at the browser plumbing (URLs, sockets, rendering) instead of the
 * transitions, and a failing transition names itself.
 */

/** A transport that does nothing but record what the session asked of it. */
class FakeTransport implements RoomTransport {
  readonly role: 'host' | 'participant';
  readonly events: TransportEvents;
  readonly calls: string[] = [];
  peerId = 'p1';
  chatRejects = false;
  /** The sockets the relay's welcome lists for a hub's join (none for a new room). */
  livePeers: readonly string[] = [];
  #knocks: KnockEntry[] = [];
  #members: RosterEntry[] = [];

  constructor(role: 'host' | 'participant', events: TransportEvents) {
    this.role = role;
    this.events = events;
  }

  async connect(): Promise<{ peerId: string; roomId: string; peers?: readonly string[] }> {
    this.calls.push('connect');
    // The relay's welcome, as the transport reports it.
    this.events.onJoined?.({ peerId: this.peerId, roomId: 'room_fake_0000001' });
    return { peerId: this.peerId, roomId: 'room_fake_0000001', peers: this.livePeers };
  }

  async knock(): Promise<void> {
    this.calls.push('knock');
  }

  async chat(text: string): Promise<void> {
    if (this.chatRejects) throw new Error('relay leg is not open');
    this.calls.push(`chat:${text}`);
  }

  async admit(peerId: string): Promise<void> {
    this.calls.push(`admit:${peerId}`);
    this.#members = [...this.#members, { peerId, name: 'Guesty' }];
    this.#knocks = this.#knocks.filter((knock) => knock.peerId !== peerId);
    // The transport tells the admitted participant, then the hub.
    this.events.onAdmittedToRoom?.({ peerId, name: 'Guesty' });
  }

  async deny(peerId: string): Promise<void> {
    this.calls.push(`deny:${peerId}`);
    this.#knocks = this.#knocks.filter((knock) => knock.peerId !== peerId);
    this.events.onKnock?.();
  }

  lobby(): readonly KnockEntry[] {
    return this.#knocks;
  }

  members(): readonly RosterEntry[] {
    return this.#members;
  }

  /** Simulate an arriving event (a knock, admission, chat, a dropped socket). */
  receive(
    event:
      | { kind: 'knock'; knock: KnockEntry }
      | { kind: 'roster'; entries: Array<{ peerId: string; name: string }> }
      | { kind: 'presence'; peers: string[] }
      | { kind: 'admitted' }
      | { kind: 'denied' }
      | { kind: 'chat'; from: string; text: string; path: string }
      | { kind: 'disconnected' }
      | { kind: 'error'; code: string; message: string },
  ): void {
    if (event.kind === 'roster') {
      this.events.onRoster?.(event.entries);
      return;
    }
    if (event.kind === 'presence') {
      this.events.onPresence?.(event.peers);
      return;
    }
    if (event.kind === 'knock') {
      this.#knocks = [...this.#knocks, event.knock];
      this.events.onKnock?.();
      return;
    }
    if (event.kind === 'admitted') this.events.onAdmitted?.();
    else if (event.kind === 'denied') this.events.onDenied?.();
    else if (event.kind === 'chat')
      this.events.onChat?.(event.from, event.text, { path: event.path });
    else if (event.kind === 'disconnected') this.events.onDisconnected?.(10);
    else this.events.onError?.(event.code, event.message);
  }

  close(): void {
    this.calls.push('close');
  }

  /** The door a promoted state host opens on its participant socket (ADR 0033). */
  openDoor(members: readonly RosterEntry[]): void {
    this.calls.push(`openDoor:${members.map((member) => member.peerId).join(',')}`);
    for (const member of members) {
      if (!this.#members.some((entry) => entry.peerId === member.peerId)) {
        this.#members = [...this.#members, member];
      }
    }
  }

  closeDoor(): void {
    this.calls.push('closeDoor');
  }
}

function session(
  name = 'Hosty',
  inviteUrl = 'https://app.test/r/room_fake_0000001#k=…',
  livePeers: readonly string[] = [],
) {
  const made: FakeTransport[] = [];
  const host = { rememberName: vi.fn(), rememberHosting: vi.fn() };
  const room = new RoomSession({
    name,
    inviteUrl,
    host,
    create: (role, events) => {
      const transport = new FakeTransport(role, events);
      transport.livePeers = livePeers;
      made.push(transport);
      return transport;
    },
  });
  return { room, made, host };
}

describe('RoomSession', () => {
  it('starts as a host: connected, roster visible, nobody knocking', async () => {
    const { room, made, host } = session();
    expect(room.state.phase).toBe('name');
    await room.start(true);
    expect(room.state).toMatchObject({
      phase: 'admitted',
      isHost: true,
      ownPeerId: 'p1',
      roster: [],
      knocks: [],
      errorMessage: '',
    });
    expect(made[0]?.role).toBe('host');
    expect(made[0]?.calls).toEqual(['connect']);
    expect(host.rememberName).toHaveBeenCalledWith('Hosty');
    expect(host.rememberHosting).toHaveBeenCalledWith('room_fake_0000001');
  });

  it('shows a knock, then admits: the knock leaves and the roster names the participant', async () => {
    const { room, made } = session();
    await room.start(true);
    const transport = made[0]!;
    const notes: string[] = [];
    room.onChange((state) => notes.push(state.connectionNote));

    transport.receive({ kind: 'knock', knock: { peerId: 'p4', name: 'Guesty', kind: 'browser' } });
    expect(room.state.knocks).toEqual([{ peerId: 'p4', name: 'Guesty', kind: 'browser' }]);

    await room.admit('p4');
    expect(transport.calls).toContain('admit:p4');
    expect(room.state.knocks).toEqual([]);
    expect(room.state.roster).toEqual([{ peerId: 'p4', name: 'Guesty' }]);
    expect(room.state.phase).toBe('admitted');
    expect(notes.every((note) => note === '')).toBe(true);
  });

  it('refuses a knock without admitting anyone', async () => {
    const { room, made } = session();
    await room.start(true);
    made[0]!.receive({ kind: 'knock', knock: { peerId: 'p5', name: 'Mallory', kind: 'node' } });
    await room.deny('p5');
    expect(made[0]!.calls).toContain('deny:p5');
    expect(room.state.knocks).toEqual([]);
    expect(room.state.roster).toEqual([]);
  });

  it('as a participant: knocks, waits, is admitted, and the own line is not echoed back', async () => {
    const { room, made } = session('Guesty');
    await room.start(false);
    expect(made[0]?.role).toBe('participant');
    expect(made[0]?.calls).toEqual(['connect', 'knock']);
    expect(room.state.phase).toBe('lobby');

    made[0]!.receive({ kind: 'admitted' });
    expect(room.state.phase).toBe('admitted');

    // Each line carries its sender's peer id; the page turns that into a name.
    made[0]!.receive({ kind: 'chat', from: 'p1', text: 'hello from the host', path: 'relay' });
    await room.send('hello from the guest');
    expect(made[0]!.calls).toContain('chat:hello from the guest');
    expect(room.state.messages).toEqual([
      { from: 'p1', text: 'hello from the host' },
      { from: room.state.ownPeerId, text: 'hello from the guest' },
    ]);
  });

  it('as a participant: the hub’s roster names the room, and a departure prunes it', async () => {
    const { room, made } = session('Guesty');
    await room.start(false);
    made[0]!.receive({ kind: 'admitted' });
    // The hub sends its roster of admitted participants on every admission.
    made[0]!.receive({
      kind: 'roster',
      entries: [
        { peerId: 'p2', name: 'Ada' },
        { peerId: 'p3', name: 'Bo' },
      ],
    });
    expect(room.state.roster).toEqual([
      { peerId: 'p2', name: 'Ada' },
      { peerId: 'p3', name: 'Bo' },
    ]);
    // The relay reports who is still connected: Bo's socket is gone, so the roster says so.
    made[0]!.receive({ kind: 'presence', peers: ['p1', 'p2'] });
    expect(room.state.roster).toEqual([{ peerId: 'p2', name: 'Ada' }]);
    expect(room.state.relaySockets).toBe(2);
  });

  it('as a participant: a later hub roster does not bring back a member the relay dropped', async () => {
    const { room, made } = session('Guesty');
    await room.start(false);
    made[0]!.receive({ kind: 'admitted' });
    made[0]!.receive({
      kind: 'roster',
      entries: [
        { peerId: 'p2', name: 'Ada' },
        { peerId: 'p3', name: 'Bo' },
      ],
    });
    // Bo's socket is gone; the hub still lists Bo as admitted, and sends its roster again.
    made[0]!.receive({ kind: 'presence', peers: ['p1', 'p2'] });
    made[0]!.receive({
      kind: 'roster',
      entries: [
        { peerId: 'p2', name: 'Ada' },
        { peerId: 'p3', name: 'Bo' },
      ],
    });
    expect(room.state.roster).toEqual([{ peerId: 'p2', name: 'Ada' }]);
  });

  it('keeps the sender’s peer id on an arriving line', async () => {
    const { room, made } = session();
    await room.start(true);
    made[0]!.receive({ kind: 'knock', knock: { peerId: 'p4', name: 'Guesty', kind: 'browser' } });
    await room.admit('p4');
    made[0]!.receive({ kind: 'chat', from: 'p4', text: 'hi all', path: 'webrtc' });
    expect(room.state.messages.at(-1)).toEqual({ from: 'p4', text: 'hi all' });
  });

  it('reports a denied participant instead of leaving them waiting', async () => {
    const { room, made } = session('Guesty');
    await room.start(false);
    made[0]!.receive({ kind: 'denied' });
    expect(room.state.phase).toBe('denied');
  });

  it('says the relay dropped, and shows the relay’s message without its code', async () => {
    const { room, made } = session();
    await room.start(true);
    made[0]!.receive({ kind: 'disconnected' });
    expect(room.state.connectionNote).toMatch(/dropped/);
    made[0]!.receive({ kind: 'error', code: 'rate_limited', message: 'Too many messages' });
    expect(room.state.connectionNote).toBe('Too many messages');
    // A message to someone who has already left is not a connection problem to report.
    made[0]!.receive({
      kind: 'error',
      code: 'unknown_recipient',
      message: 'Recipient is not in this room',
    });
    expect(room.state.connectionNote).toBe('Too many messages');
  });

  it('shows the reason when the room cannot be opened, and closes the transport', async () => {
    const made: FakeTransport[] = [];
    const failing = new RoomSession({
      name: 'Hosty',
      create: (role, events) => {
        const transport = new FakeTransport(role, events);
        transport.connect = async () => {
          throw new Error('timed out joining the room');
        };
        made.push(transport);
        return transport;
      },
    });
    await failing.start(true);
    expect(failing.state).toMatchObject({
      phase: 'error',
      errorMessage: 'timed out joining the room',
    });
    expect(made[0]?.calls).toContain('close');
  });

  it('a returning host whose room is live knocks with its seat at the door and opens no hub', async () => {
    // The hub this host had died with its old socket, and the room's door moved to its state
    // host. The host knocks with its seat as any returning person does, and is no door itself.
    const { room, made } = session('Sam', undefined, ['p2', 'p3']);
    await room.start(true, 'seat-hash');
    expect(made.map((transport) => transport.role)).toEqual(['host', 'participant']);
    expect(made[0]?.calls).toEqual(['connect', 'close']);
    expect(made[1]?.calls).toEqual(['connect', 'knock']);
    expect(room.state).toMatchObject({ phase: 'lobby', isHost: true, door: false });
    made[1]?.receive({ kind: 'admitted' });
    expect(room.state.phase).toBe('admitted');
    room.close();
  });

  it('repeats an unanswered knock until a door answers it', async () => {
    // A room between doors (its state host just moved) hears nothing; the next door must still
    // hear the person waiting.
    vi.useFakeTimers();
    try {
      const { room, made } = session('Guesty');
      await room.start(false);
      expect(made[0]?.calls).toEqual(['connect', 'knock']);
      await vi.advanceTimersByTimeAsync(REKNOCK_MS * 2);
      expect(made[0]?.calls).toEqual(['connect', 'knock', 'knock', 'knock']);
      made[0]?.receive({ kind: 'admitted' });
      await vi.advanceTimersByTimeAsync(REKNOCK_MS * 2);
      expect(made[0]?.calls.filter((call) => call === 'knock')).toHaveLength(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a returning knocker re-knocks quickly for its first seconds, then every five', async () => {
    vi.useFakeTimers();
    try {
      const { room, made } = session('Guesty');
      await room.start(false, 'seat-hash');
      expect(made[0]?.calls).toEqual(['connect', 'knock']);
      await vi.advanceTimersByTimeAsync(FAST_REKNOCK_MS);
      expect(made[0]?.calls).toEqual(['connect', 'knock', 'knock']);
      await vi.advanceTimersByTimeAsync(FAST_REKNOCK_WINDOW_MS);
      const fast = made[0]?.calls.filter((call) => call === 'knock').length ?? 0;
      await vi.advanceTimersByTimeAsync(REKNOCK_MS);
      expect(made[0]?.calls.filter((call) => call === 'knock').length).toBe(fast + 1);
      made[0]?.receive({ kind: 'admitted' });
      await vi.advanceTimersByTimeAsync(REKNOCK_MS * 2);
      expect(made[0]?.calls.filter((call) => call === 'knock').length).toBe(fast + 1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a promoted state host opens the door: knocks and admissions are its own from then on', async () => {
    const { room, made } = session('Ada');
    await room.start(false);
    const transport = made[0] as FakeTransport;
    transport.receive({ kind: 'admitted' });
    expect(room.state.door).toBe(false);
    // A knock before the door opens is nobody's to show.
    transport.receive({ kind: 'knock', knock: { peerId: 'p9', name: 'Early', kind: 'browser' } });
    expect(room.state.knocks).toEqual([]);

    room.openDoor([{ peerId: 'p2', name: 'Bo' }]);
    expect(room.state.door).toBe(true);
    expect(room.state.knocks.map((knock) => knock.name)).toEqual(['Early']);
    expect(room.state.roster.map((entry) => entry.name)).toEqual(['Bo']);
    await room.admit('p9');
    expect(transport.calls).toContain('admit:p9');
    expect(room.state.knocks).toEqual([]);

    // Another state host leads now: the door closes and its lobby goes with it.
    room.closeDoor();
    expect(room.state.door).toBe(false);
    expect(transport.calls.at(-1)).toBe('closeDoor');
    room.close();
  });

  it('a promoted host whose relay drops a member keeps that member out of its roster', async () => {
    const { room, made } = session('Guesty');
    await room.start(false);
    const transport = made[0] as FakeTransport;
    transport.receive({ kind: 'admitted' });
    room.openDoor([
      { peerId: 'p2', name: 'Ada' },
      { peerId: 'p3', name: 'Bo' },
    ]);
    transport.receive({ kind: 'presence', peers: ['p1', 'p2'] });
    // A knock makes the door sync its roster from the transport, which still lists Bo.
    transport.receive({ kind: 'knock', knock: { peerId: 'p9', name: 'Late', kind: 'browser' } });
    expect(room.state.roster).toEqual([{ peerId: 'p2', name: 'Ada' }]);
    room.close();
  });

  it('takes the role from setRole: joining after choosing "I am joining" never opens a hub', async () => {
    // The page's bug in the e2e: the role buttons set a page flag, but the page copied the
    // session's state back over it at start-up, so a guest's click was forgotten and the
    // page tried to open a host. The session is the source of truth for the role.
    const { room, made } = session('Guesty');
    room.setRole(false);
    await room.start(false);
    expect(made[0]?.role).toBe('participant');
    expect(room.state.isHost).toBe(false);
    expect(room.state.phase).toBe('lobby');

    // ...and choosing the host role is honoured just as directly.
    const asHost = session('Hosty');
    asHost.room.setRole(true);
    await asHost.room.start(true);
    expect(asHost.made[0]?.role).toBe('host');
    expect(asHost.room.state.phase).toBe('admitted');
  });

  it('ignores start with no name, and ignores a second start once in the room', async () => {
    const { room, made } = session('   ');
    await room.start(true);
    expect(made).toHaveLength(0);
    expect(room.state.phase).toBe('name');

    const second = session();
    await second.room.start(true);
    await second.room.start(true);
    expect(second.made).toHaveLength(1);
  });

  it('explains a link without a key', () => {
    const { room } = session('');
    room.setKeyMissing();
    expect(room.state.phase).toBe('error');
    expect(room.state.errorMessage).toMatch(/no room key/);
  });

  it('explains an insecure origin and names the address to open instead', () => {
    const { room, made } = session('');
    room.setInsecureContext('http://box.local:4173');
    expect(room.state.phase).toBe('error');
    expect(room.state.errorMessage).toMatch(/secure context/);
    expect(room.state.errorMessage).toContain('https://box.local:4173');
    expect(made).toHaveLength(0);
  });

  it('does not add a line that failed to send, or an empty one', async () => {
    const { room, made } = session();
    await room.start(true);
    made[0]!.chatRejects = true;
    await expect(room.send('lost')).rejects.toThrow('relay leg is not open');
    expect(room.state.messages).toEqual([]);
    await room.send('   ');
    expect(made[0]!.calls).not.toContain('chat:   ');
  });
});

describe('RoomSession knock-only arrival (ADR 0070)', () => {
  it('marks a knock-only visit so the form says the name is readable by link holders', async () => {
    const made: FakeTransport[] = [];
    const room = new RoomSession({
      name: 'Visitor',
      knockOnly: true,
      create: (role, events) => {
        const transport = new FakeTransport(role, events);
        made.push(transport);
        return transport;
      },
    });
    expect(room.state.knockOnly).toBe(true);
    await room.start(false);
    expect(made[0]?.calls).toEqual(['connect', 'knock']);
    expect(room.state.phase).toBe('lobby');
  });

  it('shows the busy notice and keeps re-knocking with backoff when the state host replies lobby-full', async () => {
    vi.useFakeTimers();
    try {
      const made: FakeTransport[] = [];
      const room = new RoomSession({
        name: 'Visitor',
        knockOnly: true,
        create: (role, events) => {
          const transport = new FakeTransport(role, events);
          made.push(transport);
          return transport;
        },
      });
      await room.start(false);
      expect(made[0]?.calls).toEqual(['connect', 'knock']);
      // Any holder of the same knock link can seal this refusal: it must never stop the knock.
      made[0]?.events.onKnockRefusal?.('lobby-full');
      expect(room.state.phase).toBe('lobby');
      expect(room.state.knockNotice).toBe("This group's door is busy. Try again later.");
      await vi.advanceTimersByTimeAsync(REKNOCK_MS * 2 - 1);
      expect(made[0]?.calls.filter((call) => call === 'knock')).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(made[0]?.calls.filter((call) => call === 'knock')).toHaveLength(2);
      // A second refusal doubles the pause before the next knock.
      made[0]?.events.onKnockRefusal?.('lobby-full');
      await vi.advanceTimersByTimeAsync(REKNOCK_MS * 4 - 1);
      expect(made[0]?.calls.filter((call) => call === 'knock')).toHaveLength(2);
      await vi.advanceTimersByTimeAsync(1);
      expect(made[0]?.calls.filter((call) => call === 'knock')).toHaveLength(3);
      made[0]?.receive({ kind: 'admitted' });
      expect(room.state.knockNotice).toBe('');
      await vi.advanceTimersByTimeAsync(REKNOCK_MS * 8);
      expect(made[0]?.calls.filter((call) => call === 'knock')).toHaveLength(3);
      room.close();
    } finally {
      vi.useRealTimers();
    }
  });
});
