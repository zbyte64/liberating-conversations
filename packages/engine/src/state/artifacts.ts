/**
 * Artifact and response reducers: posted cards, edits, notes, votes, commitments, seats, clusters, tags and releases.
 */
import { recorded, upsertArtifact } from './session.js';
import { type Draft, type EventReducers, unique } from './shared.js';
import { BOARD_STEP_ID, type Artifact, type Event } from '../model.js';

/** Reduce `artifactPosted`. */
function reduceArtifactPosted(
  next: Draft,
  event: Extract<Event, { readonly type: 'artifactPosted' }>,
  _at: number,
): void {
  next.artifacts = upsertArtifact(next.artifacts, event.artifact);
  next.outputs = upsertArtifact(next.outputs, recorded(event.artifact, next.stringIndex));
  // A visibility *decision* is the only source of the catalogue keypair (ADR 0072 §2): a
  // proposal card merely offers a field and changes nothing.
  const decision = event.artifact.decision !== undefined || event.artifact.stepId === BOARD_STEP_ID;
  if (decision && event.artifact.charter?.field === 'visibility') {
    if (event.artifact.charter.value === 'hidden') {
      delete next.catalogue;
    } else if (event.catalogueKey !== undefined) {
      next.catalogue = { ...event.catalogueKey };
    }
  } else if (event.catalogueKey !== undefined) {
    next.catalogue = { ...event.catalogueKey };
  }
  return;
}

/** Reduce `noteEdited` / `noteColored` / `noteMoved` / `noteReviewed` / `proposalConfirmed` / `topicUpdated`. */
function reduceNoteEdited(
  next: Draft,
  event: Extract<
    Event,
    {
      readonly type:
        | 'noteEdited'
        | 'noteColored'
        | 'noteMoved'
        | 'noteReviewed'
        | 'proposalConfirmed'
        | 'topicUpdated';
    }
  >,
  _at: number,
): void {
  // A card keeps its identity: replace it by (step, artifact, owner, noteId), never by
  // owner alone — one person's board holds many cards.
  next.artifacts = upsertArtifact(next.artifacts, event.artifact);
  next.outputs = upsertArtifact(next.outputs, recorded(event.artifact, next.stringIndex));
  // Flags were about the old words: the author's edit clears them (ADR 0064 §1–§2).
  if (
    event.type === 'noteEdited' &&
    event.artifact.noteId !== undefined &&
    next.flags !== undefined
  ) {
    const cleared = next.flags.filter(
      (flag) =>
        !(flag.artifactId === event.artifact.artifactId && flag.noteId === event.artifact.noteId),
    );
    if (cleared.length === 0) delete next.flags;
    else next.flags = cleared;
  }
  return;
}

/** Reduce `noteFlagged`: set, change or withdraw one person's need flag on one card (ADR 0064 §2). */
function reduceNoteFlagged(
  next: Draft,
  event: Extract<Event, { readonly type: 'noteFlagged' }>,
  _at: number,
): void {
  const existing = next.flags ?? [];
  const onCard = (flag: { artifactId: string; noteId: string }): boolean =>
    flag.artifactId === event.artifactId && flag.noteId === event.noteId;
  let remaining: typeof existing;
  if (event.peer !== '') {
    remaining = existing.filter((flag) => !(onCard(flag) && flag.peer === event.peer));
  } else {
    remaining = existing;
    if (event.previousNeed !== undefined) {
      const at = remaining.findIndex(
        (flag) => onCard(flag) && flag.need === event.previousNeed && flag.peer === '',
      );
      if (at >= 0) remaining = [...remaining.slice(0, at), ...remaining.slice(at + 1)];
    }
  }
  if (event.need !== null) {
    remaining = [
      ...remaining,
      {
        artifactId: event.artifactId,
        noteId: event.noteId,
        peer: event.peer,
        need: event.need,
        stepId: event.stepId,
        at: event.at,
        ...(event.relayedBy !== undefined ? { relayedBy: event.relayedBy } : {}),
      },
    ];
  }
  if (remaining.length === 0) delete next.flags;
  else next.flags = remaining;
  return;
}

/** Reduce `noteFlagsCleared`: clear every flag on one card (ADR 0064 §1–§2). */
function reduceNoteFlagsCleared(
  next: Draft,
  event: Extract<Event, { readonly type: 'noteFlagsCleared' }>,
  _at: number,
): void {
  if (next.flags === undefined) return;
  const remaining = next.flags.filter(
    (flag) => !(flag.artifactId === event.artifactId && flag.noteId === event.noteId),
  );
  if (remaining.length === 0) delete next.flags;
  else next.flags = remaining;
  return;
}

/** Reduce `reviewsDue`. */
function reduceReviewsDue(
  next: Draft,
  event: Extract<Event, { readonly type: 'reviewsDue' }>,
  _at: number,
): void {
  if (event.entries.length === 0) delete next.dueReviews;
  else next.dueReviews = event.entries.map((entry) => ({ ...entry }));
  return;
}

/** Reduce `lazyConsented`. */
function reduceLazyConsented(
  next: Draft,
  event: Extract<Event, { readonly type: 'lazyConsented' }>,
  _at: number,
): void {
  next.lazyConsents = [
    ...(next.lazyConsents ?? []),
    {
      ...event.record,
      peers: [...event.record.peers],
      versions: { ...event.record.versions },
    },
  ];
  return;
}

/** Reduce `noteWithheld`: set the withheld record on every live copy of one card (ADR 0064 §1). */
function reduceNoteWithheld(
  next: Draft,
  event: Extract<Event, { readonly type: 'noteWithheld' }>,
  _at: number,
): void {
  const matches = (artifact: Artifact): boolean =>
    artifact.artifactId === event.artifactId &&
    artifact.noteId === event.noteId &&
    artifact.deleted !== true;
  const withheld = { ...event.withheld };
  next.artifacts = next.artifacts.map((artifact) =>
    matches(artifact)
      ? { ...artifact, withheld, updatedAt: Math.max(artifact.updatedAt, event.withheld.at) }
      : artifact,
  );
  next.outputs = next.outputs.map((artifact) =>
    matches(artifact)
      ? { ...artifact, withheld, updatedAt: Math.max(artifact.updatedAt, event.withheld.at) }
      : artifact,
  );
  const history = (next.withheldHistory ?? []).filter(
    (entry) => entry.artifactId !== event.artifactId || entry.noteId !== event.noteId,
  );
  next.withheldHistory = [
    ...history,
    { artifactId: event.artifactId, noteId: event.noteId, at: event.withheld.at },
  ];
  return;
}

/** Reduce `noteReturned`: clear the withheld record on every copy of one card (ADR 0064 §1). */
function reduceNoteReturned(
  next: Draft,
  event: Extract<Event, { readonly type: 'noteReturned' }>,
  at: number,
): void {
  const matches = (artifact: Artifact): boolean =>
    artifact.artifactId === event.artifactId &&
    artifact.noteId === event.noteId &&
    artifact.withheld !== undefined;
  const cleared = (artifact: Artifact): Artifact => {
    if (!matches(artifact)) return artifact;
    const { withheld: _withheld, ...rest } = artifact;
    return { ...rest, updatedAt: Math.max(artifact.updatedAt, at) };
  };
  next.artifacts = next.artifacts.map(cleared);
  next.outputs = next.outputs.map(cleared);
  return;
}

/** Reduce `noteKept` / `commitmentMarked` / `noteMarked`. */
function reduceNoteKept(
  next: Draft,
  event: Extract<Event, { readonly type: 'noteKept' | 'commitmentMarked' | 'noteMarked' }>,
  _at: number,
): void {
  // A status (or keep mark) is a property of one card: the same upsert key as a move, so the
  // record and the board's live copy change together.
  next.artifacts = upsertArtifact(next.artifacts, event.artifact);
  next.outputs = upsertArtifact(next.outputs, recorded(event.artifact, next.stringIndex));
  return;
}

/** Reduce `noteDeleted`. */
function reduceNoteDeleted(
  next: Draft,
  event: Extract<Event, { readonly type: 'noteDeleted' }>,
  _at: number,
): void {
  const gone = (artifact: Artifact): boolean =>
    artifact.artifactId === event.artifact.artifactId &&
    artifact.owner === event.artifact.owner &&
    artifact.noteId === event.artifact.noteId;
  next.artifacts = next.artifacts.filter(
    (artifact) => !(gone(artifact) && artifact.stepId === event.artifact.stepId),
  );
  // The record marks every copy of the card torn: it keeps the text for the export, and
  // a later carry reads the mark so a deleted card never comes back at any rung.
  next.outputs = next.outputs.map((artifact) =>
    gone(artifact) ? { ...artifact, deleted: true } : artifact,
  );
  // Flags on the card go with it (ADR 0064 §2).
  if (next.flags !== undefined) {
    const remaining = next.flags.filter(
      (flag) =>
        !(flag.artifactId === event.artifact.artifactId && flag.noteId === event.artifact.noteId),
    );
    if (remaining.length === 0) delete next.flags;
    else next.flags = remaining;
  }
  // The card leaves the live board; the session record (`outputs`) keeps it, so the
  // export still names every note the room wrote and an undo can re-post the same card.
  return;
}

/** Reduce `noteFolded` (ADR 0080): the folded card leaves as if torn; the target now carries it. */
function reduceNoteFolded(
  next: Draft,
  event: Extract<Event, { readonly type: 'noteFolded' }>,
  at: number,
): void {
  reduceNoteDeleted(next, { type: 'noteDeleted', artifact: event.artifact }, at);
  next.artifacts = upsertArtifact(next.artifacts, event.into);
  next.outputs = upsertArtifact(next.outputs, recorded(event.into, next.stringIndex));
  // What others hung on the folded card (a question and its answers, a reaction) was said about
  // words that now sit on the target, so it moves there; left behind it would hang on nothing. A
  // board whose cards hang on each other keeps its own links: moving those could close a circle.
  const gone = event.artifact.noteId;
  const moved = (value: Artifact): Artifact =>
    gone !== undefined &&
    value.attachedTo === gone &&
    value.artifactId !== event.artifact.artifactId &&
    event.into.noteId !== undefined
      ? { ...value, attachedTo: event.into.noteId, attachedFrom: value.attachedFrom ?? gone }
      : value;
  next.artifacts = next.artifacts.map(moved);
  next.outputs = next.outputs.map(moved);
}

/** Reduce `voted` / `rated` / `chose` / `placed` / `cellSet` / `scored`. */
function reduceVoted(
  next: Draft,
  event: Extract<
    Event,
    { readonly type: 'voted' | 'rated' | 'chose' | 'placed' | 'cellSet' | 'scored' }
  >,
  _at: number,
): void {
  next.artifacts = upsertArtifact(next.artifacts, event.artifact);
  next.outputs = upsertArtifact(next.outputs, recorded(event.artifact, next.stringIndex));
  return;
}

/** Reduce `commitmentJoined`. */
function reduceCommitmentJoined(
  next: Draft,
  event: Extract<Event, { readonly type: 'commitmentJoined' }>,
  _at: number,
): void {
  // One record per (step, artifact, owner): helpers are a set, and an empty one disappears.
  const existing = next.joins.find(
    (entry) =>
      entry.stepId === event.stepId &&
      entry.artifactId === event.artifactId &&
      entry.owner === event.owner,
  );
  const helpers = existing?.helpers ?? [];
  const nextHelpers = event.joined
    ? unique([...helpers, event.helper])
    : helpers.filter((helper) => helper !== event.helper);
  // A join keeps the helper's earlier part unless it names a new one; leaving drops it.
  const { [event.helper]: _dropped, ...otherParts } = existing?.parts ?? {};
  const kept = event.joined ? (event.part ?? existing?.parts?.[event.helper]) : undefined;
  const parts = kept !== undefined ? { ...otherParts, [event.helper]: kept } : otherParts;
  // Steps carry a commitment's helpers forward as copies: when the last one leaves, the earlier
  // copies go too, or the record would still name somebody who left.
  const structureSteps = new Set(
    next.string.structures
      .find((structure) => structure.id === next.current?.structureId)
      ?.steps.map((step) => step.id),
  );
  const others = next.joins.filter(
    (entry) =>
      !(
        (entry.stepId === event.stepId ||
          (nextHelpers.length === 0 && structureSteps.has(entry.stepId))) &&
        entry.artifactId === event.artifactId &&
        entry.owner === event.owner
      ),
  );
  next.joins =
    nextHelpers.length === 0
      ? others
      : [
          ...others,
          {
            stepId: event.stepId,
            artifactId: event.artifactId,
            owner: event.owner,
            helpers: nextHelpers,
            ...(Object.keys(parts).length > 0 ? { parts } : {}),
          },
        ];
  return;
}

/** Reduce `seatTaken`. */
function reduceSeatTaken(
  next: Draft,
  event: Extract<Event, { readonly type: 'seatTaken' }>,
  _at: number,
): void {
  // Keyed by (string entry, step id): a repeat take is a no-op, a new take appends.
  const existing = next.openSeats.find(
    (entry) => entry.stringIndex === event.stringIndex && entry.stepId === event.stepId,
  );
  if (existing) {
    if (!existing.seated.includes(event.peer)) {
      next.openSeats = next.openSeats.map((entry) =>
        entry.stringIndex === event.stringIndex && entry.stepId === event.stepId
          ? { ...entry, seated: [...entry.seated, event.peer] }
          : entry,
      );
    }
  } else {
    next.openSeats = [
      ...next.openSeats,
      { stringIndex: event.stringIndex, stepId: event.stepId, seated: [event.peer] },
    ];
  }
  return;
}

/** Reduce `seatLeft`. */
function reduceSeatLeft(
  next: Draft,
  event: Extract<Event, { readonly type: 'seatLeft' }>,
  _at: number,
): void {
  next.openSeats = next.openSeats.map((entry) =>
    entry.stringIndex === event.stringIndex &&
    entry.stepId === event.stepId &&
    entry.seated.includes(event.peer)
      ? { ...entry, seated: entry.seated.filter((peer) => peer !== event.peer) }
      : entry,
  );
  return;
}

/** Reduce `seatsClosed`. */
function reduceSeatsClosed(
  next: Draft,
  event: Extract<Event, { readonly type: 'seatsClosed' }>,
  _at: number,
): void {
  // The step ended with these holders (ADR 0055): keep them beside the live seats so a
  // later sameAs step reads the record even after a departure frees the live seat.
  const existing = next.openSeats.find(
    (entry) => entry.stringIndex === event.stringIndex && entry.stepId === event.stepId,
  );
  next.openSeats = existing
    ? next.openSeats.map((entry) =>
        entry.stringIndex === event.stringIndex && entry.stepId === event.stepId
          ? { ...entry, closed: [...event.seated] }
          : entry,
      )
    : [
        ...next.openSeats,
        {
          stringIndex: event.stringIndex,
          stepId: event.stepId,
          seated: [...event.seated],
          closed: [...event.seated],
        },
      ];
  return;
}

/** Reduce `artifactsClustered`. */
function reduceArtifactsClustered(
  next: Draft,
  event: Extract<Event, { readonly type: 'artifactsClustered' }>,
  _at: number,
): void {
  // One clustering per (step, artifact): a later command replaces the earlier answer
  // rather than stacking two readings of the same harvest.
  const others = next.clusters.filter(
    (entry) => !(entry.stepId === event.stepId && entry.artifactId === event.artifactId),
  );
  next.clusters = [
    ...others,
    {
      stepId: event.stepId,
      artifactId: event.artifactId,
      clusters: event.clusters.map((cluster) => ({
        label: cluster.label,
        members: cluster.members.map((member) => ({ ...member })),
      })),
    },
  ];
  return;
}

/** Reduce `artifactTagged`. */
function reduceArtifactTagged(
  next: Draft,
  event: Extract<Event, { readonly type: 'artifactTagged' }>,
  _at: number,
): void {
  const others = next.tags.filter(
    (entry) =>
      !(
        entry.stepId === event.stepId &&
        entry.artifactId === event.artifactId &&
        entry.owner === event.owner
      ),
  );
  // An empty list clears the value's tags instead of storing an empty entry.
  next.tags =
    event.tags.length === 0
      ? others
      : [
          ...others,
          {
            stepId: event.stepId,
            artifactId: event.artifactId,
            owner: event.owner,
            tags: [...event.tags],
          },
        ];
  return;
}

/** Reduce `released`. */
function reduceReleased(
  next: Draft,
  event: Extract<Event, { readonly type: 'released' }>,
  _at: number,
): void {
  // One event per (step, artifact) or per node owner set. Already-visible values are left
  // alone: a second release is a no-op, not a move.
  const owners = event.owners === undefined ? null : new Set(event.owners);
  const matches = (artifact: Artifact): boolean =>
    artifact.stepId === event.stepId &&
    artifact.artifactId === event.artifactId &&
    artifact.held === true &&
    (owners === null || owners.has(artifact.owner));
  const revealed = (artifact: Artifact): Artifact =>
    matches(artifact) ? { ...artifact, held: false } : artifact;
  const revealedAny = [...next.artifacts, ...next.outputs].some(matches);
  next.artifacts = next.artifacts.map(revealed);
  next.outputs = next.outputs.map(revealed);
  // A release that revealed a value records the artifact as open for the rest of the step
  // (or for the owners named): later writes post unheld instead of silently re-sealing it.
  if (revealedAny) {
    const existing = next.releases.find(
      (entry) => entry.stepId === event.stepId && entry.artifactId === event.artifactId,
    );
    if (existing === undefined) {
      next.releases = [
        ...next.releases,
        {
          stepId: event.stepId,
          artifactId: event.artifactId,
          ...(event.owners !== undefined ? { owners: [...event.owners] } : {}),
        },
      ];
    } else if (event.owners === undefined) {
      next.releases = next.releases.map((entry) =>
        entry.stepId === event.stepId && entry.artifactId === event.artifactId
          ? { stepId: entry.stepId, artifactId: entry.artifactId }
          : entry,
      );
    } else if (existing.owners !== undefined && event.owners !== undefined) {
      const incoming = event.owners;
      next.releases = next.releases.map((entry) =>
        entry.stepId === event.stepId && entry.artifactId === event.artifactId
          ? { ...entry, owners: unique([...(entry.owners ?? []), ...incoming]) }
          : entry,
      );
    }
  }
  return;
}

/** Reduce `spotlightSet`. */
function reduceSpotlightSet(
  next: Draft,
  event: Extract<Event, { readonly type: 'spotlightSet' }>,
  _at: number,
): void {
  // One record per (string entry, round): a later choice replaces the earlier one.
  const { stringIndex, round } = event.spotlight;
  next.spotlights = [
    ...next.spotlights.filter(
      (spotlight) => spotlight.stringIndex !== stringIndex || spotlight.round !== round,
    ),
    { ...event.spotlight, consultants: [...event.spotlight.consultants] },
  ];
  return;
}

/** Reduce `entryTagged`. */
function reduceEntryTagged(
  next: Draft,
  event: Extract<Event, { readonly type: 'entryTagged' }>,
  _at: number,
): void {
  // One flag set per (step, artifact, owner, entry): a later command replaces the earlier
  // answer instead of stacking two readings of the same line.
  const others = next.entryTags.filter(
    (entry) =>
      !(
        entry.stepId === event.stepId &&
        entry.artifactId === event.artifactId &&
        entry.owner === event.owner &&
        entry.entry === event.entry
      ),
  );
  // An empty list clears the entry's flags instead of storing an empty entry.
  next.entryTags =
    event.tags.length === 0
      ? others
      : [
          ...others,
          {
            stepId: event.stepId,
            artifactId: event.artifactId,
            owner: event.owner,
            entry: event.entry,
            tags: [...event.tags],
          },
        ];
  return;
}

export const artifactReducers = {
  artifactPosted: reduceArtifactPosted,
  noteEdited: reduceNoteEdited,
  noteColored: reduceNoteEdited,
  noteMoved: reduceNoteEdited,
  noteReviewed: reduceNoteEdited,
  proposalConfirmed: reduceNoteEdited,
  topicUpdated: reduceNoteEdited,
  reviewsDue: reduceReviewsDue,
  lazyConsented: reduceLazyConsented,
  noteKept: reduceNoteKept,
  commitmentMarked: reduceNoteKept,
  noteMarked: reduceNoteKept,
  noteWithheld: reduceNoteWithheld,
  noteReturned: reduceNoteReturned,
  noteFlagged: reduceNoteFlagged,
  noteFlagsCleared: reduceNoteFlagsCleared,
  noteDeleted: reduceNoteDeleted,
  noteFolded: reduceNoteFolded,
  voted: reduceVoted,
  rated: reduceVoted,
  chose: reduceVoted,
  placed: reduceVoted,
  cellSet: reduceVoted,
  scored: reduceVoted,
  commitmentJoined: reduceCommitmentJoined,
  seatTaken: reduceSeatTaken,
  seatLeft: reduceSeatLeft,
  seatsClosed: reduceSeatsClosed,
  artifactsClustered: reduceArtifactsClustered,
  artifactTagged: reduceArtifactTagged,
  released: reduceReleased,
  spotlightSet: reduceSpotlightSet,
  entryTagged: reduceEntryTagged,
} satisfies Pick<
  EventReducers,
  | 'artifactPosted'
  | 'noteEdited'
  | 'noteColored'
  | 'noteMoved'
  | 'noteReviewed'
  | 'proposalConfirmed'
  | 'topicUpdated'
  | 'reviewsDue'
  | 'lazyConsented'
  | 'noteKept'
  | 'commitmentMarked'
  | 'noteMarked'
  | 'noteWithheld'
  | 'noteReturned'
  | 'noteFlagged'
  | 'noteFlagsCleared'
  | 'noteDeleted'
  | 'noteFolded'
  | 'voted'
  | 'rated'
  | 'chose'
  | 'placed'
  | 'cellSet'
  | 'scored'
  | 'commitmentJoined'
  | 'seatTaken'
  | 'seatLeft'
  | 'seatsClosed'
  | 'artifactsClustered'
  | 'artifactTagged'
  | 'released'
  | 'spotlightSet'
  | 'entryTagged'
>;
