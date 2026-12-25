<script lang="ts">
  import type { Zone } from '@libcon/protocol';
  import type { StructureDefinition, StructureStep } from '@libcon/structures';
  import { stepBoard } from '@libcon/structures';
  import { Clock, Users } from '@lucide/svelte';

  import StructureGlyph from '#lib/StructureGlyph.svelte';
  import BoardThumb from '#lib/BoardThumb.svelte';
  import GroupShapeStrip from '#lib/GroupShapeStrip.svelte';
  import { iconClass } from '#lib/icon-roles';
  import {
    formatDuration,
    groupSizeOf,
    producesLabels,
    stepGroupingWords,
    structurePromise,
    structureTimeMs,
  } from '#lib/builder/describe';
  import { rungLabels, STUCK_LADDER } from '#lib/builder/ladders';
  import { FULL_DURATION } from '#lib/builder/model';

  /**
   * One structure told the way a card tells it: a choose face (promise, when to reach for it,
   * what the room leaves with, time, group sizes, origin) and a run face (ordered steps with
   * prompt, the words to say, the facilitator note, the board or group shape at the step).
   */
  interface Props {
    readonly structure: StructureDefinition;
    /** Which face(s) to show; default is the choose face alone. */
    readonly faces?: readonly ('choose' | 'run')[];
    /** Show the glyph, title and rung line at the top (false where a header already does). */
    readonly showIdentity?: boolean;
    /** The running time to show on the choose face (defaults to the structure's own pace). */
    readonly timeMs?: number;
    /**
     * The surrounding row already shows the promise, time, group sizes and origin link (the
     * picker); the choose face then adds only what the row lacks.
     */
    readonly summaryShown?: boolean;
  }

  let {
    structure,
    faces = ['choose'],
    showIdentity = true,
    timeMs,
    summaryShown = false,
  }: Props = $props();

  const promise = $derived(structurePromise(structure));
  const rungLine = $derived(rungLabels(structure.serves));
  const serveQuestions = $derived(
    (structure.serves ?? [])
      .map((rung) => STUCK_LADDER.find((item) => item.rung === rung)?.question)
      .filter((question): question is string => question !== undefined),
  );
  const leaveWith = $derived(producesLabels(structure));
  const groups = $derived(groupSizeOf(structure));
  const totalMs = $derived(timeMs ?? structureTimeMs(structure, FULL_DURATION));
  const hasBoard = $derived(
    structure.steps.some((step) => stepBoard(structure, step) !== undefined),
  );

  function stepZones(step: StructureStep): readonly Zone[] {
    return step.artifacts.flatMap((artifact) =>
      artifact.kind.kind === 'notes' ? (artifact.kind.zones ?? []) : [],
    );
  }

  function stepTime(step: StructureStep): string {
    const base = formatDuration(step.durationMs);
    return step.rounds > 1 ? `${step.rounds} × ${base}` : base;
  }
</script>

<div class="flex flex-col gap-3 text-base-content" data-testid="structure-card">
  {#if showIdentity}
    <div class="flex items-start gap-2">
      <span class="mt-0.5 shrink-0">
        <StructureGlyph structureId={structure.id} size={22} />
      </span>
      <div class="min-w-0">
        <p class="font-display text-2xl leading-tight">{structure.title}</p>
        {#if rungLine !== ''}
          <p class="label-caps text-base-content/70" data-testid="structure-card-rungs">
            {rungLine}
          </p>
        {/if}
      </div>
    </div>
  {/if}

  {#if faces.includes('choose')}
    <section class="flex flex-col gap-2" data-testid="structure-card-choose">
      {#if !summaryShown}
        <p class="text-base leading-snug font-semibold" data-testid="structure-card-promise">
          {promise}
        </p>
      {/if}
      {#if serveQuestions.length > 0}
        <div>
          <p class="label-caps text-base-content/70">Use when</p>
          <ul class="mt-0.5 flex flex-col gap-0.5 text-sm" data-testid="structure-card-use-when">
            {#each serveQuestions as question (question)}
              <li>{question}</li>
            {/each}
          </ul>
        </div>
      {/if}
      {#if leaveWith.length > 0}
        <div>
          <p class="label-caps text-base-content/70">You leave with</p>
          <p class="text-sm" data-testid="structure-card-leave-with">{leaveWith.join(' · ')}</p>
        </div>
      {/if}
      {#if !summaryShown}
        <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs opacity-75">
          <span class="inline-flex items-center gap-1">
            <Clock size={13} strokeWidth={1.5} aria-hidden="true" class={iconClass('describe')} />
            About {formatDuration(totalMs)}
          </span>
          <span class="inline-flex items-center gap-1">
            <Users size={13} strokeWidth={1.5} aria-hidden="true" class={iconClass('people')} />
            {groups}
          </span>
        </div>
      {/if}
      <p class="text-xs opacity-75" data-testid="structure-card-origin">
        Origin: {structure.attribution.authors}{#if structure.attribution.url && !summaryShown}
          ·
          <a
            class="link"
            href={structure.attribution.url}
            target="_blank"
            rel="noopener noreferrer"
          >
            Read the original<span class="sr-only"> (opens in a new tab)</span>
          </a>
        {/if}
      </p>
      {#if structure.attribution.note}
        <p class="text-xs opacity-75">{structure.attribution.note}</p>
      {/if}
    </section>
  {/if}

  {#if faces.includes('run')}
    <section class="flex flex-col gap-3" data-testid="structure-card-run">
      {#if !hasBoard}
        <GroupShapeStrip {structure} />
      {/if}
      <ol class="flex flex-col gap-4" data-testid="structure-card-steps">
        {#each structure.steps as step (step.id)}
          {@const board = stepBoard(structure, step)}
          <li class="flex flex-col gap-1" data-testid="structure-card-step" data-step={step.id}>
            <div class="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <span class="text-sm font-semibold">{step.title}</span>
              <span class="text-xs tabular opacity-75">{stepTime(step)}</span>
              <span class="text-xs opacity-75">{stepGroupingWords(step)}</span>
            </div>
            {#if step.say}
              <p class="text-base font-bold italic" data-testid="structure-card-say">
                “{step.say}”
              </p>
            {/if}
            <p class="text-sm leading-snug">{step.prompt}</p>
            {#if step.facilitatorNote}
              <p class="text-sm opacity-80" data-testid="structure-card-note">
                <span class="font-semibold">For the facilitator:</span>
                {step.facilitatorNote}
              </p>
            {/if}
            {#if step.artifacts.some((artifact) => artifact.kind.kind === 'score' && artifact.kind.anonymous === true)}
              <p class="text-xs leading-snug opacity-80" data-testid="structure-card-anonymous">
                <span class="font-semibold">Anonymous step:</span> names are never shown, only totals.
                Only the host's device and its standby hold the raw answers.
              </p>
            {/if}
            {#if board}
              <div class="mt-1 max-w-[22rem]">
                <BoardThumb {board} zones={stepZones(step)} />
              </div>
            {/if}
          </li>
        {/each}
      </ol>
      {#if structure.tips && structure.tips.length > 0}
        <div data-testid="structure-card-tips">
          <p class="label-caps text-base-content/70">Tips</p>
          <ul class="list-disc pl-5 text-sm">
            {#each structure.tips as tip, tipIndex (tipIndex)}
              <li>{tip}</li>
            {/each}
          </ul>
        </div>
      {/if}
    </section>
  {/if}
</div>
