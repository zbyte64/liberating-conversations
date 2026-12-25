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
    const env = browserRoomEnvironment(data.roomId);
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
      restoreOn={controller.restoreOn}
      restored={controller.restored}
      exportStatus={controller.exportStatus}
      lobbyNotice={controller.lobbyNotice}
      builderReady={controller.builderReady}
      isHost={controller.isHost}
      name={controller.name}
      nameMissing={controller.nameMissing}
      inviteArrival={controller.inviteArrival}
      personalLinks={controller.personalLinks}
      guestLinks={controller.guestLinks}
      adoptedDraft={controller.adoptedDraft}
      agentThreads={controller.agentThreads}
      onNameChange={(value) => controller?.setName(value)}
      onChooseRole={(role) => controller?.chooseRole(role)}
      onSubmitStart={(event) => {
        void controller?.startForm(event);
      }}
      onAdmit={(peerId, capabilities) => {
        void controller?.admit(peerId, capabilities);
      }}
      onDeny={(peerId) => {
        void controller?.deny(peerId);
      }}
      onSendChat={(text) => controller?.sendChat(text)}
      onSendInstruction={(agentName, text) =>
        controller?.sendInstruction(agentName, text) ?? Promise.resolve(null)}
      onStartSession={(seed) => controller?.startSession(seed)}
      onInviteMember={(memberName, secret) => controller?.inviteMember(memberName, secret)}
      onInviteGuest={(memberName, artifactId, readBack) =>
        controller?.inviteGuest(memberName, artifactId, readBack)}
      onDecideProposal={(decision, proposalId) => controller?.decideProposal(decision, proposalId)}
      onKeepCopy={(on) => controller?.setKeepCopy(on)}
      onSaveHistory={() => {
        void controller?.saveHistory();
      }}
      onSavingAllowed={(allowed) => controller?.setSavingAllowed(allowed)}
    />
  {/if}
{/if}
