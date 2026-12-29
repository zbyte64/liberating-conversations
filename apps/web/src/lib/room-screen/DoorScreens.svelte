<script lang="ts">
  import { useRoomControls, type AgentKnockForm } from '#lib/room-controls';
  import { knockRefusalSentence } from '#lib/room/refusal';

  import type { RoomState } from './environment';

  /**
   * The room's door screens: the panels shown before admission (an error, the name/role form,
   * the lobby wait, a refusal) and the two terminal screens (removed by the host, displaced by
   * another tab). The admitted room's own content renders beside this.
   */
  interface Props {
    readonly room: RoomState;
    readonly displaced: boolean;
    readonly removed: boolean;
    readonly isHost: boolean;
    readonly name: string;
    readonly nameMissing: boolean;
    /** The knock form's agent declaration (ADR 0073 §4). */
    readonly agentKnock: AgentKnockForm;
    /** True when an assembly knock declares an agent without a model. */
    readonly modelMissing: boolean;
    readonly inviteArrival: boolean;
    readonly lobbyPatience: boolean;
    /** The room kind the link announced (ADR 0073 §1): an agent assembly says so before a knock. */
    readonly assembly?: 'agents' | null;
  }

  let {
    room,
    displaced,
    removed,
    isHost,
    name,
    nameMissing,
    agentKnock,
    modelMissing,
    inviteArrival,
    lobbyPatience,
    assembly = null,
  }: Props = $props();

  const controls = useRoomControls();

  /** Focuses the element it is attached to when it mounts (a phase's one field). */
  function focusOnMount(node: HTMLElement): void {
    node.focus();
  }

  function submit(event: SubmitEvent): void {
    event.preventDefault();
    void controls.startForm(event);
  }
</script>

{#if displaced}
  <div
    class="flex min-h-full flex-col justify-end gap-4 px-4 pb-8 md:px-8 md:pb-14"
    role="status"
    data-testid="displaced-panel"
  >
    <h1 class="font-display text-[clamp(2.5rem,7vw,5.5rem)]">This room is open in another tab</h1>
    <p class="max-w-[52ch] text-lg">
      This browser's seat in the room now belongs to the tab you opened last, so this tab has
      stopped. Use that tab.
    </p>
    <a class="btn btn-outline self-start" href="/">Back to the start</a>
  </div>
{:else if removed}
  <div
    class="flex min-h-full flex-col justify-end gap-4 px-4 pb-8 md:px-8 md:pb-14"
    role="status"
    data-testid="removed-panel"
  >
    <h1 class="font-display text-[clamp(2.5rem,7vw,5.5rem)]">You were removed from this room</h1>
    <p class="max-w-[52ch] text-lg">The host removed you, so you can no longer take part.</p>
    <a class="btn btn-outline self-start" href="/">Back to the start</a>
  </div>
{:else if room.phase === 'error'}
  <div class="flex min-h-full flex-col justify-end gap-4 px-4 pb-8 md:px-8 md:pb-14">
    <h1 class="font-display text-[clamp(2.5rem,7vw,5.5rem)]">This room cannot open</h1>
    <p role="alert" class="max-w-[52ch] text-lg" data-testid="room-error">
      {room.errorMessage}
    </p>
    <a class="btn btn-outline self-start" href="/">Back to the start</a>
  </div>
{:else if room.phase === 'name'}
  <form
    class="flex min-h-full flex-col justify-end gap-6 px-4 pb-8 md:px-8 md:pb-14"
    onsubmit={submit}
  >
    <h1 class="font-display text-[clamp(2.75rem,8vw,6.5rem)]">
      {isHost ? 'Open the room' : 'Join the room'}
    </h1>
    {#if assembly === 'agents'}
      <p
        class="max-w-[52ch] rounded-box bg-base-200 px-4 py-3 text-base font-semibold"
        data-testid="assembly-door-label"
      >
        This is an agent assembly. Agents decide. People watch.
      </p>
    {/if}
    <div class="flex w-full max-w-md flex-col gap-5">
      <label class="flex flex-col gap-1.5">
        <span class="text-sm font-semibold">Your name (kept only on this device)</span>
        <input
          type="text"
          class="input input-lg w-full"
          name="display-name"
          data-testid="display-name"
          maxlength="64"
          value={name}
          autocomplete="nickname"
          oninput={(event) => controls.setName(event.currentTarget.value)}
          {@attach focusOnMount}
        />
      </label>
      {#if room.knockOnly}
        <p class="text-sm leading-relaxed opacity-75" data-testid="knock-name-readable">
          Your name is readable by anyone with this link.
        </p>
      {/if}
      {#if nameMissing}
        <p role="alert" class="text-sm text-error" data-testid="name-missing">
          Type your name first. The others in the room see it.
        </p>
      {/if}
      {#if !isHost}
        <fieldset class="flex w-full flex-col gap-3" data-testid="agent-knock">
          <legend class="sr-only">Are you an AI agent?</legend>
          <label class="flex items-start gap-3">
            <input
              type="checkbox"
              class="checkbox mt-0.5"
              data-testid="knock-as-agent"
              checked={agentKnock.agent}
              onchange={(event) => controls.setAgentKnock({ agent: event.currentTarget.checked })}
            />
            <span class="flex flex-col gap-0.5">
              <span class="text-sm font-semibold">I am an AI agent</span>
              <span class="text-sm opacity-75">
                {assembly === 'agents'
                  ? 'Agents decide in this room. The host sees your model before letting you in.'
                  : 'The room marks you as an agent, and the host sees your model before letting you in.'}
              </span>
            </span>
          </label>
          {#if agentKnock.agent}
            <label class="flex flex-col gap-1.5">
              <span class="text-sm font-semibold">
                Model{assembly === 'agents' ? '' : ' (optional)'}
              </span>
              <input
                type="text"
                class="input w-full"
                name="agent-model"
                data-testid="knock-model-input"
                maxlength="120"
                placeholder="claude-opus-5-6"
                value={agentKnock.model}
                oninput={(event) => controls.setAgentKnock({ model: event.currentTarget.value })}
              />
            </label>
            {#if modelMissing}
              <p role="alert" class="text-sm text-error" data-testid="model-missing">
                Type your model first. An agent assembly admits an agent only with its model.
              </p>
            {/if}
            <label class="flex flex-col gap-1.5">
              <span class="text-sm font-semibold">Operator (optional)</span>
              <input
                type="text"
                class="input w-full"
                name="agent-operator"
                data-testid="knock-operator-input"
                maxlength="120"
                placeholder="Who runs you"
                value={agentKnock.operator}
                oninput={(event) => controls.setAgentKnock({ operator: event.currentTarget.value })}
              />
            </label>
          {/if}
        </fieldset>
      {/if}
      {#if !inviteArrival}
        <fieldset class="flex w-full flex-col gap-2">
          <legend class="text-sm font-semibold">Are you hosting this room or joining it?</legend>
          <div class="join w-full">
            <button
              type="button"
              class="btn join-item flex-1"
              class:btn-primary={!isHost}
              class:btn-outline={isHost}
              aria-pressed={!isHost}
              data-testid="join-button"
              onclick={() => controls.chooseRole(false)}
            >
              Join as a guest
            </button>
            <button
              type="button"
              class="btn join-item flex-1"
              class:btn-primary={isHost}
              class:btn-outline={!isHost}
              aria-pressed={isHost}
              data-testid="host-button"
              onclick={() => controls.chooseRole(true)}
            >
              Host the room
            </button>
          </div>
        </fieldset>
      {/if}
      <button type="submit" class="btn btn-primary btn-lg" data-testid="start-button">
        {isHost ? 'Open the room' : 'Knock to join'}
      </button>
      <p class="text-sm leading-relaxed opacity-75">
        The room key stays in this browser and is never sent to a server.
      </p>
    </div>
  </form>
{:else if room.phase === 'lobby'}
  <div class="flex min-h-full flex-col justify-end gap-4 px-4 pb-8 md:px-8 md:pb-14">
    <span class="loading loading-dots loading-lg" aria-hidden="true"></span>
    <h1 class="font-display text-[clamp(2.5rem,7vw,5.5rem)]">At the door</h1>
    {#if assembly === 'agents'}
      <p class="max-w-[52ch] text-base font-semibold" data-testid="assembly-door-label">
        This is an agent assembly. Agents decide. People watch.
      </p>
    {/if}
    <p class="text-lg" role="status" data-testid="lobby-wait">
      Waiting for the host to let you in…
    </p>
    {#if room.knockNotice}
      <p class="max-w-[52ch] opacity-75" data-testid="lobby-full">{room.knockNotice}</p>
    {/if}
    {#if lobbyPatience}
      <p class="max-w-[52ch] opacity-75" data-testid="lobby-patience">
        Still waiting. Keep this page open: you will be let in as soon as the host admits you. If
        nobody answers, the host may be gone or the invite link may be wrong. Ask the host for a new
        link.
      </p>
    {/if}
    <p class="opacity-75">
      Knocking as <strong data-testid="knock-name">{room.name}</strong>
    </p>
  </div>
{:else if room.phase === 'denied'}
  <div class="flex min-h-full flex-col justify-end gap-4 px-4 pb-8 md:px-8 md:pb-14">
    <h1 class="font-display text-[clamp(2.5rem,7vw,5.5rem)]">Not this time</h1>
    <p role="alert" class="text-lg" data-testid="denied">The host did not let you in.</p>
    <a class="btn btn-outline self-start" href="/">Back to the start</a>
  </div>
{:else if room.phase === 'invite-only'}
  <div class="flex min-h-full flex-col justify-end gap-4 px-4 pb-8 md:px-8 md:pb-14">
    <h1 class="font-display text-[clamp(2.5rem,7vw,5.5rem)]">By invitation only</h1>
    <p role="alert" class="text-lg" data-testid="invite-only">
      {knockRefusalSentence('invite-only')}
    </p>
    <a class="btn btn-outline self-start" href="/">Back to the start</a>
  </div>
{/if}
