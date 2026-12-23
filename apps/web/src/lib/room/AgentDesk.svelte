<script lang="ts" module>
  /** One line in a facilitator ↔ agent thread. Yours carry a Sent/Read receipt. */
  export interface AgentThreadEntry {
    readonly id: string;
    readonly from: 'you' | 'agent';
    readonly text: string;
    readonly at: number;
    readonly status?: 'sent' | 'read';
  }

  /** An admitted agent in the room's roster, as the desk addresses it. */
  export interface AgentPeer {
    readonly peer: string;
    readonly name: string;
    /** The scopes the agent holds, in plain words beside its name. */
    readonly capabilities?: readonly string[];
    /** True once the room removed the agent; its thread stays readable but not writable. */
    readonly removed?: boolean;
  }
</script>

<script lang="ts">
  import { onDestroy } from 'svelte';
  import { Check, Copy, SendHorizontal } from '@lucide/svelte';
  import { AGENT_TEXT_LIMIT } from '@libcon/agent-peer';

  import { agentPrompt } from '#lib/agent-prompt';
  import type { KnockEntry } from '#lib/room-session';
  import { permissionWords } from '#lib/room/permission-words';
  import Door from '#lib/room/Door.svelte';
  import { longPressTip } from '#lib/ui/tip';

  /**
   * The AI agent desk (the Agent sheet): the instructions to hand an AI assistant, the agent's
   * knock at the door, and one thread per admitted agent so the facilitator can direct it from
   * the room without switching windows. Threads are kept by the page and keyed by the agent's
   * display name, so a bridge reconnect under a new socket keeps the conversation.
   */
  interface Props {
    readonly origin: string;
    readonly invite: string;
    /** True once the session has started (changes the instruction placeholder). */
    readonly started: boolean;
    /** False for a participant: they see who the agents are, never the add-an-agent setup. */
    readonly canFacilitate: boolean;
    readonly agents: readonly AgentPeer[];
    readonly threads: Readonly<Record<string, readonly AgentThreadEntry[]>>;
    /** Pending knocks whose flow knock says they are agents. */
    readonly knocks: readonly KnockEntry[];
    readonly engineKnock: (
      peerId: string,
    ) => { readonly agent: boolean; readonly requested: readonly string[] } | undefined;
    readonly paused: string | null;
    readonly onAdmit: (peerId: string, capabilities?: readonly string[]) => void;
    readonly onDeny: (peerId: string) => void;
    /** Sends one instruction; resolves to an error message, or null on success. */
    readonly onSend: (agentName: string, text: string) => Promise<string | null>;
  }

  let {
    origin,
    invite,
    started,
    canFacilitate,
    agents,
    threads,
    knocks,
    engineKnock,
    paused,
    onAdmit,
    onDeny,
    onSend,
  }: Props = $props();

  let agentName = $state('Agent');
  const prompt = $derived(agentPrompt({ origin, invite, name: agentName }));
  /** Participants only see agents still in the room; a removed one is history for the host. */
  const presentAgents = $derived(agents.filter((agent) => agent.removed !== true));

  let copied = $state(false);
  let copyTimer: ReturnType<typeof setTimeout> | null = null;
  onDestroy(() => {
    if (copyTimer !== null) clearTimeout(copyTimer);
  });

  async function copyPrompt(): Promise<void> {
    try {
      await navigator.clipboard.writeText(prompt);
      copied = true;
      if (copyTimer !== null) clearTimeout(copyTimer);
      copyTimer = setTimeout(() => (copied = false), 2000);
    } catch {
      // Clipboard refused (permissions): the prompt stays selectable above.
    }
  }

  let drafts = $state<Record<string, string>>({});
  let errors = $state<Record<string, string>>({});
  let sending = $state<Record<string, boolean>>({});

  function setDraft(name: string, value: string): void {
    drafts = { ...drafts, [name]: value };
    if (errors[name]) errors = { ...errors, [name]: '' };
  }

  async function submit(agent: string): Promise<void> {
    if (sending[agent] === true) return;
    if (agents.find((member) => member.name === agent)?.removed === true) return;
    const text = (drafts[agent] ?? '').trim();
    if (text === '') return;
    sending = { ...sending, [agent]: true };
    let error: string | null;
    try {
      error = await onSend(agent, text);
    } catch (caught) {
      error = caught instanceof Error ? caught.message : 'Could not send the instruction.';
    } finally {
      sending = { ...sending, [agent]: false };
    }
    if (error !== null) {
      errors = { ...errors, [agent]: error };
      return;
    }
    drafts = { ...drafts, [agent]: '' };
    errors = { ...errors, [agent]: '' };
  }

  function onKeydown(event: KeyboardEvent, agent: string): void {
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    void submit(agent);
  }
</script>

<!-- How to bring an agent in: first thing on an empty desk, folded below the threads after. -->
{#snippet addAgent(nested: boolean)}
  <section class="flex flex-col gap-3" aria-label="Add an agent">
    {#if !nested}
      <h3 class="label-caps opacity-75">Add an agent</h3>
    {/if}
    <p class="leading-relaxed opacity-75">
      Works with any AI assistant that can run commands or use MCP — e.g. Claude Code, Codex. It
      runs a small bridge on its own machine and knocks like anyone else; the room key stays out of
      any server.
    </p>
    <label class="flex flex-col gap-1">
      <span class="text-xs font-semibold opacity-75">Agent name</span>
      <input
        type="text"
        class="input input-sm w-full"
        maxlength="64"
        bind:value={agentName}
        data-testid="agent-name"
      />
    </label>
    <pre
      class="rounded-field bg-base-200 p-3 text-xs leading-relaxed whitespace-pre-wrap wrap-anywhere select-text"
      data-testid="agent-prompt"><code>{prompt}</code></pre>
    {#if !started}
      <p class="text-xs leading-relaxed opacity-75">
        Its proposals appear on the board for you to accept or reject.
      </p>
    {/if}
    <div class="flex flex-wrap items-center gap-3">
      <button
        type="button"
        class="btn btn-primary btn-sm"
        data-testid="copy-agent-prompt"
        onclick={copyPrompt}
      >
        {#if copied}
          <Check size={16} strokeWidth={1.75} aria-hidden="true" /> Copied
        {:else}
          <Copy size={16} strokeWidth={1.5} aria-hidden="true" /> Copy instructions for your agent
        {/if}
      </button>
      <a class="link font-semibold" href="/agent.md" target="_blank" rel="noopener noreferrer">
        What the agent reads<span class="sr-only"> (opens in a new tab)</span>
      </a>
    </div>
  </section>
{/snippet}

<div class="flex flex-col gap-7 text-sm">
  {#if !canFacilitate}
    {#if presentAgents.length === 0}
      <p class="opacity-75" data-testid="agent-none">No AI agents in this room right now.</p>
    {:else}
      <section class="flex flex-col gap-3" aria-label="AI agents in this room">
        <p class="opacity-75">
          These AI agents are working with the facilitator. They show as “agent” wherever the room
          lists names.
        </p>
        <ul class="flex flex-col gap-3" data-testid="agent-list">
          {#each presentAgents as agent (agent.peer)}
            <li class="flex flex-col gap-1 rounded-box bg-base-100 p-3" data-testid="agent-entry">
              <span class="flex flex-wrap items-center gap-2">
                <span class="font-semibold" data-testid="agent-entry-name">{agent.name}</span>
                <span class="badge badge-outline badge-sm" data-testid="agent-desk-badge">
                  agent
                </span>
              </span>
              {#if agent.capabilities && agent.capabilities.length > 0}
                <span class="text-xs opacity-75" data-testid="agent-capabilities">
                  Can {permissionWords(agent.capabilities)}
                </span>
              {:else}
                <span class="text-xs opacity-75" data-testid="agent-capabilities">
                  No permissions in this room yet
                </span>
              {/if}
            </li>
          {/each}
        </ul>
      </section>
    {/if}
  {:else}
    {#if agents.length === 0}
      {@render addAgent(false)}
    {/if}

    {#if knocks.length > 0}
      <Door
        {knocks}
        {engineKnock}
        {onAdmit}
        {onDeny}
        {paused}
        {started}
        headingId="agent-lobby-heading"
      />
    {/if}

    {#if agents.length === 0}
      <section class="flex flex-col gap-2" aria-labelledby="agent-empty-heading">
        <h3 id="agent-empty-heading" class="label-caps opacity-75">No agent yet</h3>
        <ol class="flex list-decimal flex-col gap-1 pl-5 leading-relaxed opacity-75">
          <li>Copy the instructions above.</li>
          <li>Paste them into your AI assistant.</li>
          <li>Let it in when it knocks at the door.</li>
        </ol>
      </section>
    {:else}
      {#each agents as agent, index (agent.name)}
        {@const entries = threads[agent.name] ?? []}
        {@const draft = drafts[agent.name] ?? ''}
        {@const removed = agent.removed === true}
        <section
          class="flex flex-col gap-3"
          aria-labelledby={`agent-thread-heading-${index}`}
          data-testid="agent-thread-section"
          data-agent={agent.name}
          data-removed={removed ? 'true' : undefined}
        >
          <div class="flex flex-col gap-1">
            <h3
              id={`agent-thread-heading-${index}`}
              class="flex flex-wrap items-center gap-2 text-base font-semibold"
            >
              <span>{agent.name}</span>
              <span class="badge badge-outline badge-sm" data-testid="agent-desk-badge">
                agent
              </span>
              {#if removed}
                <span
                  class="badge badge-warning badge-soft badge-sm"
                  data-testid="agent-removed-badge"
                >
                  Removed
                </span>
              {/if}
            </h3>
            {#if agent.capabilities && agent.capabilities.length > 0}
              <span class="text-xs opacity-75" data-testid="agent-capabilities">
                Can {permissionWords(agent.capabilities)}
              </span>
            {:else}
              <span class="text-xs opacity-75" data-testid="agent-capabilities">
                No permissions in this room yet
              </span>
            {/if}
          </div>
          <ul
            class="flex flex-col gap-2"
            data-testid="agent-thread"
            data-agent={agent.name}
            data-removed={removed ? 'true' : undefined}
          >
            {#if entries.length === 0}
              <li class="text-sm opacity-75">No instructions yet.</li>
            {/if}
            {#each entries as entry (`${entry.from}:${entry.id}`)}
              {@const mine = entry.from === 'you'}
              <li
                class="flex flex-col gap-1"
                class:items-end={mine}
                class:items-start={!mine}
                data-testid="agent-thread-entry"
                data-from={entry.from}
                data-status={mine ? (entry.status ?? 'sent') : undefined}
              >
                <p
                  class="max-w-[90%] rounded-box px-3 py-2 whitespace-pre-wrap {mine
                    ? 'bg-base-content text-base-100'
                    : 'bg-base-100'}"
                >
                  {entry.text}
                </p>
                {#if mine}
                  <span class="text-xs opacity-75">
                    {entry.status === 'read' ? 'Read' : 'Sent'}
                  </span>
                {/if}
              </li>
            {/each}
          </ul>
          <form
            class="flex flex-col gap-2"
            onsubmit={(event) => {
              event.preventDefault();
              void submit(agent.name);
            }}
          >
            <label class="flex flex-col gap-1">
              <span class="sr-only">Instruction for {agent.name}</span>
              <textarea
                class="textarea w-full"
                rows="2"
                maxlength={AGENT_TEXT_LIMIT}
                placeholder={removed
                  ? 'This agent was removed from the room.'
                  : started
                    ? 'e.g. Cluster the notes on the board into three themes'
                    : 'e.g. Propose a 60-minute string for a team retrospective'}
                value={draft}
                disabled={removed}
                oninput={(event) => setDraft(agent.name, event.currentTarget.value)}
                onkeydown={(event) => onKeydown(event, agent.name)}
                data-testid="agent-instruction-input"></textarea>
            </label>
            {#if errors[agent.name]}
              <p class="text-sm text-error" role="alert" data-testid="agent-send-error">
                {errors[agent.name]}
              </p>
            {/if}
            <button
              type="submit"
              class="btn btn-primary btn-sm btn-square self-start tip"
              disabled={removed || draft.trim() === '' || sending[agent.name] === true}
              data-testid="agent-instruction-send"
              aria-label="Send"
              data-tip="Send"
              {@attach longPressTip}
            >
              <SendHorizontal size={16} strokeWidth={1.75} aria-hidden="true" />
            </button>
          </form>
        </section>
      {/each}
      <details data-testid="agent-add-another">
        <summary class="link cursor-pointer font-semibold">Add another agent</summary>
        <div class="mt-3">{@render addAgent(true)}</div>
      </details>
    {/if}
  {/if}
</div>
