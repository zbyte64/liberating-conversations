<script lang="ts">
  import type { ArtifactView, SealedView, SlotTally } from '@libcon/agent-peer';

  import { formatPoints } from '#lib/surfaces/budget';
  import { sealedSentence } from '#lib/surfaces/sealed';
  import { getRoomActions } from '#lib/room-actions';

  import {
    dotEntriesOf,
    dotsOn,
    myDotsOn,
    pointsOnEntry,
    votables,
    type ArtifactVoteState,
  } from './helpers';

  /** The step's dot tallies: budget state, sealed notice, tally lines and per-slot summaries. */
  interface Props {
    readonly votes: ArtifactVoteState;
    /** The held votes declaration, when the ballot is still sealed. */
    readonly sealedVotes: SealedView | undefined;
    readonly artifacts: readonly ArtifactView[];
    readonly slotTallies: readonly SlotTally[];
  }

  let { votes, sealedVotes, artifacts, slotTallies }: Props = $props();

  const sealed = $derived(sealedVotes !== undefined);
  const offered = $derived(votables(artifacts, votes.artifact));
</script>

{#if votes.artifact}
  <section class="flex flex-col gap-3" aria-labelledby="dots-heading" data-testid="dots-panel">
    <h3 id="dots-heading" class="text-base font-semibold">Dots so far</h3>
    {#if votes.budget.budget && getRoomActions()?.canContribute !== false}
      <p class="flex flex-wrap gap-x-3 text-sm" data-testid="budget-summary">
        <span data-testid="budget-spent">{votes.budget.spentLabel}</span>
        <span data-testid="budget-remaining">{votes.budget.remainingLabel}</span>
      </p>
    {/if}
    {#if sealed}
      <p class="text-sm opacity-75" role="status" data-testid="votes-sealed">
        {sealedSentence(sealedVotes ?? { cast: 0, reveal: 'step-end' })}
      </p>
    {/if}
    {#if offered.every((candidate) => dotEntriesOf(candidate).length === 0)}
      <p class="text-base-content/70" data-testid="dots-empty">Nothing to vote for yet.</p>
    {:else}
      <ul class="flex flex-col gap-2" data-testid="dots">
        {#each offered as candidate (candidate.owner + ':' + candidate.artifactId + ':' + (candidate.noteId ?? ''))}
          {#each dotEntriesOf(candidate) as entry, entryIndex (entryIndex)}
            <!-- A tally line, not a second copy of the card: the card and its vote control
                 already live in the artifact strip above. -->
            <li
              class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-sm"
              data-testid="dot-entry"
            >
              <span class="min-w-0 break-words" data-testid="dot-entry-text">{entry}</span>
              <span class="flex shrink-0 items-baseline gap-2">
                <span class="font-semibold">{candidate.ownerName}</span>
                {#if candidate.relayedBy}
                  <span>· relayed by {candidate.relayedBy}</span>
                {/if}
                {#if entryIndex === 0 && (!sealed || myDotsOn(votes.myDots, candidate) > 0)}
                  <strong class="tabular-nums" data-testid="dot-count">
                    {votes.budget.budget
                      ? formatPoints(pointsOnEntry(votes.dots, votes.myDots, candidate, sealed))
                      : dotsOn(votes.dots, votes.myDots, candidate, sealed)}
                  </strong>
                {/if}
              </span>
            </li>
          {/each}
        {/each}
      </ul>
    {/if}
    {#if slotTallies.length > 0 && !sealed}
      <ul class="flex flex-col gap-1" data-testid="slot-tallies">
        {#each slotTallies as tally (tally.artifactId + ':' + tally.slot)}
          <li class="flex items-baseline justify-between gap-3" data-testid="slot-tally">
            <span>{tally.label}</span>
            <strong>{tally.dots} {tally.dots === 1 ? 'dot' : 'dots'} · {tally.points} pts</strong>
          </li>
        {/each}
      </ul>
    {/if}
  </section>
{/if}
