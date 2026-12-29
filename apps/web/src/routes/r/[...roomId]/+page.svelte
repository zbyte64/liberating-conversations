<script lang="ts">
  import { onMount } from 'svelte';

  import { roomSessionFor } from '#lib/room-client';
  import { browserRoomEnvironment } from '#lib/room-screen/browser-environment';
  import { systemClock } from '#lib/room-screen/clock';
  import type { RoomEnvironment } from '#lib/room-screen/environment';
  import GuestArrival from '#lib/room-screen/GuestArrival.svelte';
  import { RoomController } from '#lib/room-screen/RoomController.svelte';
  import RoomScreen from '#lib/room-screen/RoomScreen.svelte';

  let { data } = $props();

  let environment = $state.raw<RoomEnvironment | null>(null);
  let controller = $state.raw<RoomController | null>(null);

  onMount(() => {
    const env = browserRoomEnvironment(data.roomId, {
      turnstileSiteKey: data.turnstileSiteKey,
    });
    environment = env;
    if (env.guestSecret !== null) return;
    const created = new RoomController({
      environment: env,
      clock: systemClock(),
      sessionFactory: (setup, options) => roomSessionFor(setup, options),
    });
    controller = created;
    void created.start();
    return () => {
      created.destroy();
      controller = null;
    };
  });
</script>

{#if environment}
  {#if environment.guestSecret !== null}
    <GuestArrival {environment} guestSecret={environment.guestSecret} />
  {:else if controller}
    <RoomScreen
      view={controller.flowView}
      room={controller.room}
      actions={controller.actions}
      controls={controller}
      clock={controller.clock}
      {environment}
      sessionState={controller.sessionState}
      exportEvents={() => controller?.events ?? []}
      roles={controller.roles}
      degradation={controller.degradation}
      ownerAway={controller.ownerAway}
      displaced={controller.displaced}
      removed={controller.removed}
      rejoinClaimed={controller.rejoinClaimed}
      isHost={controller.isHost}
      name={controller.name}
      nameMissing={controller.nameMissing}
      agentKnock={controller.agentKnock}
      modelMissing={controller.modelMissing}
      inviteArrival={controller.inviteArrival}
      agentThreads={controller.agentThreads}
    />
  {/if}
{/if}
