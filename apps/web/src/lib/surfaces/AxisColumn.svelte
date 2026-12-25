<script lang="ts">
  // The axis board's simple view (the column form): one slider per axis instead of the diagram,
  // with everybody else's dots listed beside it and the unplaced axes gathered below. The
  // geometry and the gesture handlers stay in AxisBoard; this view only lays out the controls.
  import type { ArtifactView } from '@libcon/agent-peer';
  import type { BoardAxis } from '@libcon/structures';

  import RelayedBy from '#lib/RelayedBy.svelte';
  import ZonePrompt from '#lib/ZonePrompt.svelte';
  import { axisPercent, axisTitle as titleOf } from './axis';
  import { inkOf } from './template';
  import type { FlowView } from '@libcon/agent-peer';

  interface Props {
    readonly view: FlowView;
    readonly axes: readonly BoardAxis[];
    readonly others: readonly ArtifactView[];
    readonly myValue: (axis: BoardAxis) => number | undefined;
    readonly valueOf: (person: ArtifactView | undefined, axis: BoardAxis) => number | undefined;
    readonly onLive: (axis: BoardAxis, value: number) => void;
    readonly onCommit: (axis: BoardAxis) => void;
    readonly onKey: (event: KeyboardEvent, axis: BoardAxis) => void;
  }

  let { view, axes, others, myValue, valueOf, onLive, onCommit, onKey }: Props = $props();

  function placeAtMiddle(axis: BoardAxis): void {
    onLive(axis, 0.5);
    onCommit(axis);
  }
</script>

<div class="axis-column-groups" data-testid="axis-column">
  {#each axes as axis (axis.id)}
    {@const value = myValue(axis)}
    {@const placing = others.filter((person) => valueOf(person, axis) !== undefined)}
    <div class="prompt-stack axis-group">
      <ZonePrompt
        structureId={view.structureId}
        groupId={`axis-${axis.id}`}
        label={titleOf(axis)}
        prompt={axis.low !== undefined || axis.high !== undefined
          ? [axis.low, axis.high].filter((word) => word !== undefined).join(' → ')
          : undefined}
        count={placing.length + (value === undefined ? 0 : 1)}
        noun="placement"
        answers={false}
      />
      <div class="axis-slider" class:unplaced={value === undefined}>
        <span class="axis-slider-value">
          {titleOf(axis)}:
          {value === undefined ? 'Not placed yet' : axisPercent(value)}
        </span>
        {#if value === undefined}
          <div class="axis-slider-row">
            <span class="axis-slider-track" aria-hidden="true"></span>
            <button
              type="button"
              class="btn btn-sm btn-outline"
              data-testid="axis-place"
              data-axis={axis.id}
              onclick={() => placeAtMiddle(axis)}
            >
              Place
            </button>
          </div>
        {:else}
          <input
            type="range"
            min="0"
            max="100"
            step="1"
            value={Math.round(value * 100)}
            data-testid="axis-dot-mine"
            data-axis={axis.id}
            aria-label={titleOf(axis)}
            aria-valuetext={axisPercent(value)}
            oninput={(event) => onLive(axis, Number(event.currentTarget.value) / 100)}
            onchange={(event) => {
              onLive(axis, Number(event.currentTarget.value) / 100);
              onCommit(axis);
            }}
            onkeydown={(event) => onKey(event, axis)}
          />
        {/if}
      </div>
      {#if placing.length > 0}
        <ul class="axis-others" aria-label="Other people on {titleOf(axis)}">
          {#each placing as person (person.owner)}
            {@const theirs = valueOf(person, axis) ?? 0}
            <li
              class="axis-other"
              data-testid="axis-dot"
              data-owner={person.owner}
              data-axis={axis.id}
            >
              <span
                class="axis-other-swatch"
                aria-hidden="true"
                style:--dot-ink={view.visibility === 'all'
                  ? inkOf(person.owner, view.roster)
                  : 'var(--color-base-content)'}
              ></span>
              {#if view.visibility === 'all'}
                {person.ownerName}
                <RelayedBy name={person.relayedBy} />
              {:else}
                Someone
              {/if}:
              {axisPercent(theirs)}
            </li>
          {/each}
        </ul>
      {/if}
    </div>
  {/each}
  {#if axes.some((axis) => myValue(axis) === undefined)}
    <div class="prompt-stack axis-group axis-unplaced">
      <ZonePrompt
        structureId={view.structureId}
        groupId="axis-unplaced"
        label="Not placed yet"
        prompt="Axes still waiting for your dot."
        count={axes.filter((axis) => myValue(axis) === undefined).length}
        noun="axis"
        nouns="axes"
        answers={false}
      />
      <ul class="axis-unplaced-list">
        {#each axes.filter((axis) => myValue(axis) === undefined) as axis (axis.id)}
          <li>
            <button
              type="button"
              class="btn btn-sm btn-outline"
              data-axis={axis.id}
              onclick={() => placeAtMiddle(axis)}
            >
              Place {titleOf(axis)} at the middle
            </button>
          </li>
        {/each}
      </ul>
    </div>
  {/if}
</div>

<style>
  .axis-slider-row {
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }
  .axis-slider-track {
    flex: 1 1 auto;
    height: 0.375rem;
    border-radius: var(--radius-pill, 9999px);
    background: color-mix(in oklab, var(--color-base-content) 20%, transparent);
  }
  .axis-slider input[type='range'] {
    width: 100%;
    min-height: 2.75rem;
    accent-color: var(--color-base-content);
  }
</style>
