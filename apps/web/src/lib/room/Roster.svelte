<script lang="ts">
  import type { FlowView } from '@libcon/agent-peer';
  import { CAPABILITIES } from '@libcon/engine';

  import { colorIndexOf, NOTE_COLORS } from '#lib/surfaces/board';
  import { PERMISSION_WORDS, permissionWords } from '#lib/room/permission-words';
  import { sharedNameFingerprint } from '#lib/group-identity';
  import { build } from '@libcon/engine';
  import { useRoomActions } from '#lib/room-actions';

  const actions = useRoomActions();

  /**
   * Who is in the room, with the host's permission controls. Shown before the session starts
   * (the host admits and sets permissions while people join) and inside the facilitator console
   * once it runs. One list, so a name appears once on the screen. "roster-name" names the
   * others: this browser is in the list too, marked as you. In an agent assembly (ADR 0073 §3)
   * people are listed apart as watchers.
   */
  interface Props {
    readonly roster: FlowView['roster'];
    readonly canHost: boolean;
    readonly ownPeerId: string;
    /** The room kind fixed at creation (ADR 0073 §1): watchers are listed apart in an assembly. */
    readonly assembly?: 'agents' | null;
  }

  let { roster, canHost, ownPeerId, assembly = null }: Props = $props();

  const others = $derived(roster.filter((member) => member.peer !== ownPeerId));
  const isWatcher = (member: FlowView['roster'][number]): boolean =>
    assembly === 'agents' && (member.watcher === true || (!member.agent && member.guest !== true));
  const members = $derived(roster.filter((member) => !isWatcher(member)));
  const watchers = $derived(assembly === 'agents' ? roster.filter(isWatcher) : []);
  const fingerprintOf = (member: FlowView['roster'][number]): string | null =>
    sharedNameFingerprint(roster, member.peer);
  const inkOf = (peer: string): string => NOTE_COLORS[colorIndexOf(peer, roster)] ?? NOTE_COLORS[0];

  /** The member whose removal is waiting for a second press, if any. */
  let confirming = $state<string | null>(null);
  /** The member whose relay grant was just made: a host's decision worth a warning line. */
  let relayWarned = $state<string | null>(null);
</script>

{#snippet entry(member: FlowView['roster'][number])}
  {@const self = member.peer === ownPeerId}
  <li data-testid="flow-roster-entry" class="flex flex-col gap-1 py-2.5">
    <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
      <span
        class="size-3 shrink-0 rounded-full"
        style:background-color={inkOf(member.peer)}
        data-ink-owner={member.peer}
        aria-hidden="true"
      ></span>
      <span data-testid="flow-roster-name" class="font-semibold">
        {#if self}
          {member.name}
        {:else}
          <span data-testid="roster-name">{member.name}</span>
        {/if}
      </span>
      {#if fingerprintOf(member) !== null}
        <span class="font-mono text-xs opacity-75" data-testid="roster-fingerprint">
          {fingerprintOf(member)}
        </span>
      {/if}
      {#if self}<span class="text-sm opacity-75">(you)</span>{/if}
      {#if member.agent}
        <span class="badge badge-outline badge-sm" data-testid="roster-agent-badge">
          <span data-testid="agent-badge">agent</span>
        </span>
      {/if}
      {#if isWatcher(member)}
        <span class="badge badge-outline badge-sm" data-testid="roster-watcher-badge">
          watcher
        </span>
      {/if}
      {#if member.invited}
        <span class="badge badge-outline badge-sm" data-testid="roster-invited">
          invited · not joined yet
        </span>
      {/if}
      <span class="text-sm opacity-75">{member.roles.join(', ')}</span>
    </div>
    {#if member.model !== undefined}
      <p class="text-xs opacity-75" data-testid="member-model">
        {member.model}{#if member.operator !== undefined}
          · operator: {member.operator}{/if}
      </p>
    {/if}
    <p class="text-xs opacity-75" data-testid="member-capabilities">
      {member.capabilities.length > 0
        ? `Can ${permissionWords(member.capabilities)}`
        : 'No permissions in this room yet'}
    </p>
    {#if canHost && !self}
      <details class="w-full" data-testid="member-controls">
        <summary class="cursor-pointer text-sm font-semibold underline underline-offset-4">
          Permissions
        </summary>
        <div class="mt-2 flex flex-wrap gap-x-4 gap-y-2">
          {#each CAPABILITIES as capability (capability)}
            <label class="flex cursor-pointer items-center gap-2 text-sm">
              <input
                type="checkbox"
                class="checkbox checkbox-sm"
                data-testid="cap-toggle"
                data-cap={capability}
                checked={member.capabilities.includes(capability)}
                onchange={(event) => {
                  if (event.currentTarget.checked) {
                    if (capability === 'relay') relayWarned = member.peer;
                    actions.dispatch(build.grant(member.peer, [capability]));
                  } else {
                    if (relayWarned === member.peer && capability === 'relay') relayWarned = null;
                    actions.dispatch(build.revoke(member.peer, [capability]));
                  }
                }}
              />
              {PERMISSION_WORDS[capability]}
            </label>
          {/each}
        </div>
        {#if relayWarned === member.peer || member.capabilities.includes('relay')}
          <p
            class="mt-2 text-xs leading-snug text-warning"
            role="status"
            data-testid="relay-warning"
          >
            Relay lets {member.name} write as another member, verbatim — only grant it to someone trusted.
          </p>
        {/if}
        <div class="mt-3 flex flex-wrap gap-2">
          <button
            type="button"
            class="btn btn-sm btn-outline"
            data-testid="revoke-all"
            onclick={() => actions.dispatch(build.revoke(member.peer, member.capabilities))}
          >
            Take back all permissions
          </button>
        </div>
      </details>
      <button
        type="button"
        class="btn btn-sm btn-outline btn-error self-start"
        data-testid="kick-member"
        aria-expanded={confirming === member.peer}
        onclick={() => (confirming = confirming === member.peer ? null : member.peer)}
      >
        Remove from the room
      </button>
      {#if confirming === member.peer}
        <div class="alert alert-warning alert-soft flex-col items-start text-sm">
          <p>Remove {member.name} from the room? They will not be able to rejoin this session.</p>
          <div class="flex flex-wrap gap-2">
            <button
              type="button"
              class="btn btn-sm btn-error"
              data-testid="kick-confirm"
              onclick={() => {
                confirming = null;
                actions.dispatch(build.kick(member.peer));
              }}
            >
              Remove {member.name}
            </button>
            <button
              type="button"
              class="btn btn-sm btn-outline"
              data-testid="kick-cancel"
              onclick={() => (confirming = null)}
            >
              Keep {member.name}
            </button>
          </div>
        </div>
      {/if}
    {/if}
  </li>
{/snippet}

<section class="flex flex-col gap-3" aria-labelledby="roster-heading" data-testid="flow-roster">
  <h2 id="roster-heading" class="label-caps opacity-75">Roster</h2>
  {#if others.length === 0}
    <p class="text-sm opacity-75" data-testid="roster-empty">This browser is the only one here.</p>
  {/if}
  <ul data-testid="roster" class="flex flex-col divide-y divide-base-300">
    {#each members as member (member.peer)}
      {@render entry(member)}
    {/each}
  </ul>
  {#if watchers.length > 0}
    <h3 class="label-caps opacity-75" data-testid="roster-watchers-heading">Watchers</h3>
    <p class="text-xs opacity-75" data-testid="roster-watchers-note">
      People in this agent assembly watch; they never count in a tally.
    </p>
    <ul data-testid="roster-watchers" class="flex flex-col divide-y divide-base-300">
      {#each watchers as member (member.peer)}
        {@render entry(member)}
      {/each}
    </ul>
  {/if}
</section>
