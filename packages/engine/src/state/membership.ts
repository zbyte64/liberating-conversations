/**
 * Membership and room-role reducers: joins, invites, consent, identity changes, departures, capabilities, settings and reach.
 */
import { cloneRotation } from './clone.js';
import {
  dropFromGate,
  dropPromptAnswers,
  moveIdentityReferences,
  moveOwnership,
  releaseSeats,
} from './identity.js';
import { setScopes } from './session.js';
import { type Draft, type EventReducers, unique } from './shared.js';
import { dropTurnSeat, syncTurnRoster } from './turns.js';
import { DEFAULT_MEMBER_CAPABILITIES, HOST_CAPABILITIES } from '../capabilities.js';
import { BOARD_STEP_ID, type Event, type SessionMember } from '../model.js';
import { keyBarredAt, seatBarredAt, utcDateAt } from '../removal.js';
import { isConsentEligible } from '../consent.js';

/** Reduce `memberJoined`. */
function reduceMemberJoined(
  next: Draft,
  event: Extract<Event, { readonly type: 'memberJoined' }>,
  at: number,
): void {
  // An admission is one member per socket. Two people may share a display name, so the
  // reducer never guesses that a same-named arrival is somebody who left; a rejoin is the
  // identity claim's job (`identityChanged`), which names the previous socket.
  // A removed seat or key stays barred until the review date or a lift (ADR 0065): an
  // admission never lifts a removal, however the member arrived.
  if (
    (event.member.seat !== undefined && seatBarredAt(next, event.member.seat, at)) ||
    (event.member.key !== undefined && keyBarredAt(next, event.member.key, at))
  ) {
    return;
  }
  const suspended = (next.suspensions ?? []).some((record) => record.member === event.member.peer);
  const removed = (next.removals ?? []).some(
    (record) => record.member === event.member.peer && record.review > utcDateAt(at),
  );
  const existing = next.roster.find((member) => member.peer === event.member.peer);
  const others = next.roster.filter((member) => member.peer !== event.member.peer);
  next.roster = [
    ...others,
    {
      ...event.member,
      admittedAt: existing?.admittedAt ?? at,
      capabilities: [...event.member.capabilities],
    },
  ];
  next.lobby = next.lobby.filter((knock) => knock.peer !== event.member.peer);
  // `reduceMemberJoined` no longer lifts a removal or a suspension; only the review date, a
  // lift or the group's objection does (ADR 0065 §2, §3).
  if (!suspended && !removed) {
    next.banned = next.banned.filter((peer) => peer !== event.member.peer);
  }
  // A late joiner is appended to a running rotation's seats (see `extendedRotation`): the
  // event carries the new state, so the reducer never has to guess the seat order.
  if (event.rotation !== undefined) {
    next.rotation = event.rotation ? cloneRotation(event.rotation) : null;
  }
  syncTurnRoster(next, at);
  return;
}

/** Reduce `memberInvited`. */
function reduceMemberInvited(
  next: Draft,
  event: Extract<Event, { readonly type: 'memberInvited' }>,
  at: number,
): void {
  // An invited member is on the roster from the invite: member defaults, a person, with
  // the seat hash their personal link will prove. The first claim clears `invited`.
  const member: SessionMember = {
    peer: event.peer,
    name: event.name,
    capabilities: [...DEFAULT_MEMBER_CAPABILITIES],
    agent: false,
    joinedAt: at,
    admittedAt: at,
    seat: event.seat,
    invited: true,
  };
  const others = next.roster.filter((candidate) => candidate.peer !== event.peer);
  next.roster = [...others, member];
  next.lobby = next.lobby.filter((knock) => knock.peer !== event.peer);
  return;
}

/** Reduce `guestInvited`. */
function reduceGuestInvited(
  next: Draft,
  event: Extract<Event, { readonly type: 'guestInvited' }>,
  at: number,
): void {
  // A guest respondent (ADR 0047): on the roster so the room can show their answer and
  // the gate can tell their writes apart, but holding no room capability and never part
  // of groups, quorums or counts. The first identity claim clears `invited`.
  const guest = {
    ...event.guest,
    ...(event.guest.readBack !== undefined ? { readBack: { ...event.guest.readBack } } : {}),
  };
  const member: SessionMember = {
    peer: event.peer,
    name: event.name,
    capabilities: [],
    agent: false,
    joinedAt: at,
    admittedAt: at,
    kind: 'guest',
    seat: event.seat,
    invited: true,
    guest,
  };
  const others = next.roster.filter((candidate) => candidate.peer !== event.peer);
  next.roster = [...others, member];
  next.lobby = next.lobby.filter((knock) => knock.peer !== event.peer);
  return;
}

/** Reduce `guestConsented`. */
function reduceGuestConsented(
  next: Draft,
  event: Extract<Event, { readonly type: 'guestConsented' }>,
  _at: number,
): void {
  next.roster = next.roster.map((member) =>
    member.peer === event.peer && member.guest !== undefined
      ? { ...member, guest: { ...member.guest, consentedAt: event.at } }
      : member,
  );
  return;
}

/** Reduce `lobbyJoined`. */
function reduceLobbyJoined(
  next: Draft,
  event: Extract<Event, { readonly type: 'lobbyJoined' }>,
  _at: number,
): void {
  if (next.roster.some((member) => member.peer === event.knock.peer)) return;
  if (next.banned.includes(event.knock.peer)) return;
  if (event.knock.key !== undefined && keyBarredAt(next, event.knock.key, _at)) return;
  const others = next.lobby.filter((knock) => knock.peer !== event.knock.peer);
  next.lobby = [...others, { ...event.knock, requested: [...event.knock.requested] }];
  return;
}

/** Reduce `lobbyDenied`. */
function reduceLobbyDenied(
  next: Draft,
  event: Extract<Event, { readonly type: 'lobbyDenied' }>,
  _at: number,
): void {
  next.lobby = next.lobby.filter((knock) => knock.peer !== event.peer);
  next.banned = next.banned.includes(event.peer) ? next.banned : [...next.banned, event.peer];
  return;
}

/** Reduce `identityChanged`. */
function reduceIdentityChanged(
  next: Draft,
  event: Extract<Event, { readonly type: 'identityChanged' }>,
  at: number,
): void {
  // The person re-joining under a new relay socket: their member entry moves to the new
  // id, keeping role capabilities, admission order and kind — so the roster, their "my
  // group" and everything they wrote keep naming them.
  const previous = next.roster.find((member) => member.peer === event.from);
  if (!previous || event.from === event.peer) return;
  // The new socket may have been admitted before its claim arrived (a reload whose knock
  // beat the identity body). Anything it owns in those seconds belongs to this person:
  // consolidate it under the old id first, so the move below carries all of it across and
  // nothing is left owned by a socket that no longer has a member entry.
  if (next.roster.some((member) => member.peer === event.peer)) {
    // Drop the briefly admitted socket's turn seat before the old seat is renamed onto it,
    // so the person keeps their original place instead of appearing twice.
    dropTurnSeat(next, event.peer, at);
    moveOwnership(next, event.peer, event.from);
  }
  // The move clears `invited`: the first claim is when a personally invited member took
  // their seat. Copy the fields explicitly so the flag cannot ride along.
  const moved: SessionMember = {
    peer: event.peer,
    name: event.name ?? previous.name,
    capabilities: previous.capabilities,
    agent: previous.agent,
    joinedAt: previous.joinedAt,
    ...(previous.invited === true
      ? { admittedAt: at }
      : previous.admittedAt !== undefined
        ? { admittedAt: previous.admittedAt }
        : {}),
    ...(previous.kind !== undefined ? { kind: previous.kind } : {}),
    ...((event.seat ?? previous.seat) !== undefined
      ? { seat: (event.seat ?? previous.seat) as string }
      : {}),
    ...((event.key ?? previous.key) !== undefined
      ? { key: (event.key ?? previous.key) as string }
      : {}),
    ...(previous.model !== undefined ? { model: previous.model } : {}),
    ...(previous.operator !== undefined ? { operator: previous.operator } : {}),
    ...(previous.guest !== undefined
      ? {
          guest: {
            ...previous.guest,
            ...(previous.guest.readBack !== undefined
              ? { readBack: { ...previous.guest.readBack } }
              : {}),
          },
        }
      : {}),
    ...(previous.nudgedSteps !== undefined
      ? { nudgedSteps: previous.nudgedSteps.map((entry) => ({ ...entry })) }
      : {}),
    ...(previous.lastDigestAt !== undefined ? { lastDigestAt: previous.lastDigestAt } : {}),
  };
  // The peer running the engine follows its socket to the new id (a host that restarted or
  // came back after a network change), and the room's owner keeps the room's protection
  // under the new socket: the host duties are delegated from the person the room belongs
  // to, not from a socket id.
  if (next.stateHost === event.from) next.stateHost = event.peer;
  if (next.roomHost === event.from) next.roomHost = event.peer;
  if (next.acting?.peer === event.from) next.acting = { ...next.acting, peer: event.peer };
  // One entry for the person, under their new socket: the old id and the briefly-admitted
  // new id both give way to the moved member (a swap would leave the stale one behind).
  next.roster = [
    ...next.roster.filter((member) => member.peer !== event.from && member.peer !== event.peer),
    moved,
  ];
  next.lobby = next.lobby.map((knock) =>
    knock.peer === event.from ? { ...knock, peer: event.peer } : knock,
  );
  // Their own artifacts move with them. Group-scoped values stay where they are: a
  // group's output belongs to the group id, not to whoever wrote it.
  next.artifacts = next.artifacts.map((artifact) =>
    artifact.owner === event.from && artifact.scope === 'participant'
      ? { ...artifact, owner: event.peer }
      : artifact,
  );
  next.outputs = next.outputs.map((artifact) =>
    artifact.owner === event.from && artifact.scope === 'participant'
      ? { ...artifact, owner: event.peer }
      : artifact,
  );
  // The grouping of the current step follows the person into their new socket id.
  next.groups = next.groups.map((group) =>
    group.members.includes(event.from)
      ? {
          ...group,
          members: group.members.map((peer) => (peer === event.from ? event.peer : peer)),
        }
      : group,
  );
  if (next.rotation && next.rotation.seats.includes(event.from)) {
    next.rotation = cloneRotation({
      ...next.rotation,
      seats: next.rotation.seats.map((peer) => (peer === event.from ? event.peer : peer)),
      seen: next.rotation.seen.map(
        ([first, second]) =>
          [
            first === event.from ? event.peer : first,
            second === event.from ? event.peer : second,
          ] as [string, string],
      ),
    });
  }
  // A summary screen's values name their owner the same way.
  if (next.summary) {
    next.summary = {
      ...next.summary,
      artifacts: next.summary.artifacts.map((artifact) =>
        artifact.owner === event.from && artifact.scope === 'participant'
          ? { ...artifact, owner: event.peer }
          : artifact,
      ),
    };
  }
  moveIdentityReferences(next, event.from, event.peer);
  syncTurnRoster(next, at);
  return;
}

/** Reduce `keyBound`: a member's group key is bound or moved by consent (ADR 0069). */
function reduceKeyBound(
  next: Draft,
  event: Extract<Event, { readonly type: 'keyBound' }>,
  _at: number,
): void {
  if (event.key === undefined) return;
  next.roster = next.roster.map((member) =>
    member.peer === event.peer ? { ...member, key: event.key } : member,
  );
  if (next.removals !== undefined) {
    next.removals = next.removals.map((record) =>
      record.member === event.peer ? { ...record, key: event.key } : record,
    );
  }
  if (next.suspensions !== undefined) {
    next.suspensions = next.suspensions.map((record) =>
      record.member === event.peer ? { ...record, key: event.key } : record,
    );
  }
  return;
}

/** The departures a room keeps for its decision records (ADR 0081 §1). */
const DEPARTURES_MAX = 100;

/** Keep who left while a structure ran, when they had a say in its decisions (ADR 0081 §1). */
function recordDeparture(next: Draft, leaving: SessionMember | undefined, at: number): void {
  if (leaving === undefined || next.current === null || !isConsentEligible(next, leaving)) return;
  next.departures = [
    ...(next.departures ?? []),
    {
      peer: leaving.peer,
      name: leaving.name,
      ...(leaving.seat !== undefined ? { seat: leaving.seat } : {}),
      at,
    },
  ].slice(-DEPARTURES_MAX);
}

/** Reduce `memberLeft`. */
function dropMemberFlags(next: Draft, peer: string): void {
  if (next.flags === undefined) return;
  const remaining = next.flags.filter((flag) => flag.peer !== peer && flag.relayedBy !== peer);
  if (remaining.length === 0) delete next.flags;
  else next.flags = remaining;
}

function reduceMemberLeft(
  next: Draft,
  event: Extract<Event, { readonly type: 'memberLeft' }>,
  at: number,
): void {
  const leaving = next.roster.find((member) => member.peer === event.peer);
  if (
    leaving !== undefined &&
    leaving.agent !== true &&
    next.current !== null &&
    next.summary === null
  ) {
    next.stepDepartures = (next.stepDepartures ?? 0) + 1;
  }
  recordDeparture(next, leaving, at);
  dropMemberFlags(next, event.peer);
  next.roster = next.roster.filter((member) => member.peer !== event.peer);
  next.lobby = next.lobby.filter((knock) => knock.peer !== event.peer);
  dropPromptAnswers(next, event.peer);
  // A person's own notes leave with them; their group keeps its id so a re-admitted peer
  // can be placed back among familiar faces. String-level board notes stay on the board.
  next.artifacts = next.artifacts.filter(
    (artifact) =>
      artifact.stepId === BOARD_STEP_ID ||
      artifact.owner !== event.peer ||
      artifact.scope !== 'participant',
  );
  next.rotation = event.rotation ? cloneRotation(event.rotation) : null;
  releaseSeats(next, event.peer);
  dropFromGate(next, event.peer);
  syncTurnRoster(next, at);
  return;
}

/** Reduce `kicked`. */
function reduceKicked(
  next: Draft,
  event: Extract<Event, { readonly type: 'kicked' }>,
  at: number,
): void {
  const leaving = next.roster.find((member) => member.peer === event.peer);
  if (
    leaving !== undefined &&
    leaving.agent !== true &&
    next.current !== null &&
    next.summary === null
  ) {
    next.stepDepartures = (next.stepDepartures ?? 0) + 1;
  }
  recordDeparture(next, leaving, at);
  dropMemberFlags(next, event.peer);
  next.roster = next.roster.filter((member) => member.peer !== event.peer);
  next.lobby = next.lobby.filter((knock) => knock.peer !== event.peer);
  dropPromptAnswers(next, event.peer);
  next.artifacts = next.artifacts.filter(
    (artifact) =>
      artifact.stepId === BOARD_STEP_ID ||
      artifact.owner !== event.peer ||
      artifact.scope !== 'participant',
  );
  if (!next.banned.includes(event.peer)) next.banned = [...next.banned, event.peer];
  next.rotation = event.rotation ? cloneRotation(event.rotation) : null;
  if (next.asker === event.peer) delete next.asker;
  releaseSeats(next, event.peer);
  dropFromGate(next, event.peer);
  syncTurnRoster(next, at);
  return;
}

/** Reduce `roomHostActing`. */
function reduceRoomHostActing(
  next: Draft,
  event: Extract<Event, { readonly type: 'roomHostActing' }>,
  _at: number,
): void {
  // One acting host at a time: whoever stood in before gives back exactly what they held.
  if (next.acting) setScopes(next, next.acting.peer, next.acting.scopes);
  next.acting = { peer: event.acting, owner: event.owner, scopes: [...event.scopes] };
  // The acting host gains the owner's host duties and facilitation, on top of what they hold.
  next.roster = next.roster.map((member) =>
    member.peer === event.acting
      ? { ...member, capabilities: unique([...member.capabilities, ...HOST_CAPABILITIES]) }
      : member,
  );
  return;
}

/** Reduce `roomHostReturned`. */
function reduceRoomHostReturned(
  next: Draft,
  event: Extract<Event, { readonly type: 'roomHostReturned' }>,
  _at: number,
): void {
  setScopes(next, event.acting, event.scopes);
  next.acting = null;
  next.roomHost = event.owner;
  return;
}

/** Reduce `capabilitiesGranted`. */
function reduceCapabilitiesGranted(
  next: Draft,
  event: Extract<Event, { readonly type: 'capabilitiesGranted' }>,
  _at: number,
): void {
  next.roster = next.roster.map((member) =>
    member.peer === event.peer
      ? { ...member, capabilities: unique([...member.capabilities, ...event.capabilities]) }
      : member,
  );
  return;
}

/** Reduce `capabilitiesRevoked`. */
function reduceCapabilitiesRevoked(
  next: Draft,
  event: Extract<Event, { readonly type: 'capabilitiesRevoked' }>,
  _at: number,
): void {
  next.roster = next.roster.map((member) =>
    member.peer === event.peer
      ? {
          ...member,
          capabilities: member.capabilities.filter(
            (capability) => !event.capabilities.includes(capability),
          ),
        }
      : member,
  );
  return;
}

/** Reduce `settingsChanged`. */
function reduceSettingsChanged(
  next: Draft,
  event: Extract<Event, { readonly type: 'settingsChanged' }>,
  _at: number,
): void {
  // Which structures run is fixed by `sessionStarted` (the string), but the settings are
  // carried in the state so every peer can show them: `disableLocalSaving` and the removal
  // rule (ADR 0065) are the ones the room acts on today.
  next.settings = {
    ...event.settings,
  };
  return;
}

/** Reduce `knockLinkRotated` (ADR 0070): a new knock epoch retires the old knock-only link. */
function reduceKnockLinkRotated(
  next: Draft,
  event: Extract<Event, { readonly type: 'knockLinkRotated' }>,
  _at: number,
): void {
  next.knockEpoch = event.epoch;
  return;
}

/** Reduce `rosterChanged`. */
function reduceRosterChanged(
  next: Draft,
  event: Extract<Event, { readonly type: 'rosterChanged' }>,
  _at: number,
): void {
  next.rotation = event.rotation ? cloneRotation(event.rotation) : null;
  return;
}

/** Reduce `memberSuspended`: a kick waits as a suspension while the group decides (ADR 0065 §3). */
function reduceMemberSuspended(
  next: Draft,
  event: Extract<Event, { readonly type: 'memberSuspended' }>,
  _at: number,
): void {
  const record = { ...event.suspension };
  next.suspensions = [
    ...(next.suspensions ?? []).filter(
      (existing) => existing.changeId !== record.changeId && existing.member !== record.member,
    ),
    record,
  ];
  return;
}

/** Reduce `suspensionLifted`: the seat works again and the peer's temporary ban leaves. */
function reduceSuspensionLifted(
  next: Draft,
  event: Extract<Event, { readonly type: 'suspensionLifted' }>,
  _at: number,
): void {
  const left = (next.suspensions ?? []).filter(
    (record) => record.changeId !== event.changeId && record.member !== event.member,
  );
  if (left.length === 0) delete next.suspensions;
  else next.suspensions = left;
  next.banned = next.banned.filter((peer) => peer !== event.member);
  return;
}

/** Reduce `removalResponded`: the person concerned's own words, editable while the change is open. */
function reduceRemovalResponded(
  next: Draft,
  event: Extract<Event, { readonly type: 'removalResponded' }>,
  _at: number,
): void {
  next.processChanges = (next.processChanges ?? []).map((change) =>
    change.id === event.changeId && change.status === 'open'
      ? { ...change, response: { text: event.text, at: event.at } }
      : change,
  );
  return;
}

/** Reduce `memberRemoved`: the removal sticks to the seat until its review date or a lift. */
function reduceMemberRemoved(
  next: Draft,
  event: Extract<Event, { readonly type: 'memberRemoved' }>,
  _at: number,
): void {
  const record = {
    member: event.member,
    name: event.name,
    ...(event.seat !== undefined ? { seat: event.seat } : {}),
    ...(event.key !== undefined ? { key: event.key } : {}),
    review: event.review,
    at: event.at,
    agreedBy: [...event.agreedBy],
  };
  next.removals = [
    ...(next.removals ?? []).filter(
      (existing) =>
        existing.member !== record.member &&
        (record.seat === undefined || existing.seat !== record.seat) &&
        (record.key === undefined || existing.key !== record.key),
    ),
    record,
  ];
  const suspensions = (next.suspensions ?? []).filter(
    (existing) => existing.member !== event.member,
  );
  if (suspensions.length === 0) delete next.suspensions;
  else next.suspensions = suspensions;
  return;
}

/** Reduce `removalRenewed`: a new term for an existing removal (ADR 0065 §4). */
function reduceRemovalRenewed(
  next: Draft,
  event: Extract<Event, { readonly type: 'removalRenewed' }>,
  _at: number,
): void {
  next.removals = (next.removals ?? []).map((record) =>
    record.member === event.member
      ? {
          ...record,
          review: event.review,
          at: event.at,
          agreedBy: [...event.agreedBy],
        }
      : record,
  );
  return;
}

/** Reduce `removalLifted`: a removal ends early by the group's consent (ADR 0065 §4). */
function reduceRemovalLifted(
  next: Draft,
  event: Extract<Event, { readonly type: 'removalLifted' }>,
  _at: number,
): void {
  next.removals = (next.removals ?? []).filter((record) => record.member !== event.member);
  return;
}

/** Reduce `reachRecorded`. */
function reduceReachRecorded(
  next: Draft,
  event: Extract<Event, { readonly type: 'reachRecorded' }>,
  _at: number,
): void {
  // Per-member reach ledger: a nudge is remembered against the current string entry and
  // step so the same step id in a later entry starts fresh; a digest stamps the host clock.
  const entry = next.stringIndex ?? 0;
  next.roster = next.roster.map((member) => {
    if (member.peer !== event.peer) return member;
    if (event.kind === 'digest') return { ...member, lastDigestAt: event.at };
    const nudgedSteps = member.nudgedSteps ?? [];
    if (nudgedSteps.some((nudge) => nudge.entry === entry && nudge.stepId === event.stepId)) {
      return member;
    }
    return {
      ...member,
      nudgedSteps: [...nudgedSteps, { entry, stepId: event.stepId }],
    };
  });
  return;
}

/** Reduce `askerSet`. */
function reduceAskerSet(
  next: Draft,
  event: Extract<Event, { readonly type: 'askerSet' }>,
  _at: number,
): void {
  next.asker = event.peer;
  return;
}

export const membershipReducers = {
  memberJoined: reduceMemberJoined,
  memberInvited: reduceMemberInvited,
  guestInvited: reduceGuestInvited,
  guestConsented: reduceGuestConsented,
  lobbyJoined: reduceLobbyJoined,
  lobbyDenied: reduceLobbyDenied,
  identityChanged: reduceIdentityChanged,
  keyBound: reduceKeyBound,
  memberLeft: reduceMemberLeft,
  kicked: reduceKicked,
  memberSuspended: reduceMemberSuspended,
  suspensionLifted: reduceSuspensionLifted,
  removalResponded: reduceRemovalResponded,
  memberRemoved: reduceMemberRemoved,
  removalRenewed: reduceRemovalRenewed,
  removalLifted: reduceRemovalLifted,
  roomHostActing: reduceRoomHostActing,
  roomHostReturned: reduceRoomHostReturned,
  capabilitiesGranted: reduceCapabilitiesGranted,
  capabilitiesRevoked: reduceCapabilitiesRevoked,
  settingsChanged: reduceSettingsChanged,
  knockLinkRotated: reduceKnockLinkRotated,
  rosterChanged: reduceRosterChanged,
  reachRecorded: reduceReachRecorded,
  askerSet: reduceAskerSet,
} satisfies Pick<
  EventReducers,
  | 'memberJoined'
  | 'memberInvited'
  | 'guestInvited'
  | 'guestConsented'
  | 'lobbyJoined'
  | 'lobbyDenied'
  | 'identityChanged'
  | 'keyBound'
  | 'memberLeft'
  | 'kicked'
  | 'memberSuspended'
  | 'suspensionLifted'
  | 'removalResponded'
  | 'memberRemoved'
  | 'removalRenewed'
  | 'removalLifted'
  | 'roomHostActing'
  | 'roomHostReturned'
  | 'capabilitiesGranted'
  | 'capabilitiesRevoked'
  | 'settingsChanged'
  | 'knockLinkRotated'
  | 'rosterChanged'
  | 'reachRecorded'
  | 'askerSet'
>;
