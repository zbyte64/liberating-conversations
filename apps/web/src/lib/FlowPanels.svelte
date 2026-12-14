<script lang="ts">
  import type { FlowView } from '@libcon/agent-peer';
  import { CAPABILITIES } from '@libcon/engine';
  import ArtifactPanels from '#lib/ArtifactPanels.svelte';
  import SummaryScreen from '#lib/SummaryScreen.svelte';
  import { surfaceFor } from '#lib/surfaces/index';

  // The room's facilitator console, participant view and shared All view (Phase 2 UI), plus
  // the Phase 3 pieces: the summary screen between structures and what the step collects.
  //
  // All of it renders from one `FlowView` (`lib/flow-session.ts`), so this component only
  // sorts the same state into panels. Which panels a person gets depends on their
  // capabilities, not on a separate role switch: the facilitator console appears for anyone
  // holding `facilitate`, and every participant always has "my group, prompt, my notes, time
  // left".
  //
  // Phase 7: a step that declares a `surface` renders the component it names (`surfaces/`) in
  // place of the generic artifact cards and note composer; a step that declares none — every
  // structure before this phase, and any definition-only structure — renders exactly what it
  // always did. The facilitator console, roster, groups and timer stay outside the surface:
  // running the room and reading one step are different jobs.

  interface Props {
    readonly view: FlowView;
    /** The countdown to render now, measured by the page between flow events. */
    readonly timeLeft: string;
    readonly onStart: () => void;
    readonly onAdvance: () => void;
    readonly onFinishStructure: () => void;
    readonly onNextStructure: () => void;
    readonly onStartTimer: () => void;
    readonly onPauseTimer: () => void;
    readonly onResumeTimer: () => void;
    readonly onExtendTimer: () => void;
    readonly onSkipTimer: () => void;
    readonly onSaveNote: (artifact: string, text: string, attachedTo?: string) => void;
    readonly onVote: (options: {
      artifactId: string;
      forOwner: string;
      forId: string;
      noteFor?: string;
    }) => void;
    /** Reveal a held artifact's values to the room (a facilitator's action). */
    readonly onRelease: (artifactId: string, stepId?: string) => void;
    /** Score one routed card in a rating round (`rate`). */
    readonly onRate: (artifactId: string, noteId: string, score: number) => void;
    /** Flag one entry of this person's own list. */
    readonly onFlagEntry: (artifactId: string, entry: string, tags: readonly string[]) => void;
    /** Edit one of this person's own note cards in place. */
    readonly onEditNote: (
      artifactId: string,
      noteId: string,
      text: string,
      attachedTo?: string,
    ) => void;
    /** Move one of this person's own note cards on its board. */
    readonly onMoveNote: (artifactId: string, noteId: string, x: number, y: number) => void;
    /** Set or clear the status of one of this person's own cards (a step's declared statuses). */
    readonly onMarkNote: (
      artifactId: string,
      noteId: string,
      status: string | null,
      reason?: string,
    ) => void;
    /** Choose a round's spotlight: its client (`null` clears it) and up to three consultants. */
    readonly onSpotlight: (
      round: number,
      change: { readonly client?: string | null; readonly consultants?: readonly string[] },
    ) => void;
    /** Tear one of this person's own note cards off the board. */
    readonly onDeleteNote: (artifactId: string, noteId: string) => void;
    readonly onSetPosition: (artifactId: string, axis: string, value: number) => void;
    readonly onLink: (artifactId: string, from: string, to: string, relation: string) => void;
    readonly onDraw: (artifactId: string, mark: string) => void;
    readonly onUndoMark: (artifactId: string) => void;
    /** This browser's own peer id, so the host controls skip its own entry. */
    readonly ownPeerId: string;
    readonly onGrant: (peer: string, capabilities: readonly string[]) => void;
    readonly onRevoke: (peer: string, capabilities: readonly string[]) => void;
    readonly onKick: (peer: string) => void;
  }

  let {
    view,
    timeLeft,
    onStart,
    onAdvance,
    onFinishStructure,
    onNextStructure,
    onStartTimer,
    onPauseTimer,
    onResumeTimer,
    onExtendTimer,
    onSkipTimer,
    onSaveNote,
    onVote,
    onRelease,
    onRate,
    onFlagEntry,
    onEditNote,
    onMoveNote,
    onMarkNote,
    onSpotlight,
    onDeleteNote,
    onSetPosition,
    onLink,
    onDraw,
    onUndoMark,
    ownPeerId,
    onGrant,
    onRevoke,
    onKick,
  }: Props = $props();

  let draft = $state('');

  /** Save the textarea into this step's own notes. */
  function save(event: SubmitEvent): void {
    event.preventDefault();
    const text = draft.trim();
    if (text === '') return;
    onSaveNote('notes', text);
    draft = '';
  }

  /** The purpose-built surface this step declares, when this build can draw it. */
  const surface = $derived(surfaceFor(view.surface?.component));
  /**
   * The console drawer is open on a generic step and collapsed on a surface step (the
   * clutter budget), but it is a drawer the facilitator controls: an explicit state, reset
   * only when the surface/no-surface situation changes — a view update never re-closes it
   * under the facilitator's hand.
   */
  let consoleOpen = $state(surface === null);
  let lastSurface = surface !== null;
  $effect(() => {
    const hasSurface = surface !== null;
    if (hasSurface === lastSurface) return;
    lastSurface = hasSurface;
    consoleOpen = !hasSurface;
  });
  /** The people this person is with, themselves excluded (the "with" strip). */
  const withNames = $derived(
    view.myGroup
      ? view.myGroup.names.filter((_, index) => view.myGroup?.members[index] !== ownPeerId)
      : [],
  );
  /** The label to offer a release under, from the plan the step carries. */
  function labelOf(artifactId: string): string {
    return (
      view.artifacts.find((artifact) => artifact.artifactId === artifactId)?.label ?? artifactId
    );
  }
</script>

{#if view.summary}
  <SummaryScreen
    summary={view.summary}
    canFacilitate={view.canFacilitate}
    onNext={onNextStructure}
  />
{/if}

{#if view.stopped && !view.summary}
  <section class="card" data-testid="string-over">
    <h2>The string is over</h2>
    <p class="muted">Every structure has run. The room can still read what it produced.</p>
  </section>
{/if}

<section class="card flow" aria-labelledby="flow-heading" data-testid="flow">
  <h2 id="flow-heading">The session</h2>

  <!-- The roster is a host's before the session starts too: scopes are granted, revoked and
       people removed while everyone is still joining. -->
  {#if view.canFacilitate && (!view.started || !surface)}
    <section aria-labelledby="roster-heading">
      <h3 id="roster-heading">Everyone here</h3>
      <ul data-testid="flow-roster">
        {#each view.roster as member (member.peer)}
          <li data-testid="flow-roster-entry">
            <span data-testid="flow-roster-name">{member.name}</span>
            {#if member.agent}
              <span class="badge" data-testid="agent-badge">agent</span>
            {/if}
            <span class="muted">({member.roles.join(', ')})</span>
            <span class="muted" data-testid="member-capabilities">
              {member.capabilities.join(', ')}
            </span>
            {#if view.canHost && member.peer !== ownPeerId}
              <details data-testid="member-controls">
                <summary>Scopes</summary>
                {#each CAPABILITIES as capability (capability)}
                  <label>
                    <input
                      type="checkbox"
                      data-testid="cap-toggle"
                      data-cap={capability}
                      checked={member.capabilities.includes(capability)}
                      onchange={(event) =>
                        event.currentTarget.checked
                          ? onGrant(member.peer, [capability])
                          : onRevoke(member.peer, [capability])}
                    />
                    {capability}
                  </label>
                {/each}
                <button
                  type="button"
                  data-testid="revoke-all"
                  onclick={() => onRevoke(member.peer, member.capabilities)}
                >
                  Revoke all
                </button>
                <button type="button" data-testid="kick-member" onclick={() => onKick(member.peer)}>
                  Remove
                </button>
              </details>
            {/if}
          </li>
        {/each}
      </ul>
    </section>
  {/if}

  {#if !view.started}
    <p class="muted" data-testid="flow-not-started">The session has not started yet.</p>
    {#if view.canFacilitate}
      <button type="button" data-testid="start-session" onclick={onStart}>Start 1-2-4-All</button>
    {/if}
  {:else}
    {#if surface}
      <!-- A surface step keeps the screen to the clutter budget (catalog §1.4): one prompt
           card, the board, one timer, who I'm with. The step counter lives in the console. -->
      <p class="prompt-card" data-testid="step-prompt">{view.prompt}</p>
      <p class="muted surface-meta">
        <strong data-testid="step-title">{view.stepTitle}</strong>
        {#if view.rounds > 1}
          <span data-testid="round">round {view.round} of {view.rounds}</span>
        {/if}
      </p>
      <p class="muted surface-meta">
        <span data-testid="my-time-left">{timeLeft}</span>
        {#if withNames.length > 0}
          · with <span data-testid="my-group">{withNames.join(', ')}</span>
        {/if}
      </p>
    {:else}
      <p class="muted" data-testid="flow-step">
        <span data-testid="flow-structure">{view.structureTitle}</span>
        (<span data-testid="structure-index">{view.structureIndex + 1}</span> of
        <span data-testid="structure-count">{view.structureCount}</span> in this string) — step
        <span data-testid="step-index">{view.stepIndex + 1}</span> of
        <span data-testid="step-count">{view.stepCount}</span>:
        <strong data-testid="step-title">{view.stepTitle}</strong>
        {#if view.rounds > 1}
          <span class="muted" data-testid="round">round {view.round} of {view.rounds}</span>
        {/if}
      </p>
      <p data-testid="step-prompt">{view.prompt}</p>
    {/if}

    {#if surface}
      {@const Surface = surface}
      <Surface
        {view}
        {timeLeft}
        {ownPeerId}
        {onSaveNote}
        {onEditNote}
        {onMoveNote}
        {onMarkNote}
        {onSpotlight}
        {onDeleteNote}
        {onSetPosition}
        {onLink}
        {onDraw}
        {onUndoMark}
        {onVote}
        {onFlagEntry}
        {onRate}
        {onRelease}
      />
    {:else}
      <ArtifactPanels
        artifacts={view.artifacts}
        dots={view.dots}
        clusters={view.clusters}
        {onSaveNote}
        {onVote}
      />
    {/if}

    {#if view.canFacilitate}
      <details class="facilitator" data-testid="facilitator-console" bind:open={consoleOpen}>
        <summary>
          Facilitator — <strong data-testid="time-left">{timeLeft}</strong>
          {#if view.timerPaused}<span class="muted" data-testid="timer-paused">(paused)</span>{/if}
          {#if surface}
            <span class="muted" data-testid="flow-step">
              <span data-testid="flow-structure">{view.structureTitle}</span> — step
              <span data-testid="step-index">{view.stepIndex + 1}</span> of
              <span data-testid="step-count">{view.stepCount}</span>:
              <strong>{view.stepTitle}</strong>
              {#if view.rounds > 1}
                <span>round {view.round} of {view.rounds}</span>
              {/if}
            </span>
          {/if}
        </summary>
        <div class="choices">
          {#if view.timerRunning}
            {#if view.timerPolicy.pausable}
              <button type="button" data-testid="pause-timer" onclick={onPauseTimer}>Pause</button>
            {/if}
          {:else if view.timerPaused}
            <button type="button" data-testid="resume-timer" onclick={onResumeTimer}>Resume</button>
          {:else}
            <button type="button" data-testid="start-timer" onclick={onStartTimer}>
              Start timer
            </button>
          {/if}
          {#if view.timerPolicy.extendable}
            <button type="button" data-testid="extend-timer" onclick={onExtendTimer}>
              +1 minute
            </button>
          {/if}
          {#if view.timerPolicy.skippable}
            <button type="button" data-testid="skip-timer" onclick={onSkipTimer}>Skip</button>
          {/if}
          {#each view.heldArtifacts as artifactId (artifactId)}
            <button
              type="button"
              data-testid={`release-${artifactId}`}
              onclick={() => onRelease(artifactId)}
            >
              Release “{labelOf(artifactId)}”
            </button>
          {/each}
          <button type="button" data-testid="advance-step" onclick={onAdvance}>Next step</button>
          <button type="button" data-testid="finish-structure" onclick={onFinishStructure}>
            Finish this structure
          </button>
        </div>
      </details>
    {/if}
    {#if view.canFacilitate}
      <details class="groups-drawer">
        <summary>Groups</summary>
        <ul data-testid="groups">
          {#each view.groups as group (group.id)}
            <li data-testid="group">
              {group.names.join(', ')}
            </li>
          {/each}
        </ul>
      </details>
    {/if}

    <!-- Where this person is, in every step: who they are with, and how long is left. A step
         with a declared surface reads this strip and adds its own body below; the generic note
         composer is the surface-less fallback, so a surface step has exactly one composer. -->
    {#if view.myGroup && !surface}
      <section class="mine" aria-labelledby="my-group-heading" data-testid="participant-view">
        <h3 id="my-group-heading">My group</h3>
        <p data-testid="my-group">{view.myGroup.names.join(', ')}</p>
        <p class="muted">
          Time left: <span data-testid="my-time-left">{timeLeft}</span>
        </p>
        {#if view.myNotes}
          <p>My notes: <span data-testid="my-notes">{view.myNotes}</span></p>
        {:else}
          <p class="muted" data-testid="my-notes-empty">No notes yet.</p>
        {/if}
        {#if !surface}
          <form onsubmit={save} class="composer">
            <label>
              <span class="muted">My notes ({view.stepTitle})</span>
              <textarea data-testid="note-input" bind:value={draft} maxlength="2000" rows="3"
              ></textarea>
            </label>
            <button type="submit" data-testid="save-note">Save note</button>
          </form>
        {/if}
      </section>
    {/if}
  {/if}

  {#if view.refusal}
    <p class="muted" role="status" data-testid="flow-refusal">{view.refusal}</p>
  {/if}
</section>
