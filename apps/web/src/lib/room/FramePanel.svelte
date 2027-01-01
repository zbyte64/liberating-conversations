<script lang="ts">
  // The frame step (ADR 0058): the room agrees its plan and decision rule before entry 0
  // starts. Every eligible deciding member answers Agree / Not yet / Object (ADR 0073 §2:
  // agents in an assembly, people otherwise); silence never agrees. A design holder can amend
  // the plan or add/remove the lazy-consent clause; a new version clears every answer. A rule
  // carried from an earlier run (or across room kinds) is only an offer until included.
  import type { FlowView } from '@libcon/agent-peer';
  import { build } from '@libcon/engine';
  import { diffStrings } from '#lib/proposal-diff';
  import Proposals from '#lib/room/Proposals.svelte';
  import { frameCharterRows } from '#lib/room/charter';
  import { planOutline } from '#lib/room/plan-outline';
  import { frameRuleRows } from '#lib/room/room-rules';
  import { useRoomActions } from '#lib/room-actions';

  interface Props {
    readonly view: FlowView;
  }

  let { view }: Props = $props();
  const actions = useRoomActions();

  const frame = $derived(view.frame);
  const canDesign = $derived(view.capabilities.includes('design'));
  const assembly = $derived(view.assembly === 'agents');
  const activityLabel = (at: number | null): string =>
    at === null
      ? 'no activity yet'
      : `${new Date(at).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
  const outline = $derived(planOutline(view.stringPlan));
  const planDiff = $derived(diffStrings(null, view.stringPlan));
  function waitingLine(count: number): string {
    const noun = assembly ? (count === 1 ? 'agent' : 'agents') : count === 1 ? 'person' : 'people';
    return `Waiting for ${count} ${noun}.`;
  }
  const previousDiff = $derived(
    frame?.previous !== undefined && frame?.previous !== null && !frame.sameAsLastTime
      ? diffStrings(frame.previous.string, view.stringPlan)
      : null,
  );

  let text = $state('');
  let scope = $state('');
  let editing = $state(false);

  const ruleRows = $derived(frameRuleRows(view.roomRules));
  const charterRows = $derived(frameCharterRows(frame?.charter ?? []));
  const offered = $derived(
    frame?.offer !== null &&
      frame?.offer !== undefined &&
      frame.lazyConsent?.text.trim().toLowerCase() !== frame.offer.text.trim().toLowerCase(),
  );

  function answer(option: 'agree' | 'not-yet' | 'object'): void {
    if (!frame) return;
    actions.dispatch(build.answerFrame(frame.mine === option ? null : option));
  }

  function submitRule(event: SubmitEvent): void {
    event.preventDefault();
    const trimmed = text.trim();
    if (trimmed === '') return;
    actions.dispatch(
      build.setFrameRule({
        rule: 'lazy-consent',
        text: trimmed,
        ...(scope.trim() !== '' ? { scope: scope.trim() } : {}),
      }),
    );
    text = '';
    scope = '';
    editing = false;
  }
</script>

{#if frame}
  <section
    class="flex flex-col gap-4 rounded-box bg-base-200 p-4"
    aria-labelledby="frame-heading"
    data-testid="frame-panel"
  >
    <header class="flex flex-col gap-1">
      <h1 id="frame-heading" class="font-display text-xl">Agree the frame</h1>
      <p class="text-sm opacity-80" data-testid="frame-intro">
        The room adopts its plan and how it decides before the first structure runs.
      </p>
      {#if assembly}
        <p
          class="rounded-box bg-base-200 px-3 py-2 text-base font-semibold"
          data-testid="frame-assembly-label"
        >
          This is an agent assembly. Agents decide. People watch.
        </p>
      {/if}
    </header>

    <section class="flex flex-col gap-1" aria-labelledby="frame-rule-heading">
      <h2 id="frame-rule-heading" class="label-caps opacity-80">How we decide</h2>
      <p class="text-sm" data-testid="frame-decision-rule">
        {#if assembly}
          Every consent step needs each eligible agent’s answer. Silence never agrees, and there is
          no countdown.
        {:else}
          Every consent step needs each eligible person’s answer. Silence never agrees, and there is
          no countdown.
        {/if}
      </p>
      {#if frame.lazyConsent}
        <p class="text-sm" data-testid="frame-clause">
          <span class="font-semibold">Lazy-consent clause:</span>
          “{frame.lazyConsent.text}”
          {#if frame.lazyConsent.scope}
            <span class="opacity-80">(scope: {frame.lazyConsent.scope})</span>
          {/if}
        </p>
      {:else}
        <p class="text-sm opacity-75" data-testid="frame-clause-none">
          No lazy-consent clause: silence never counts as consent in this session.
        </p>
      {/if}
      {#if frame.tempo === 'async'}
        <p class="text-sm opacity-80" data-testid="frame-async-gate">
          This frame runs as an async gate with silence not-yet: it stays open until every eligible {assembly
            ? 'agent'
            : 'person'} agrees, and the steward can nudge once per member.
        </p>
      {/if}
      {#if offered && frame.offer}
        <div
          class="flex flex-col gap-2 rounded-field bg-base-100 p-3 text-sm"
          data-testid="frame-offer"
        >
          <p>
            Last time you agreed: “{frame.offer.text}”.
            {#if frame.offer.by}Agreed by {frame.offer.by}.{/if}
            It is an offer only and is not active until this session’s frame includes it.
          </p>
          {#if canDesign && frame.status === 'open'}
            <button
              type="button"
              class="btn btn-sm btn-outline self-start"
              data-testid="frame-rule-include-offer"
              onclick={() =>
                actions.dispatch(
                  build.setFrameRule({ rule: 'lazy-consent', text: frame.offer?.text ?? '' }),
                )}
            >
              Include this clause
            </button>
          {/if}
        </div>
      {/if}
      {#if canDesign && frame.status === 'open'}
        <div class="flex flex-wrap gap-2">
          <button
            type="button"
            class="btn btn-sm btn-ghost"
            data-testid="frame-rule-edit"
            onclick={() => (editing = !editing)}
          >
            {frame.lazyConsent ? 'Change the lazy-consent clause' : 'Add a lazy-consent clause'}
          </button>
          {#if frame.lazyConsent}
            <button
              type="button"
              class="btn btn-sm btn-ghost"
              data-testid="frame-rule-remove"
              onclick={() => actions.dispatch(build.setFrameRule({ rule: null }))}
            >
              Remove the clause
            </button>
          {/if}
        </div>
        {#if editing}
          <form class="flex flex-col gap-2 rounded-field bg-base-100 p-3" onsubmit={submitRule}>
            <label class="flex flex-col gap-1">
              <span class="text-sm font-semibold">The clause</span>
              <textarea
                class="textarea textarea-sm"
                rows="2"
                maxlength="600"
                data-testid="frame-rule-text"
                bind:value={text}></textarea>
            </label>
            <label class="flex flex-col gap-1">
              <span class="text-sm font-semibold">Its scope (optional)</span>
              <input
                class="input input-sm"
                maxlength="600"
                data-testid="frame-rule-scope"
                bind:value={scope}
              />
            </label>
            <p class="text-xs opacity-75">
              A new frame version clears every answer: the room answers the amended frame again.
            </p>
            <button
              type="submit"
              class="btn btn-sm btn-outline self-start"
              data-testid="frame-rule-submit"
            >
              Amend the frame
            </button>
          </form>
        {/if}
      {/if}
    </section>

    <section class="flex flex-col gap-1" aria-labelledby="frame-plan-heading">
      <h2 id="frame-plan-heading" class="label-caps opacity-80">The plan</h2>
      <ol class="flex flex-col gap-3" data-testid="frame-plan">
        {#each outline as entry, index (index)}
          <li class="flex flex-col gap-0.5" data-testid="frame-plan-entry">
            <p>
              <span class="font-semibold">{index + 1}. {entry.title}</span>
              <span class="text-sm opacity-80">
                {entry.time}{entry.custom ? ' · made for this room' : ''}
              </span>
            </p>
            {#if entry.question !== ''}
              <p class="text-sm">{entry.question}</p>
            {/if}
            <details class="text-sm">
              <summary class="w-fit cursor-pointer py-1 font-semibold">
                {entry.steps.length}
                {entry.steps.length === 1 ? 'step' : 'steps'}
              </summary>
              <ol class="flex flex-col gap-1 pl-4" data-testid="frame-plan-steps">
                {#each entry.steps as step, stepIndex (stepIndex)}
                  <li>
                    <span class="font-semibold">{step.title}</span>
                    <span class="opacity-80">{step.facts}</span>
                  </li>
                {/each}
              </ol>
            </details>
          </li>
        {/each}
      </ol>
      <details class="text-sm" data-testid="frame-plan-settings">
        <summary class="w-fit cursor-pointer py-1 font-semibold">Every setting of the plan</summary>
        <ul class="font-mono text-sm">
          {#each planDiff.lines as line, index (index)}
            <li data-kind={line.kind} class:opacity-75={line.kind === 'detail'}>{line.text}</li>
          {/each}
        </ul>
      </details>
      {#if previousDiff}
        <p class="text-sm font-semibold" data-testid="frame-diff-heading">Changed from last time</p>
        <ul class="font-mono text-sm" data-testid="frame-diff">
          {#each previousDiff.lines as line, index (index)}
            <li data-kind={line.kind} class:opacity-75={line.kind === 'detail'}>{line.text}</li>
          {/each}
        </ul>
      {/if}
    </section>

    {#if charterRows.length > 0}
      <section class="flex flex-col gap-1" aria-labelledby="frame-charter-heading">
        <h2 id="frame-charter-heading" class="label-caps opacity-80">Who we are</h2>
        <ul class="flex flex-col gap-1 text-sm" data-testid="frame-charter">
          {#each charterRows as row (row.field)}
            <li data-testid="frame-charter-field" data-charter-field={row.field}>
              <span class="font-semibold">{row.label}:</span>
              <span>{row.value}</span>
              {#if row.meta !== ''}
                <span class="opacity-75">({row.meta})</span>
              {/if}
            </li>
          {/each}
        </ul>
        <p class="text-xs opacity-75" data-testid="frame-charter-note">
          Charter fields are in force from the start of this session and change only by consent;
          agreeing the frame adopts them.
        </p>
      </section>
    {/if}

    {#if view.roomRules.length > 0}
      <section class="flex flex-col gap-1" aria-labelledby="frame-rules-heading">
        <h2 id="frame-rules-heading" class="label-caps opacity-80">How we work</h2>
        <ul class="flex flex-col gap-1 text-sm" data-testid="frame-room-rules">
          {#each ruleRows as row (row.id)}
            <li data-testid="frame-room-rule" data-rule-kind={row.kind}>
              <span class="font-semibold">“{row.text}”</span>
              <span class="opacity-75">({row.meta})</span>
            </li>
          {/each}
        </ul>
        <p class="text-xs opacity-75" data-testid="frame-room-rules-note">
          Rules carried from an earlier run are in force from the start of this session. A rule
          changes or drops only by a consented decision.
        </p>
      </section>
    {/if}

    <section class="flex flex-col gap-2" aria-labelledby="frame-answers-heading">
      <h2 id="frame-answers-heading" class="label-caps opacity-80">The room’s answers</h2>
      <p class="text-sm" data-testid="frame-status">
        {#if frame.tally.objects > 0}
          Objection — the frame is not agreed.
        {:else if frame.tally.notYet > 0}
          Not yet — someone wants to be heard; the frame is not agreed.
        {:else if frame.tally.noAnswer > 0}
          {waitingLine(frame.tally.noAnswer)}
        {:else if frame.status === 'agreed'}
          {assembly
            ? `Agreed by ${frame.tally.agree} ${frame.tally.agree === 1 ? 'agent' : 'agents'}.`
            : 'Everyone eligible agreed.'}
        {:else}
          No answer yet.
        {/if}
      </p>
      <dl
        class="process-answers grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-sm"
        data-testid="frame-answers"
      >
        <dt>Agree</dt>
        <dd data-testid="frame-answers-agree">
          {frame.answers.agree.length > 0 ? frame.answers.agree.join(', ') : '—'}
        </dd>
        <dt>Not yet</dt>
        <dd data-testid="frame-answers-not-yet">
          {frame.answers.notYet.length > 0 ? frame.answers.notYet.join(', ') : '—'}
        </dd>
        <dt>Object</dt>
        <dd data-testid="frame-answers-object">
          {frame.answers.objects.length > 0 ? frame.answers.objects.join(', ') : '—'}
        </dd>
        <dt>No answer yet</dt>
        <dd data-testid="frame-answers-no-answer">
          {frame.answers.noAnswer.length > 0 ? frame.answers.noAnswer.join(', ') : '—'}
        </dd>
      </dl>

      {#if frame.answers.notYet.length > 0}
        <p class="text-sm opacity-80" data-testid="frame-clarifying">
          Clarifying questions are welcome before agreeing:
          {frame.answers.notYet.join(', ')}
          {frame.answers.notYet.length === 1 ? 'is' : 'are'} not yet.
        </p>
      {/if}
      {#if frame.answers.objects.length > 0}
        <p class="text-sm opacity-80" data-testid="frame-amendment-note">
          {frame.answers.objects.join(', ')} objected: the proposer may amend the plan or the clause.
          A new version clears every answer.
        </p>
      {/if}

      {#if frame.canAnswer}
        <div class="flex flex-wrap gap-2" role="group" aria-label="Answer the frame">
          {#each [['agree', 'Agree'], ['not-yet', 'Not yet'], ['object', 'Object']] as [option, label] (option)}
            <button
              type="button"
              class="btn btn-sm btn-outline aria-pressed:bg-base-content aria-pressed:text-base-100"
              aria-pressed={frame.mine === option}
              data-testid="frame-answer-{option}"
              onclick={() => answer(option as 'agree' | 'not-yet' | 'object')}
            >
              {label}
            </button>
          {/each}
          {#if frame.sameAsLastTime}
            <button
              type="button"
              class="btn btn-sm btn-primary"
              data-testid="frame-same-as-last-time"
              onclick={() => actions.dispatch(build.answerFrame('agree'))}
            >
              Same as last time
            </button>
          {/if}
        </div>
      {:else if assembly && !view.agent}
        <p class="text-sm opacity-80" data-testid="frame-watcher-note">
          People watch in this assembly; only the agents answer the frame.
        </p>
      {:else if view.agent}
        <p class="text-sm opacity-80" data-testid="frame-agent-note">
          Only people in the room answer the frame; agents may read it and relay a person’s own
          answer with relay.
        </p>
      {/if}
      {#if frame.members.length > 0 && (assembly || view.agent)}
        <div class="flex flex-col gap-0.5 text-xs" data-testid="frame-activity">
          <h3 class="label-caps opacity-80">Last activity</h3>
          <ul class="flex flex-wrap gap-x-3 gap-y-0.5">
            {#each frame.members as member (member.peer)}
              <li data-testid="frame-member-activity" data-peer={member.peer}>
                {member.watcher ? `${member.name} (watcher)` : member.name}: {activityLabel(
                  member.lastActiveAt,
                )}
              </li>
            {/each}
          </ul>
        </div>
      {/if}
    </section>

    {#if view.proposals.length > 0}
      <Proposals
        proposals={view.proposals}
        current={view.stringPlan}
        canDecide={canDesign && frame.status === 'open'}
        assembly={view.assembly}
        onDecide={(type, proposalId) => actions.dispatch({ type, proposalId })}
      />
    {/if}
  </section>
{/if}

<style>
  .process-answers {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 0.15rem 0.75rem;
  }
  .process-answers dt {
    font-weight: 600;
  }
</style>
