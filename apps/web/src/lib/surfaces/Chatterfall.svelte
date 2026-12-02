<script lang="ts">
  // Chatterfall (Phase 7): the harvest step of an all-hands structure, where every person's idea
  // is written, held, and then dropped on the wall at once when the facilitator releases it.
  //
  // What it renders, from `FlowView` alone:
  //
  // - the composer that holds this person's own entry (`onSaveNote` into the artifact the step's
  // surface names);
  // - a "held" marker while the author's entry is still theirs alone;
  // - the wall: every *released* value of that artifact, revealed with the staggered fall in
  // `surfaces/animation.ts` (and plainly, with no clock, when the reader asks for reduced
  // motion);
  // - every other artifact of the step through the generic cards — the foursome's pick, the
  // step's notes — so the surface adds a wall rather than replacing what the step collects.
  //
  // The release itself is the facilitator's: the console in `FlowPanels.svelte` owns the button,
  // because revealing everybody's held work at once is a facilitation decision, not an author's.


  import type { SurfaceProps } from '#lib/surfaces/props';
  import ArtifactPanels from '#lib/ArtifactPanels.svelte';
  import { LANDED, revealAt, type RevealFrame } from '#lib/surfaces/animation';

  type Props = SurfaceProps;

  let { view, ownPeerId, onSaveNote, onVote }: Props = $props();

  let draft = $state('');

  /**
   * The artifact the wall reads: the one the step's surface names, or — for a surface that
   * names none — the first held artifact the step collects.
   */
  const wallId = $derived(
    view.surface?.artifacts?.[0] ??
      view.artifacts.find((artifact) => artifact.held)?.artifactId ??
      view.artifacts.find((artifact) => artifact.kind === 'notes')?.artifactId,
  );
  const mine = $derived(
    view.artifacts.find(
      (artifact) => artifact.artifactId === wallId && artifact.owner === ownPeerId,
    ),
  );
  /** The released wall: every value of the wall's artifact that is no longer held. */
  const wall = $derived(
    view.artifacts.filter(
      (artifact) =>
        artifact.artifactId === wallId && artifact.held !== true && artifact.text.trim() !== '',
    ),
  );
  /**
   * The step's other artifacts for the generic cards. This person's own carried note is left
   * out: the page's "My notes" strip already shows it, and a step should not print one line
   * twice.
   */
  const rest = $derived(
    view.artifacts.filter(
      (artifact) =>
        artifact.artifactId !== wallId &&
        !(artifact.scope === 'participant' && artifact.owner === ownPeerId),
    ),
  );

  /** Milliseconds since the wall last grew; `LANDED.progress`-worth of time means at rest. */
  let clock = $state(Number.POSITIVE_INFINITY);

  $effect(() => {
    const count = wall.length;
    // Already in place, or a reader who asked for no motion: nothing to animate.
    if (count === 0 || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const started = performance.now();
    const last = (count - 1) * 90 + 400;
    let frame = requestAnimationFrame(function tick(now: number) {
      clock = now - started;
      frame = clock < last ? requestAnimationFrame(tick) : 0;
    });
    clock = 0;
    return () => {
      if (frame !== 0) cancelAnimationFrame(frame);
    };
  });

  function frameFor(index: number): RevealFrame {
    return clock === Number.POSITIVE_INFINITY || Number.isNaN(clock)
      ? LANDED
      : revealAt(index, clock);
  }

  function save(event: SubmitEvent): void {
    event.preventDefault();
    const text = draft.trim();
    if (text === '' || wallId === undefined) return;
    onSaveNote(wallId, text);
    draft = '';
  }
</script>

<section class="surface" data-testid="chatterfall" aria-labelledby="chatterfall-heading">
  <h3 id="chatterfall-heading" class="muted">Chatterfall</h3>

  {#if wallId}
    <form class="composer" onsubmit={save}>
      <label>
        <span class="muted">My idea ({mine?.label ?? 'the wall'})</span>
        <textarea data-testid="note-input" bind:value={draft} maxlength="2000" rows="2"
        ></textarea>
      </label>
      <button type="submit" data-testid="save-note">Hold my idea</button>
    </form>

    {#if mine?.held}
      <p class="muted" data-testid="chatterfall-held">
        Held: only you can see this until the facilitator releases the wall.
      </p>
    {:else if mine?.text}
      <p class="muted" data-testid="chatterfall-released">On the wall.</p>
    {/if}
  {/if}

  <div class="wall" data-testid="chatterfall-wall">
    {#each wall as card, index (card.owner + ':' + index)}
      {@const frame = frameFor(index)}
      <article
        class="note-card"
        data-testid="chatterfall-entry"
        style:opacity={frame.opacity}
        style:transform={`translateY(${frame.offsetPx}px)`}
      >
        <p class="muted">{card.ownerName}</p>
        <p data-testid="chatterfall-text">{card.text}</p>
      </article>
    {/each}
    {#if wall.length === 0}
      <p class="muted" data-testid="chatterfall-empty">
        The wall is empty: everybody's idea lands here when the facilitator releases it.
      </p>
    {/if}
  </div>

  {#if rest.length > 0}
    <ArtifactPanels
      artifacts={rest}
      dots={view.dots}
      clusters={view.clusters}
      {onSaveNote}
      {onVote}
    />
  {/if}
</section>