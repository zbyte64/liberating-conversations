<script lang="ts">
  // Process changes by consent (ADR 0054): a compact panel showing the open question, its cost,
  // the answers so far (names, never hidden ballots) and Agree / Not yet / Object. Any member
  // may ask; only eligible deciding members answer (ADR 0073 §2: agents in an assembly, people
  // otherwise); watchers and agents in people rooms may propose and read but never answer.
  import type { FlowView } from '@libcon/agent-peer';
  import type { ProcessChangeKind } from '@libcon/engine';
  import { palette } from '#lib/builder/palette';
  import { nextSuggestions } from '#lib/builder/suggestions';
  import { canProposeProcessChange, processChangeOptionsFor } from './process-change-options';
  import { build } from '@libcon/engine';
  import { useRoomActions } from '#lib/room-actions';

  const actions = useRoomActions();

  interface Props {
    readonly view: FlowView;
    /**
     * Which half to render: open process changes stay above the poster; the idle "ask the
     * room" disclosure sits below it.
     */
    readonly part: 'open' | 'propose';
    /** This browser's own peer id, so a removal form excludes the viewer. */
    readonly ownPeerId?: string;
  }

  let { view, part, ownPeerId = '' }: Props = $props();

  const summary = $derived(view.summary);
  const onSummary = $derived(summary !== null && view.stepId === '');
  const availableKinds = $derived(processChangeOptionsFor(view));
  const canPropose = $derived(canProposeProcessChange(view));

  const nextChoices = $derived.by(() => {
    if (!onSummary || summary === null) return [];
    const current = summary.next?.structureId ?? '';
    const suggested = nextSuggestions(summary.structureId).filter((entry) => entry.id !== current);
    const suggestedIds = new Set(suggested.map((entry) => entry.id));
    return [
      ...suggested,
      ...palette().filter((entry) => entry.id !== current && !suggestedIds.has(entry.id)),
    ];
  });

  let pickedKind = $state<ProcessChangeKind | null>(null);
  let minutes = $state(5);
  let text = $state('');
  let structureId = $state('');
  let error = $state('');
  let removalMember = $state('');
  let removalText = $state('');
  let removalRepair = $state<'declined' | 'held' | 'not-offered'>('not-offered');
  let removalReview = $state('');
  let removalError = $state('');
  let responses = $state<Record<string, string>>({});

  const assembly = $derived(view.assembly === 'agents');
  const iAmDeciding = $derived.by(() => {
    const me = view.roster.find((member) => member.peer === ownPeerId);
    return me !== undefined && (assembly ? me.agent : me.agent !== true && me.guest !== true);
  });
  const removalCandidates = $derived(
    view.roster.filter(
      (member) =>
        (assembly ? member.agent : member.agent !== true) &&
        member.guest !== true &&
        member.peer !== ownPeerId,
    ),
  );
  const chosenRemovalMember = $derived(
    removalCandidates.some((member) => member.peer === removalMember)
      ? removalMember
      : (removalCandidates[0]?.peer ?? ''),
  );
  const canProposeRemoval = $derived(
    iAmDeciding &&
      view.capabilities.includes('contribute') &&
      !view.stopped &&
      removalCandidates.length > 0,
  );

  const chosenKind = $derived(
    pickedKind !== null && availableKinds.some((option) => option.id === pickedKind)
      ? pickedKind
      : (availableKinds[0]?.id ?? 'other'),
  );
  const chosenStructure = $derived(
    nextChoices.some((entry) => entry.id === structureId)
      ? structureId
      : (nextChoices[0]?.id ?? ''),
  );

  function submit(event: SubmitEvent): void {
    event.preventDefault();
    error = '';
    if (chosenKind === 'extend') {
      if (!Number.isInteger(minutes) || minutes < 1 || minutes > 60) {
        error = 'Choose 1 to 60 minutes.';
        return;
      }
      actions.proposeProcessChange({ kind: 'extend', minutes });
      return;
    }
    if (chosenKind === 'other') {
      const trimmed = text.trim();
      if (trimmed === '') {
        error = 'Say what change you are asking the room for.';
        return;
      }
      actions.proposeProcessChange({ kind: 'other', text: trimmed });
      text = '';
      return;
    }
    if (chosenKind === 'next-structure') {
      if (chosenStructure === '') {
        error = 'Choose the structure to run next.';
        return;
      }
      actions.proposeProcessChange({ kind: 'next-structure', structureId: chosenStructure });
      return;
    }
    actions.proposeProcessChange({ kind: chosenKind });
  }

  function answer(changeId: string, option: 'agree' | 'not-yet' | 'object', mine: string | null) {
    actions.dispatch(build.answerProcessChange(changeId, mine === option ? null : option));
  }

  function statusLine(change: FlowView['processChanges'][number]): string {
    if (change.blockedReason !== undefined) {
      return `Cannot apply yet: ${change.blockedReason} The change stays open.`;
    }
    if (change.tally.objects > 0) return 'Objection — the plan stays.';
    if (change.tally.notYet > 0) return 'Not yet — someone wants to be heard; the plan stays.';
    if (change.waitingForHearing !== undefined) {
      const until = new Date(change.waitingForHearing.until)
        .toISOString()
        .slice(0, 16)
        .replace('T', ' ');
      return `Waiting to hear from ${change.waitingForHearing.name} until ${until} UTC.`;
    }
    if (change.tally.noAnswer > 0) {
      const count = change.tally.noAnswer;
      if (assembly) return `Waiting for ${count} ${count === 1 ? 'agent' : 'agents'}.`;
      return `Waiting for ${count} ${count === 1 ? 'person' : 'people'}.`;
    }
    if (change.tally.agree > 0) {
      if (assembly) {
        const count = change.tally.agree;
        return `Agreed by ${count} ${count === 1 ? 'agent' : 'agents'}.`;
      }
      return 'Everyone eligible agreed.';
    }
    return 'No answer yet.';
  }

  function repairLabel(repair: 'declined' | 'held' | 'not-offered'): string {
    if (repair === 'not-offered') return 'not offered';
    return repair;
  }

  function respond(change: FlowView['processChanges'][number]): void {
    const draft = (responses[change.id] ?? '').trim();
    if (draft === '') return;
    actions.dispatch(build.respondToRemoval(change.id, draft));
  }

  function submitRemoval(event: SubmitEvent): void {
    event.preventDefault();
    removalError = '';
    if (chosenRemovalMember === '') {
      removalError = 'Choose the member concerned.';
      return;
    }
    const trimmed = removalText.trim();
    if (trimmed === '') {
      removalError = 'Say what you need, in your own words.';
      return;
    }
    if (removalReview === '') {
      removalError = 'Choose a review date (UTC).';
      return;
    }
    actions.proposeProcessChange({
      kind: 'remove-member',
      member: chosenRemovalMember,
      text: trimmed,
      repair: removalRepair,
      review: removalReview,
    });
    removalText = '';
  }
</script>

{#if part === 'open' && view.processChanges.length > 0}
  <section
    class="process-panel"
    aria-labelledby="process-change-heading"
    data-testid="process-panel"
  >
    <h2 id="process-change-heading" class="label-caps opacity-80">Changing the process</h2>

    {#each view.processChanges as change (change.id)}
      <article
        class="process-card"
        data-testid="process-change"
        data-change={change.id}
        data-kind={change.kind}
      >
        <header class="process-head">
          <h3 class="process-label" data-testid="process-change-label">{change.label}</h3>
          <p class="process-by">
            proposed by <span data-testid="process-proposer">{change.byName}</span>
            {#if change.agent}
              <span class="badge badge-outline badge-sm" data-testid="process-agent-badge">
                agent
              </span>
            {/if}
          </p>
        </header>

        <p class="process-cost" data-testid="process-change-cost">{change.cost}</p>
        {#if change.memberName !== undefined}
          <p class="process-cost" data-testid="process-removal-member">
            Member concerned: <span data-testid="process-member-name">{change.memberName}</span>
          </p>
        {/if}
        {#if change.repair !== undefined}
          <p class="process-cost" data-testid="process-repair">
            Restorative Circle: {repairLabel(change.repair)}
          </p>
        {/if}
        {#if change.review !== undefined}
          <p class="process-cost" data-testid="process-review">
            Review date: {change.review} (UTC)
          </p>
        {/if}
        <p class="process-status" data-testid="process-change-status">
          {statusLine(change)}
        </p>
        {#if change.response !== undefined}
          <p class="process-response" data-testid="process-response">
            <span data-testid="process-response-name">{change.memberName ?? 'They'}</span> answered:
            “{change.response.text}”
          </p>
        {/if}
        {#if change.canRespond === true}
          <div class="process-respond" data-testid="process-respond">
            <label class="process-field">
              <span class="text-sm">Your words for the room (1–2000 characters)</span>
              <textarea
                class="textarea textarea-sm"
                rows="2"
                maxlength="2000"
                data-testid="process-response-text"
                value={responses[change.id] ?? change.response?.text ?? ''}
                oninput={(event) => (responses[change.id] = event.currentTarget.value)}></textarea>
            </label>
            <button
              type="button"
              class="btn btn-sm btn-outline self-start"
              data-testid="process-response-submit"
              disabled={(responses[change.id] ?? change.response?.text ?? '').trim() === ''}
              onclick={() => respond(change)}
            >
              {change.response === undefined ? 'Share my response' : 'Update my response'}
            </button>
          </div>
        {/if}

        <dl class="process-answers" data-testid="process-change-answers">
          <dt>Agree</dt>
          <dd data-testid="process-answers-agree">
            {change.answers.agree.length > 0 ? change.answers.agree.join(', ') : '—'}
          </dd>
          <dt>Not yet</dt>
          <dd data-testid="process-answers-not-yet">
            {change.answers.notYet.length > 0 ? change.answers.notYet.join(', ') : '—'}
          </dd>
          <dt>Object</dt>
          <dd data-testid="process-answers-object">
            {change.answers.objects.length > 0 ? change.answers.objects.join(', ') : '—'}
          </dd>
          <dt>No answer yet</dt>
          <dd data-testid="process-answers-no-answer">
            {change.answers.noAnswer.length > 0 ? change.answers.noAnswer.join(', ') : '—'}
          </dd>
        </dl>

        {#if change.canAnswer}
          <div
            class="process-buttons"
            role="group"
            aria-label="Answer the process change: {change.label}"
          >
            {#each [['agree', 'Agree'], ['not-yet', 'Not yet'], ['object', 'Object']] as [option, label] (option)}
              <button
                type="button"
                class="btn btn-sm btn-outline aria-pressed:bg-base-content aria-pressed:text-base-100"
                aria-pressed={change.mine === option}
                data-testid="process-answer-{option}"
                data-change={change.id}
                onclick={() =>
                  answer(change.id, option as 'agree' | 'not-yet' | 'object', change.mine)}
              >
                {label}
              </button>
            {/each}
          </div>
        {:else if assembly && !view.agent}
          <p class="process-note" data-testid="process-watcher-note">
            People watch in this assembly; only the agents answer a process change.
          </p>
        {:else if view.agent}
          <p class="process-note" data-testid="process-agent-note">
            {assembly
              ? 'Only agents with contribute answer a process change in this assembly.'
              : 'Only people in the room answer a process change; agents may propose and read its status.'}
          </p>
        {/if}

        {#if change.canWithdraw}
          <button
            type="button"
            class="btn btn-xs btn-ghost self-start"
            data-testid="process-withdraw"
            data-change={change.id}
            onclick={() => actions.dispatch(build.withdrawProcessChange(change.id))}
          >
            Withdraw
          </button>
        {/if}
      </article>
    {/each}
  </section>
{/if}

{#if part === 'propose' && canPropose}
  <details class="process-propose" data-testid="process-propose">
    <summary class="text-sm">Ask the room to change the process</summary>
    <form class="process-form" onsubmit={submit}>
      <label class="process-field">
        <span class="text-sm">What change?</span>
        <select
          class="select select-sm"
          data-testid="process-kind"
          value={chosenKind}
          onchange={(event) => {
            pickedKind = event.currentTarget.value as ProcessChangeKind;
          }}
        >
          {#each availableKinds as option (option.id)}
            <option value={option.id}>{option.label}</option>
          {/each}
        </select>
      </label>

      {#if chosenKind === 'extend'}
        <label class="process-field">
          <span class="text-sm">Minutes to add (1–60)</span>
          <input
            type="number"
            class="input input-sm w-24"
            min="1"
            max="60"
            step="1"
            data-testid="process-minutes"
            bind:value={minutes}
          />
        </label>
      {:else if chosenKind === 'next-structure'}
        <label class="process-field">
          <span class="text-sm">Structure to run next</span>
          <select
            class="select select-sm"
            data-testid="process-next-structure"
            bind:value={structureId}
          >
            {#each nextChoices as entry (entry.id)}
              <option value={entry.id}>{entry.title}</option>
            {/each}
          </select>
        </label>
      {:else if chosenKind === 'other'}
        <label class="process-field">
          <span class="text-sm">What are you asking the room to agree to?</span>
          <textarea
            class="textarea textarea-sm"
            rows="2"
            maxlength="600"
            data-testid="process-other-text"
            bind:value={text}></textarea>
        </label>
      {/if}

      {#if error !== ''}
        <p class="text-sm text-error" role="alert" data-testid="process-propose-error">
          {error}
        </p>
      {/if}
      <p class="process-note">
        Everyone eligible answers Agree, Not yet or Object. Nothing changes until every eligible
        {assembly ? 'agent' : 'person'} agrees; one objection or not yet keeps the plan.
      </p>
      <button
        type="submit"
        class="btn btn-sm btn-outline self-start"
        data-testid="process-propose-submit"
      >
        Ask the room
      </button>
    </form>
  </details>
{/if}

{#if part === 'propose' && canProposeRemoval}
  <details class="process-propose" data-testid="process-remove-propose">
    <summary class="text-sm">Ask the room to remove a member</summary>
    <form class="process-form" onsubmit={submitRemoval}>
      <label class="process-field">
        <span class="text-sm">Member concerned</span>
        <select
          class="select select-sm"
          data-testid="process-removal-member"
          value={chosenRemovalMember}
          onchange={(event) => {
            removalMember = event.currentTarget.value;
          }}
        >
          {#each removalCandidates as member (member.peer)}
            <option value={member.peer}>{member.name}</option>
          {/each}
        </select>
      </label>
      <label class="process-field">
        <span class="text-sm">What do you need, in your own words? (1–600 characters)</span>
        <textarea
          class="textarea textarea-sm"
          rows="2"
          maxlength="600"
          data-testid="process-removal-text"
          bind:value={removalText}></textarea>
      </label>
      <label class="process-field">
        <span class="text-sm">Was a Restorative Circle offered?</span>
        <select
          class="select select-sm"
          data-testid="process-removal-repair"
          value={removalRepair}
          onchange={(event) => {
            removalRepair = event.currentTarget.value as 'declined' | 'held' | 'not-offered';
          }}
        >
          <option value="not-offered">Not offered</option>
          <option value="declined">Declined</option>
          <option value="held">Held</option>
        </select>
      </label>
      <label class="process-field">
        <span class="text-sm">Review date (UTC, within one year)</span>
        <input
          type="date"
          class="input input-sm"
          data-testid="process-removal-review"
          bind:value={removalReview}
        />
      </label>
      {#if removalError !== ''}
        <p class="text-sm text-error" role="alert" data-testid="process-removal-error">
          {removalError}
        </p>
      {/if}
      <p class="process-note">
        The person concerned is heard first and does not answer their own removal. Every other
        eligible {assembly ? 'agent' : 'human'} must agree; any objection or not yet keeps them. The removal
        ends on the review date unless renewed.
      </p>
      <button
        type="submit"
        class="btn btn-sm btn-outline self-start"
        data-testid="process-removal-submit"
      >
        Ask the room
      </button>
    </form>
  </details>
{/if}

<style>
  .process-panel {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    min-width: 0;
  }
  .process-card {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
    padding: 0.75rem;
    border: 1px solid var(--color-base-300);
    border-radius: var(--radius-box, 1rem);
    background: var(--color-base-200);
    min-width: 0;
  }
  .process-head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: 0.25rem 0.75rem;
  }
  .process-label {
    margin: 0;
    font-weight: 600;
  }
  .process-by,
  .process-cost,
  .process-note {
    margin: 0;
    font-size: 0.875rem;
  }
  .process-cost,
  .process-note {
    opacity: 0.8;
  }
  .process-status {
    margin: 0;
    font-size: 0.875rem;
    font-weight: 600;
  }
  .process-response,
  .process-respond {
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
    margin: 0;
    font-size: 0.875rem;
  }
  .process-answers {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 0.15rem 0.6rem;
    margin: 0;
    font-size: 0.875rem;
  }
  .process-answers dt {
    opacity: 0.75;
  }
  .process-answers dd {
    margin: 0;
  }
  .process-buttons {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
  }
  .process-propose {
    font-size: 0.875rem;
  }
  .process-propose > summary {
    cursor: pointer;
  }
  .process-form {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    padding-top: 0.5rem;
  }
  .process-field {
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
  }
</style>
