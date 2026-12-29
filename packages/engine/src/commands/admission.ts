/**
 * Who is in the room: invitations, consent, admission, capability grants, kicks and room settings.
 */
import { isDidKey } from '@libcon/protocol';
import { kickSuspensionEvents } from './process.js';
import { extendedRotation } from './rotation.js';
import { type CommandContext, currentStep, GUEST_WRITE_COMMANDS, reject } from './shared.js';
import { assemblyAdmissionIssue } from '../assembly.js';
import { defaultCapabilitiesFor, holds, isCapability } from '../capabilities.js';
import {
  charterAgentAdmissionRefusal,
  charterAgentDefaults,
  charterDeniedCapabilities,
  charterGroupFull,
  charterInviteKnockRefusal,
  charterOf,
} from '../charter.js';
import type {
  ArtifactPlan,
  Command,
  CommandResult,
  Event,
  GuestInvite,
  SessionMember,
  SessionState,
  StepPlan,
} from '../model.js';
import { keyBarredAt, removesByConsent, seatBarredAt } from '../removal.js';
import { invitedPeerId, isSeatValue } from '../seat.js';
import { isGuestMember, memberOf, unique } from '../state/index.js';

// ------------------------------------------------------------------ admission

/** Invite a person by a personal link: a seat hash known before they arrive. */
export function inviteMember(
  state: SessionState,
  command: Extract<Command, { type: 'inviteMember' }>,
  context: CommandContext,
): CommandResult {
  const name = command.name.trim();
  if (name === '' || name.length > 60) {
    return reject('invalid', 'a member name is 1 to 60 characters');
  }
  if (!isSeatValue(command.seat)) {
    return reject('invalid', 'a member seat is 64 lowercase hex digits');
  }
  if (seatBarredAt(state, command.seat, context.now)) {
    return reject('removed', 'that seat is under an active removal or suspension');
  }
  const peer = invitedPeerId(command.seat);
  if (state.roster.some((member) => member.seat === command.seat || member.peer === peer)) {
    return reject('invalid', 'that seat is already on the roster');
  }
  if (state.banned.includes(peer)) {
    return reject('invalid', `${peer} is banned`);
  }
  if (charterGroupFull(state)) {
    return reject(
      'group-full',
      `the group agreed to at most ${charterOf(state)?.size ?? 0} members`,
    );
  }
  return {
    ok: true,
    events: [{ type: 'memberInvited', peer, name, seat: command.seat }],
  };
}

/**
 * Bind a per-group key (did:key) to the member's seat (ADR 0069 §2). The state host verifies
 * the challenge signature before the command runs; the engine checks who may bind and which
 * key may replace which. A member already holding a key moves only with both keys' signatures.
 */
export function bindKey(
  state: SessionState,
  sender: SessionMember,
  command: Extract<Command, { type: 'bindKey' }>,
  context: CommandContext,
): CommandResult {
  if (isGuestMember(sender)) {
    return reject('invalid', 'a guest respondent has no group key');
  }
  if (sender.seat === undefined) {
    return reject('invalid', 'bindKey needs a member holding a seat');
  }
  if (!isDidKey(command.key)) {
    return reject('invalid', 'a group key is an Ed25519 did:key');
  }
  if (keyBarredAt(state, command.key, context.now)) {
    return reject('removed', 'that key is under an active removal or suspension');
  }
  const other = state.roster.find(
    (member) => member.peer !== sender.peer && member.key === command.key,
  );
  if (other !== undefined) {
    return reject('invalid', `${command.key} already belongs to another member`);
  }
  if (sender.key !== undefined) {
    if (sender.key === command.key) return { ok: true, events: [] };
    if (command.oldKey !== sender.key || command.oldSig === undefined) {
      return reject('invalid', 'moving a seat to a new key needs the old key’s signature');
    }
  } else if (command.oldKey !== undefined || command.oldSig !== undefined) {
    return reject('invalid', 'there is no old key to sign for this member');
  }
  return {
    ok: true,
    events: [{ type: 'keyBound', peer: sender.peer, key: command.key, at: context.now }],
  };
}

/** Find one artifact declaration by step and artifact id anywhere in the carried string. */
function findDeclaration(
  state: SessionState,
  stepId: string,
  artifactId: string,
):
  | { readonly structureId: string; readonly step: StepPlan; readonly artifact: ArtifactPlan }
  | undefined {
  for (const structure of state.string.structures) {
    for (const step of structure.steps) {
      if (step.id !== stepId) continue;
      const artifact = step.artifacts.find((candidate) => candidate.id === artifactId);
      if (artifact !== undefined) return { structureId: structure.id, step, artifact };
    }
  }
  return undefined;
}

/**
 * Invite a guest respondent (ADR 0047): one artifact of one step, optional readback. The
 * target must be a participant-scoped score, choice or notes artifact; anything else is refused.
 */
export function inviteGuest(
  state: SessionState,
  command: Extract<Command, { type: 'inviteGuest' }>,
  context: CommandContext,
): CommandResult {
  const name = command.name.trim();
  if (name === '' || name.length > 60) {
    return reject('invalid', 'a guest name is 1 to 60 characters');
  }
  if (!isSeatValue(command.seat)) {
    return reject('invalid', 'a guest seat is 64 lowercase hex digits');
  }
  if (seatBarredAt(state, command.seat, context.now)) {
    return reject('removed', 'that seat is under an active removal or suspension');
  }
  const peer = invitedPeerId(command.seat);
  if (state.roster.some((member) => member.seat === command.seat || member.peer === peer)) {
    return reject('invalid', 'that seat is already on the roster');
  }
  if (state.banned.includes(peer)) return reject('invalid', `${peer} is banned`);
  const target = findDeclaration(state, command.stepId, command.artifactId);
  if (target === undefined) {
    return reject(
      'unknown-artifact',
      `this string declares no ${command.artifactId} in ${command.stepId}`,
    );
  }
  const kind = target.artifact.kind;
  if (kind !== 'score' && kind !== 'choice' && kind !== 'notes') {
    return reject(
      'invalid',
      `a guest answers a score, choice or notes artifact, not ${String(kind)}`,
    );
  }
  if (target.artifact.scope !== 'participant') {
    return reject('invalid', 'a guest artifact must be participant-scoped');
  }
  if (command.readBack !== undefined) {
    const back = findDeclaration(state, command.readBack.stepId, command.readBack.artifactId);
    if (back === undefined) {
      return reject(
        'unknown-artifact',
        `this string declares no readback artifact ${command.readBack.artifactId}`,
      );
    }
    if (
      command.readBack.stepId === command.stepId &&
      command.readBack.artifactId === command.artifactId &&
      target.artifact.kind === 'score' &&
      target.artifact.anonymous === true
    ) {
      return reject(
        'invalid',
        'an anonymous survey cannot be its own readback: guests would see its totals',
      );
    }
  }
  const guest: GuestInvite = {
    stepId: command.stepId,
    artifactId: command.artifactId,
    ...(command.readBack !== undefined
      ? { readBack: { stepId: command.readBack.stepId, artifactId: command.readBack.artifactId } }
      : {}),
  };
  return {
    ok: true,
    events: [{ type: 'guestInvited', peer, name, seat: command.seat, guest }],
  };
}

/** A guest records consent to the consent sentence; relayed by an agent when `relayedBy` is set. */
export function giveConsent(
  member: SessionMember,
  context: CommandContext,
  relayedBy: string | undefined,
): CommandResult {
  if (!isGuestMember(member) || member.guest === undefined) {
    return reject('invalid', 'only a guest gives guest consent');
  }
  if (member.guest.consentedAt !== undefined) return { ok: true, events: [] };
  return {
    ok: true,
    events: [
      {
        type: 'guestConsented',
        peer: member.peer,
        at: context.now,
        ...(relayedBy !== undefined ? { relayedBy } : {}),
      },
    ],
  };
}

/** The refusal for a guest command outside their one artifact, before consent, or off-step. */
export function guestScopeRefusal(
  state: SessionState,
  member: SessionMember,
  command: Command,
): CommandResult | null {
  const guest = member.guest;
  if (guest === undefined) return reject('guest-scope', 'this member has no guest scope');
  if (command.type === 'giveConsent') return null;
  if (GUEST_WRITE_COMMANDS[command.type] !== true) {
    return reject('guest-scope', 'a guest may only answer the artifact they were invited to');
  }
  const artifactId =
    command.type === 'postNote'
      ? (command.artifact ?? command.artifactId)
      : 'artifactId' in command && typeof command.artifactId === 'string'
        ? command.artifactId
        : undefined;
  if (artifactId !== guest.artifactId) {
    return reject('guest-scope', `a guest may only write to ${guest.artifactId}`);
  }
  const target = findDeclaration(state, guest.stepId, guest.artifactId);
  if (target === undefined) return reject('guest-scope', 'the guest artifact is gone');
  const kind = target.artifact.kind;
  const kindOk =
    (command.type === 'score' && kind === 'score') ||
    (command.type === 'choose' && kind === 'choice') ||
    ((command.type === 'postNote' ||
      command.type === 'editNote' ||
      command.type === 'deleteNote') &&
      kind === 'notes');
  if (!kindOk) {
    return reject('guest-scope', `a guest cannot write ${command.type} to ${guest.artifactId}`);
  }
  if (guest.consentedAt === undefined) {
    return reject('guest-consent', 'a guest agrees before answering');
  }
  if (!state.current) return reject('no-session', 'the session has not started');
  if (state.current.structureId !== target.structureId || currentStep(state)?.id !== guest.stepId) {
    // The guest's step is not the running step: before it, or already closed.
    const structure = state.string.structures.find(
      (candidate) => candidate.id === target.structureId,
    );
    const currentStructure = state.string.structures.find(
      (candidate) => candidate.id === state.current?.structureId,
    );
    const guestEntry = state.string.steps.findIndex(
      (entry) => entry.structureId === target.structureId,
    );
    const currentEntry = state.stringIndex ?? 0;
    const guestStepIndex = structure?.steps.findIndex((step) => step.id === guest.stepId) ?? -1;
    const currentStepIndex =
      currentStructure?.steps.findIndex((step) => step.id === currentStep(state)?.id) ?? -1;
    const ahead =
      guestEntry > currentEntry ||
      (guestEntry === currentEntry && guestStepIndex > currentStepIndex);
    return ahead
      ? reject('not-yet-open', 'this step is not open for answers yet')
      : reject('gate-closed', 'this step is closed for submissions');
  }
  if (state.cohorts !== null) {
    return reject('not-yet-open', 'this step is not open for answers yet');
  }
  return null;
}

export function admit(
  state: SessionState,
  sender: SessionMember,
  command: Extract<Command, { type: 'admit' }>,
): CommandResult {
  const knock = state.lobby.find((entry) => entry.peer === command.peer);
  if (!knock) return reject('unknown-peer', `${command.peer} is not waiting in the lobby`);
  const inviteRefusal = charterInviteKnockRefusal(state, knock);
  if (inviteRefusal !== undefined) return reject(inviteRefusal.reason, inviteRefusal.detail);
  // Assembly admission is the vouch (ADR 0073 §4): a knock must declare a model, and when
  // oneSeatPerModel is set a second member with the same model is refused.
  const model = knock.model?.trim();
  const operator = knock.operator?.trim();
  const assemblyIssue = assemblyAdmissionIssue(state, knock);
  if (assemblyIssue !== undefined) return reject(assemblyIssue.reason, assemblyIssue.detail);
  const charterAgentRefusal = charterAgentAdmissionRefusal(state, knock.agent);
  if (charterAgentRefusal !== undefined) {
    return reject(charterAgentRefusal.reason, charterAgentRefusal.detail);
  }
  if (!knock.agent && charterGroupFull(state)) {
    return reject(
      'group-full',
      `the group agreed to at most ${charterOf(state)?.size ?? 0} members`,
    );
  }
  // An explicit list (even an empty one) is used verbatim: the host decided. Without one the
  // knock decides: in an assembly an agent gets the member scopes and a person observes only
  // (ADR 0073 §2, §3); in a people room an agent gets the agent defaults and a person the
  // member scopes. A chartered room clamps the default to its agents ceiling (ADR 0071 §1).
  const explicit = command.capabilities !== undefined;
  const defaults = [...defaultCapabilitiesFor(state.assembly, knock.agent)];
  const requested = explicit
    ? [...(command.capabilities ?? [])]
    : knock.agent
      ? [...charterAgentDefaults(state, defaults)]
      : defaults;
  const invalid = requested.filter((capability) => !isCapability(capability));
  if (invalid.length > 0) return reject('invalid', `unknown capabilities: ${invalid.join(', ')}`);
  if (knock.agent) {
    const denied = charterDeniedCapabilities(state, requested);
    if (denied.length > 0) {
      return reject(
        'over-charter',
        `the charter’s agents ceiling does not allow ${denied.join(', ')}`,
      );
    }
  }
  const overreach = requested.filter((capability) => !sender.capabilities.includes(capability));
  if (overreach.length > 0) {
    return reject('cannot-grant-unheld', `${sender.peer} cannot grant ${overreach.join(', ')}`);
  }
  const member: SessionMember = {
    peer: knock.peer,
    name: knock.name,
    capabilities: unique(requested),
    agent: knock.agent,
    joinedAt: state.roster.reduce((next, entry) => Math.max(next, entry.joinedAt + 1), 0),
    ...(knock.kind !== undefined ? { kind: knock.kind } : {}),
    ...(knock.seat !== undefined ? { seat: knock.seat } : {}),
    ...(knock.key !== undefined ? { key: knock.key } : {}),
    ...(model !== undefined && model !== '' ? { model } : {}),
    ...(operator !== undefined && operator !== '' ? { operator } : {}),
  };
  // A late joiner is appended to a running rotation's seats (see `extendedRotation`).
  const rotation = extendedRotation(state.rotation, [...state.roster, member], state.assembly);
  const event: Event =
    rotation === state.rotation
      ? { type: 'memberJoined', member }
      : { type: 'memberJoined', member, rotation };
  return { ok: true, events: [event] };
}

export function deny(
  state: SessionState,
  command: Extract<Command, { type: 'deny' }>,
): CommandResult {
  const knock = state.lobby.find((entry) => entry.peer === command.peer);
  if (!knock) return reject('unknown-peer', `${command.peer} is not waiting in the lobby`);
  return { ok: true, events: [{ type: 'lobbyDenied', peer: command.peer, name: knock.name }] };
}

/** Rotate the knock-only link (ADR 0070 §4): the next knock epoch retires every `#n=` link. */
export function rotateKnockLink(state: SessionState): CommandResult {
  return {
    ok: true,
    events: [
      { type: 'knockLinkRotated', epoch: (state.knockEpoch ?? 0) + 1 },
      // Retire pending knock-only knocks: their link's epoch is gone, so they cannot be
      // welcomed; `lobbyDenied` is the same record `dropKnock` writes.
      ...state.lobby
        .filter((knock) => knock.via === 'knock')
        .map((knock) => ({ type: 'lobbyDenied' as const, peer: knock.peer, name: knock.name })),
    ],
  };
}

function isHost(member: SessionMember): boolean {
  return holds(member, 'host:settings');
}

export function grant(
  state: SessionState,
  sender: SessionMember,
  command: Extract<Command, { type: 'grant' }>,
): CommandResult {
  const target = memberOf(state, command.peer);
  if (!target) return reject('unknown-peer', `${command.peer} is not admitted`);
  if (target.peer === sender.peer) return reject('cannot-change-own-scope', 'grant your own scope');
  // No acting against the host: host protection follows the person the room belongs to, so a
  // delegate (anybody but that person) cannot change the host's scope at all.
  if (sender.peer !== state.roomHost && isHost(target)) {
    return reject('cannot-target-host', "the host's scope cannot be changed by a delegate");
  }
  const invalid = command.capabilities.filter((capability) => !isCapability(capability));
  if (invalid.length > 0) return reject('invalid', `unknown capabilities: ${invalid.join(', ')}`);
  if (target.agent) {
    const denied = charterDeniedCapabilities(state, command.capabilities);
    if (denied.length > 0) {
      return reject(
        'over-charter',
        `the charter’s agents ceiling does not allow ${denied.join(', ')}`,
      );
    }
  }
  // The delegation rule: you can only hand out what you hold.
  const overreach = command.capabilities.filter(
    (capability) => !sender.capabilities.includes(capability),
  );
  if (overreach.length > 0) {
    return reject('cannot-grant-unheld', `${sender.peer} does not hold ${overreach.join(', ')}`);
  }
  if (command.capabilities.length === 0) return reject('invalid', 'no capabilities to grant');
  return {
    ok: true,
    events: [
      {
        type: 'capabilitiesGranted',
        peer: target.peer,
        capabilities: unique(command.capabilities),
      },
    ],
  };
}

export function revoke(
  state: SessionState,
  sender: SessionMember,
  command: Extract<Command, { type: 'revoke' }>,
): CommandResult {
  const target = memberOf(state, command.peer);
  if (!target) return reject('unknown-peer', `${command.peer} is not admitted`);
  if (target.peer === sender.peer)
    return reject('cannot-change-own-scope', 'revoke your own scope');
  if (sender.peer !== state.roomHost && isHost(target)) {
    return reject('cannot-target-host', "the host's scope cannot be revoked by a delegate");
  }
  const overreach = command.capabilities.filter(
    (capability) => !sender.capabilities.includes(capability),
  );
  if (overreach.length > 0) {
    return reject('cannot-grant-unheld', `${sender.peer} does not hold ${overreach.join(', ')}`);
  }
  if (command.capabilities.length === 0) return reject('invalid', 'no capabilities to revoke');
  return {
    ok: true,
    events: [
      {
        type: 'capabilitiesRevoked',
        peer: target.peer,
        capabilities: unique(command.capabilities),
      },
    ],
  };
}

export function kick(
  state: SessionState,
  sender: SessionMember,
  command: Extract<Command, { type: 'kick' }>,
  context: CommandContext,
): CommandResult {
  const target = memberOf(state, command.peer);
  if (!target) return reject('unknown-peer', `${command.peer} is not admitted`);
  // Acting against the host is out, even for somebody the host delegated to. The host
  // themself may hand over the room by leaving, but no delegate can remove them.
  if (target.peer === sender.peer) return reject('cannot-target-host', 'kick yourself');
  if (isHost(target)) return reject('cannot-target-host', 'the host cannot be kicked');
  // A kicked participant leaves the running rotation's seats like anyone departing.
  const rotation = extendedRotation(
    state.rotation,
    state.roster.filter((member) => member.peer !== target.peer),
    state.assembly,
  );
  const kicked: Event = { type: 'kicked', peer: target.peer, rotation, name: target.name };
  // Where the room removes by consent (ADR 0065 §3), a kick is a suspension while the group
  // decides: the seat is barred and a `remove-member` question opens with the kicker.
  if (!removesByConsent(state)) {
    return { ok: true, events: [kicked] };
  }
  return {
    ok: true,
    events: [kicked, ...kickSuspensionEvents(state, sender.peer, target, context)],
  };
}

export function settings(command: Extract<Command, { type: 'settings' }>): CommandResult {
  // The room kind is fixed at creation (ADR 0073 §1): no command changes it, and a settings
  // command that names it is refused.
  if ('assembly' in command.settings) {
    return reject('invalid', 'the room kind is fixed when the room is created');
  }
  // The room kind field was refused above; never carry it into the session settings.
  const { assembly: _assembly, ...settings } = command.settings;
  return {
    ok: true,
    events: [{ type: 'settingsChanged', settings: { ...settings } }],
  };
}
