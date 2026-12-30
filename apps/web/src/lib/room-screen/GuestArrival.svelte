<script lang="ts">
  import { onMount } from 'svelte';
  import type { CardSource, GuestView, ScoreValue } from '@libcon/engine';
  import { seatHash } from '@libcon/engine';

  import { GuestSession, type GuestRefusal } from '#lib/guest-session';
  import { roomSessionFor } from '#lib/room-client';
  import GuestPage from '#lib/room/GuestPage.svelte';

  import type { RoomEnvironment } from './environment.js';

  /**
   * A guest link's whole page (ADR 0047): a minimal one-artifact respondent that never loads
   * the room UI or its state. It opens its own guest session, knocks with the link's seat and
   * answers through the flow channel.
   */
  interface Props {
    readonly environment: RoomEnvironment;
    readonly guestSecret: string;
  }

  let { environment, guestSecret }: Props = $props();

  let guestSession = $state<GuestSession | null>(null);
  let guestView = $state<GuestView | null>(null);
  let guestRefusal = $state<GuestRefusal | null>(null);
  let guestError = $state('');
  let guestLoading = $state(true);
  let guestKnockTimer: ReturnType<typeof setInterval> | null = null;
  let guestTeardown: (() => void) | null = null;

  function guestScore(
    artifactId: string,
    target: {
      readonly noteId?: string;
      readonly criterion?: string;
      readonly question?: string;
      readonly value: ScoreValue;
    },
  ): void {
    guestSession?.command({ type: 'score', artifactId, ...target });
  }

  function guestChoose(artifactId: string, noteId: string, option: string | null): void {
    guestSession?.command({ type: 'choose', artifactId, noteId, option });
  }

  function guestPostNote(
    artifactId: string,
    text: string,
    zone?: string,
    source?: CardSource,
  ): void {
    guestSession?.command({
      type: 'postNote',
      artifactId,
      text,
      ...(zone !== undefined ? { zone } : {}),
      ...(source !== undefined ? { source } : {}),
    });
  }

  function guestEditNote(artifactId: string, noteId: string, text: string): void {
    guestSession?.command({ type: 'editNote', artifactId, noteId, text });
  }

  function guestDeleteNote(artifactId: string, noteId: string): void {
    guestSession?.command({ type: 'deleteNote', artifactId, noteId });
  }

  onMount(() => {
    const env = environment;
    env.rememberGuestSecret(guestSecret);
    env.stripSecrets();
    const setup = { roomId: env.roomId, relayUrl: env.signalingUrl };
    const created = roomSessionFor(setup, {
      name: 'Guest',
      participantKind: 'guest',
    });
    const client = new GuestSession({
      seat: seatHash(guestSecret),
      secret: guestSecret,
      name: 'Guest',
    });
    guestSession = client;
    const stopClient = client.onChange((next, refusal) => {
      guestView = next;
      guestRefusal = refusal;
      guestLoading = false;
      if (next !== null && guestKnockTimer !== null) {
        clearInterval(guestKnockTimer);
        guestKnockTimer = null;
      }
    });
    const stopApp = created.onApp((_from, topic, payload) => client.receive(topic, payload));
    let attached = false;
    let knockAttempts = 0;
    const stop = created.onChange((next) => {
      if (next.phase === 'error') {
        guestError = next.errorMessage;
        guestLoading = false;
      }
      if (next.phase === 'admitted' && !attached) {
        attached = true;
        const transport = created.transport;
        const send = transport?.app;
        if (send !== undefined && transport !== null) {
          client.attach(
            { app: (topic, payload) => send.call(transport, topic, payload) },
            next.ownPeerId,
          );
        }
        client.claim();
        client.resync();
        clearInterval(guestKnockTimer ?? undefined);
        guestKnockTimer = setInterval(() => {
          knockAttempts += 1;
          if (guestView !== null || knockAttempts > 10) {
            clearInterval(guestKnockTimer ?? undefined);
            guestKnockTimer = null;
            return;
          }
          client.claim();
          client.resync();
        }, 1_000);
      }
    });
    guestTeardown = () => {
      stop();
      stopApp();
      stopClient();
      created.close();
      clearInterval(guestKnockTimer ?? undefined);
      guestKnockTimer = null;
      guestSession = null;
    };
    void created.start(false, seatHash(guestSecret));
    return () => {
      guestTeardown?.();
      guestTeardown = null;
    };
  });
</script>

<svelte:head>
  <title>Room {environment.roomId} — Liberating Conversations</title>
</svelte:head>

<GuestPage
  view={guestView}
  refusal={guestRefusal}
  error={guestError}
  loading={guestLoading}
  onConsent={() => guestSession?.command({ type: 'giveConsent' })}
  onScore={guestScore}
  onChoose={guestChoose}
  onPostNote={guestPostNote}
  onEditNote={guestEditNote}
  onDeleteNote={guestDeleteNote}
/>
