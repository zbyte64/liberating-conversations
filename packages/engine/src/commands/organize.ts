/**
 * Organizing and flagging: clustering, tagging, releasing, spotlights and entry flags.
 */
import { listOf, ownerOf, writeStep } from './artifacts.js';
import { groupsForStep } from './groups.js';
import { currentStep, currentStructure, reject } from './shared.js';
import { artifactHeldIn, artifactRevealIn, isAssemblyMember, isWatcher } from '../assembly.js';
import { holds } from '../capabilities.js';
import type {
  ArtifactPlan,
  Cluster,
  Command,
  CommandResult,
  Event,
  SessionMember,
  SessionState,
  Spotlight,
  StepPlan,
  StructurePlan,
} from '../model.js';
import { isGuestMember, memberOf, releasedAt } from '../state/index.js';

// ------------------------------------------------------------------ organize / design

/** The step a cluster/tag targets: the current one, or the one a command names. */
export function targetedStep(
  state: SessionState,
  stepId: string | undefined,
): StepPlan | undefined {
  if (stepId === undefined) return currentStep(state);
  for (const structure of state.string.structures) {
    const found = structure.steps.find((step) => step.id === stepId);
    if (found) return found;
  }
  return undefined;
}

/** True when this step declares the artifact id and holds a value for `owner`. */
function hasValue(state: SessionState, stepId: string, artifactId: string, owner: string): boolean {
  return state.outputs.some(
    (artifact) =>
      artifact.stepId === stepId && artifact.artifactId === artifactId && artifact.owner === owner,
  );
}

/**
 * Gather a step's values into labelled clusters. `organize` is a reading of what people wrote,
 * not a rewrite of it: the clusters live beside the values in `state.clusters`, and the text
 * of every artifact stays exactly as its writer left it.
 */
export function cluster(
  state: SessionState,
  command: Extract<Command, { type: 'cluster' }>,
): CommandResult {
  if (command.stepId === undefined && !state.current) {
    return reject('no-session', 'the session has not started');
  }
  const step = targetedStep(state, command.stepId);
  if (!step) return reject('unknown-artifact', `no step ${command.stepId ?? ''} to organize`);
  if (!step.artifacts.some((artifact) => artifact.id === command.artifactId)) {
    return reject('unknown-artifact', `this step collects no artifact ${command.artifactId}`);
  }
  if (command.clusters.length === 0 || command.clusters.length > 12) {
    return reject('invalid', 'a clustering holds between 1 and 12 clusters');
  }
  const used = new Set<string>();
  const clusters: Cluster[] = [];
  for (const entry of command.clusters) {
    const label = entry.label.trim();
    if (label.length === 0 || label.length > 80) {
      return reject('invalid', 'a cluster label is 1 to 80 characters');
    }
    if (entry.members.length === 0 || entry.members.length > 64) {
      return reject('invalid', 'a cluster holds between 1 and 64 values');
    }
    const members: { owner: string; artifactId: string }[] = [];
    for (const member of entry.members) {
      const key = `${member.owner}\u0000${member.artifactId}`;
      if (!hasValue(state, step.id, member.artifactId, member.owner)) {
        return reject('unknown-artifact', `${member.artifactId} is not written by ${member.owner}`);
      }
      if (used.has(key)) return reject('invalid', 'a value appears in at most one cluster');
      used.add(key);
      members.push({ owner: member.owner, artifactId: member.artifactId });
    }
    clusters.push({ label, members });
  }
  return {
    ok: true,
    events: [
      { type: 'artifactsClustered', stepId: step.id, artifactId: command.artifactId, clusters },
    ],
  };
}

/** Tag one value (`organize`); an empty list clears its tags. */
export function tag(
  state: SessionState,
  command: Extract<Command, { type: 'tag' }>,
): CommandResult {
  if (command.stepId === undefined && !state.current) {
    return reject('no-session', 'the session has not started');
  }
  const step = targetedStep(state, command.stepId);
  if (!step) return reject('unknown-artifact', `no step ${command.stepId ?? ''} to tag`);
  if (!step.artifacts.some((artifact) => artifact.id === command.artifactId)) {
    return reject('unknown-artifact', `this step collects no artifact ${command.artifactId}`);
  }
  if (!hasValue(state, step.id, command.artifactId, command.owner)) {
    return reject('unknown-artifact', `${command.artifactId} is not written by ${command.owner}`);
  }
  if (command.tags.length > 8) return reject('invalid', 'a value takes at most 8 tags');
  const tags: string[] = [];
  for (const raw of command.tags) {
    const value = raw.trim();
    if (value.length === 0 || value.length > 40) {
      return reject('invalid', 'a tag is 1 to 40 characters');
    }
    if (!tags.includes(value)) tags.push(value);
  }
  return {
    ok: true,
    events: [
      {
        type: 'artifactTagged',
        stepId: step.id,
        artifactId: command.artifactId,
        owner: command.owner,
        tags,
      },
    ],
  };
}

/**
 * Reveal a held artifact's values (Phase 7). The command names a step's artifact, not a value:
 * a wall fills in one apply, which is what makes the release a moment rather than a trickle.
 *
 * Releasing twice is not an error. A facilitator double-clicking a button, or two facilitators
 * clicking at once, must not produce a refusal a participant can see; the reducer is a no-op
 * on values that are already visible, so the second event costs one no-op apply.
 */
export function release(
  state: SessionState,
  command: Extract<Command, { type: 'release' }>,
): CommandResult {
  if (command.stepId === undefined && !state.current) {
    return reject('no-session', 'the session has not started');
  }
  const step = targetedStep(state, command.stepId);
  if (!step) return reject('unknown-artifact', `no step ${command.stepId ?? ''} to release`);
  const declared = step.artifacts.find((artifact) => artifact.id === command.artifactId);
  // ADR 0073 §5: an assembly's choice steps default to held answers revealed at the gate.
  if (!declared || !artifactHeldIn(state, declared)) {
    return reject('unknown-artifact', `${step.id} holds no artifact ${command.artifactId}`);
  }
  const reveal = artifactRevealIn(state, declared);
  if (reveal === 'never') {
    return reject('invalid', `${declared.id} is private to its author and cannot be released`);
  }
  if (step === currentStep(state)) {
    if (reveal === 'step-end') {
      return reject('invalid', `${declared.id} opens when its step ends, not mid-step`);
    }
    if (reveal === 'gate') {
      const gate = state.gate;
      if (gate === null || gate.closed === null) {
        return reject('invalid', `${declared.id} opens when its gate closes, not mid-step`);
      }
    }
  }
  return {
    ok: true,
    events: [{ type: 'released', stepId: step.id, artifactId: command.artifactId }],
  };
}

/** Mark a watcher's note in an assembly (ADR 0073 §3), whatever route wrote it. */
export function watcherFlag(
  state: SessionState,
  owner: string,
): { readonly watcher: true } | Record<string, never> {
  const member = memberOf(state, owner);
  return member !== undefined && isWatcher(state, member) ? { watcher: true } : {};
}

/** Mark a guest respondent's value as external (ADR 0047), whatever route wrote it. */
export function externalFlag(
  state: SessionState,
  owner: string,
): { readonly external: true } | Record<string, never> {
  const member = memberOf(state, owner);
  return member !== undefined && isGuestMember(member) ? { external: true } : {};
}

/**
 * Whether a write to `declared` in `stepId` is stamped held (ADR 0035 §3): a held artifact
 * holds new values until its release; once a release has revealed values of that artifact in
 * the step, later writes post unheld so the public tallies cannot silently change shape.
 */
export function heldFlag(
  state: SessionState,
  stepId: string,
  declared: ArtifactPlan,
  owner: string,
): { readonly held: true } | Record<string, never> {
  if (!artifactHeldIn(state, declared)) return {};
  if (artifactRevealIn(state, declared) === 'never') return { held: true };
  return releasedAt(state, stepId, declared.id, owner) ? {} : { held: true };
}

/** The rounds the running structure's chosen steps run: the highest `roles.round` among them. */
function spotlightRounds(structure: StructurePlan | undefined): number {
  let rounds = 0;
  for (const step of structure?.steps ?? []) {
    if (step.roles?.pick === 'chosen') rounds = Math.max(rounds, step.roles.round);
  }
  return rounds;
}

/**
 * Choose a round's spotlight (catalog §1, the spotlight structures): the client, and the consultants of that
 * client. Only a step that declares `roles` with `pick: 'chosen'` takes one, and only for the
 * round it runs (`roles.round` 0 is the step that chooses every round's client).
 *
 * The client needs `facilitate`. Changing the client to someone else clears that round's
 * consultants; `client: null` clears the client and the consultants. The consultants may be set
 * by the round's client or by a facilitator: 1–3 distinct people, none of them the client.
 * A `without: 'spotlight'` grouping regroups in the same command, so the event list carries the
 * new groups.
 */
export function spotlight(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'spotlight' }>,
): CommandResult {
  const step = currentStep(state);
  if (!step) return reject('no-session', 'the session has not started');
  if (step.roles?.pick !== 'chosen') return reject('invalid', 'this step chooses no spotlight');
  const rounds = spotlightRounds(currentStructure(state));
  if (!Number.isInteger(command.round) || command.round < 1 || command.round > rounds) {
    return reject('invalid', `this structure has no round ${command.round}`);
  }
  if (step.roles.round !== 0 && step.roles.round !== command.round) {
    return reject(
      'invalid',
      `this step runs round ${step.roles.round}, not round ${command.round}`,
    );
  }
  if (command.client === undefined && command.consultants === undefined) {
    return reject('invalid', 'a spotlight names a client, consultants, or both');
  }
  const sender = memberOf(state, from) as SessionMember;
  // Safety boundary (ADR 0073 §2): agents-excluded stays keyed on the agent flag.
  if (sender.agent && step.visibility === 'agents-excluded') {
    return reject('agents-excluded', 'this step keeps its content away from agents');
  }
  const stringIndex = state.stringIndex ?? 0;
  const current = state.spotlights.find(
    (entry) => entry.stringIndex === stringIndex && entry.round === command.round,
  );
  let client = current?.client;
  let consultants = current?.consultants ?? [];
  if (command.client !== undefined) {
    if (!holds(sender, 'facilitate')) {
      return reject('missing-capability', 'only a facilitator may choose the client');
    }
    if (command.client === null) {
      client = undefined;
      consultants = [];
    } else {
      const chosen = memberOf(state, command.client);
      if (!chosen) return reject('unknown-peer', `${command.client} is not in the room`);
      // Participation (ADR 0073 §2): a spotlight client is a deciding member (agent in an
      // assembly, person otherwise), not a watcher or an agent in a people room.
      if (!isAssemblyMember(state, chosen)) {
        return reject('invalid', 'a client is a deciding member, not a watcher');
      }
      if (isGuestMember(chosen)) return reject('invalid', 'a guest cannot be the client');
      if (command.client !== client) consultants = [];
      client = command.client;
    }
  }
  if (command.consultants !== undefined) {
    if (client === undefined) {
      return reject('invalid', `round ${command.round} has no client to consult`);
    }
    if (from !== client && !holds(sender, 'facilitate')) {
      return reject(
        'missing-capability',
        'only the client or a facilitator may choose consultants',
      );
    }
    const picked = command.consultants;
    if (picked.length < 1 || picked.length > 3) {
      return reject('invalid', 'a round has 1 to 3 consultants');
    }
    if (new Set(picked).size !== picked.length) {
      return reject('invalid', 'the consultants are distinct people');
    }
    if (picked.includes(client)) return reject('invalid', 'the client does not consult');
    for (const peer of picked) {
      const member = memberOf(state, peer);
      if (!member) return reject('unknown-peer', `${peer} is not in the room`);
      // Participation (ADR 0073 §2): a consultant is a deciding member.
      if (!isAssemblyMember(state, member)) {
        return reject('invalid', 'a consultant is a deciding member, not a watcher');
      }
      if (isGuestMember(member)) return reject('invalid', 'a guest cannot be a consultant');
    }
    consultants = [...picked];
  }
  const record: Spotlight = {
    stringIndex,
    round: command.round,
    ...(client !== undefined ? { client } : {}),
    consultants,
  };
  const events: Event[] = [{ type: 'spotlightSet', spotlight: record }];
  if (step.grouping.kind === 'groupsOf' && step.grouping.without === 'spotlight') {
    const stepIndex = state.current?.stepIndex ?? 0;
    events.push({
      type: 'groupingChanged',
      groups: groupsForStep(
        step,
        state.roster,
        state.groups,
        stepIndex,
        null,
        undefined,
        record,
        undefined,
        undefined,
        undefined,
        state.assembly,
      ),
    });
  }
  return { ok: true, events };
}

/**
 * Flag one entry of the sender's own list, or one of the sender's own note cards (Phase 7). The
 * tag strings are a convention between the surface and the definition ("control", "share"); the
 * engine only stores them. A list entry is named by its text; a note card by its `noteId`, which
 * survives edits and carry-over, so a flag stays on the card it was put on.
 *
 * The owner is always the sender: there is no `forOwner`, so no peer can put a flag on somebody
 * else's line. Naming an entry that the sender's value does not hold is refused, which is what
 * keeps a stale client from flagging a line that was since rewritten.
 */
export function flagEntry(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'flagEntry' }>,
): CommandResult {
  const step = writeStep(state, from, command.artifactId);
  if (!step) return reject('no-session', 'the session has not started');
  const declared = step.artifacts.find((artifact) => artifact.id === command.artifactId);
  if (!declared) {
    return reject('unknown-artifact', `this step collects no artifact ${command.artifactId}`);
  }
  if (declared.kind !== 'list' && declared.kind !== 'notes') {
    return reject('invalid', `the artifact ${declared.id} is not a list or a notes board`);
  }
  const sender = memberOf(state, from) as SessionMember;
  // Safety boundary (ADR 0073 §2): agents-excluded stays keyed on the agent flag.
  if (sender.agent && step.visibility === 'agents-excluded') {
    return reject('agents-excluded', 'this step keeps its content away from agents');
  }
  const entry = command.entry.trim();
  let owner: string | undefined;
  if (declared.kind === 'notes') {
    // A card is its author's, whatever the scope: only the author flags it.
    owner = from;
    const card = state.artifacts.some(
      (value) =>
        value.stepId === step.id &&
        value.artifactId === declared.id &&
        value.owner === from &&
        value.noteId === entry &&
        value.deleted !== true,
    );
    if (entry === '' || !card) {
      return reject('unknown-note', `${command.entry} is not your card on ${declared.id}`);
    }
  } else {
    owner = ownerOf(state, from, declared.scope === 'group');
    if (owner === undefined) {
      return reject('no-core-group', `${from} is not in a group this step writes to`);
    }
    const value = state.artifacts.find(
      (artifact) => artifact.artifactId === declared.id && artifact.owner === owner,
    );
    if (entry === '' || !value || !listOf(value).includes(entry)) {
      return reject('unknown-artifact', `${command.entry} is not an entry of ${declared.id}`);
    }
  }
  if (command.tags.length > 8) return reject('invalid', 'an entry takes at most 8 flags');
  const tags: string[] = [];
  for (const raw of command.tags) {
    const flag = raw.trim();
    if (flag.length === 0 || flag.length > 40) {
      return reject('invalid', 'a flag is 1 to 40 characters');
    }
    if (!tags.includes(flag)) tags.push(flag);
  }
  return {
    ok: true,
    events: [
      {
        type: 'entryTagged',
        stepId: step.id,
        artifactId: declared.id,
        owner,
        entry,
        tags,
      },
    ],
  };
}
