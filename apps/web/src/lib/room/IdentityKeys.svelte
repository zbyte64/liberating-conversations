<script lang="ts">
  import {
    browserPasskeyAdapter,
    exportGroupIdentity,
    groupIdentityKindLabel,
    importGroupIdentity,
    indexedDbGroupSeedStore,
    loadDeviceGroupIdentity,
    passkeyGroupIdentity,
    resolveGroupIdentity,
    type GroupIdentity,
  } from '#lib/group-identity';

  /**
   * The per-group key this browser holds (ADR 0069 §1). It states which kind of identity is
   * in use, shows the short fingerprint, and keeps the device-key fallback exportable and
   * importable with a passphrase. No server is involved in any step here.
   */
  interface Props {
    readonly groupId: string;
  }

  let { groupId }: Props = $props();

  const store = $derived(
    indexedDbGroupSeedStore(typeof indexedDB !== 'undefined' ? indexedDB : undefined),
  );
  let current = $state<GroupIdentity | null>(null);
  let passphrase = $state('');
  let importPassphrase = $state('');
  let message = $state('');
  let busy = $state(false);

  $effect(() => {
    const id = groupId;
    if (id === '') return;
    let cancelled = false;
    void loadDeviceGroupIdentity(id, store).then((found) => {
      if (!cancelled && found !== null && current === null) current = found;
    });
    return () => {
      cancelled = true;
    };
  });

  async function usePasskey(): Promise<void> {
    busy = true;
    message = '';
    try {
      const found = await passkeyGroupIdentity(groupId, browserPasskeyAdapter());
      if (found === null) {
        message = 'This browser has no passkey PRF result; use the device key instead.';
      } else {
        current = found;
      }
    } catch {
      message = 'The passkey could not be used; the device key works here too.';
    } finally {
      busy = false;
    }
  }

  async function useDevice(): Promise<void> {
    busy = true;
    message = '';
    try {
      current = await resolveGroupIdentity({ groupId, store, prefer: 'device' });
    } finally {
      busy = false;
    }
  }

  async function exportIdentity(): Promise<void> {
    if (current === null || passphrase === '') return;
    message = '';
    try {
      const file = await exportGroupIdentity(current.identity, passphrase);
      const blob = new Blob([JSON.stringify(file, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `libcon-identity-${groupId}.json`;
      link.click();
      URL.revokeObjectURL(url);
      passphrase = '';
      message = 'Identity exported. Keep the file and its passphrase private.';
    } catch {
      message = 'The identity could not be exported. Check the passphrase.';
    }
  }

  async function importIdentityFile(event: Event): Promise<void> {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (file === undefined || importPassphrase === '') return;
    message = '';
    busy = true;
    try {
      const parsed: unknown = JSON.parse(await file.text());
      current = await importGroupIdentity({
        groupId,
        store,
        file: parsed,
        passphrase: importPassphrase,
      });
      importPassphrase = '';
      message = 'Identity imported for this group.';
    } catch {
      message = 'That file or passphrase did not open an identity.';
    } finally {
      busy = false;
      input.value = '';
    }
  }
</script>

<section
  class="flex flex-col gap-2"
  aria-labelledby="you-identity-key-heading"
  data-testid="identity-keys"
>
  <h3 id="you-identity-key-heading" class="label-caps opacity-75">Group key</h3>
  {#if current !== null}
    <p class="text-sm" data-testid="identity-kind">{groupIdentityKindLabel(current.kind)}</p>
    <p class="text-xs opacity-75" data-testid="identity-fingerprint">
      Fingerprint <code class="font-mono">{current.fingerprint}</code>
    </p>
    <p class="text-xs break-all opacity-75" data-testid="identity-did">{current.identity.did}</p>
  {:else}
    <p class="text-sm opacity-75" data-testid="identity-kind">
      No group key is loaded on this device yet. A passkey or a device key can hold one.
    </p>
  {/if}
  <div class="flex flex-wrap gap-2">
    <button
      type="button"
      class="btn btn-outline btn-sm"
      disabled={busy}
      data-testid="identity-use-passkey"
      onclick={() => void usePasskey()}
    >
      Use a passkey
    </button>
    <button
      type="button"
      class="btn btn-outline btn-sm"
      disabled={busy}
      data-testid="identity-use-device"
      onclick={() => void useDevice()}
    >
      Use a device key
    </button>
  </div>
  {#if current?.kind === 'device'}
    <div class="flex flex-col gap-2" data-testid="identity-device-actions">
      <label class="flex flex-col gap-1 text-sm">
        <span>Passphrase to export</span>
        <input
          type="password"
          class="input input-sm"
          bind:value={passphrase}
          data-testid="identity-export-passphrase"
          autocomplete="off"
        />
      </label>
      <button
        type="button"
        class="btn btn-outline btn-sm self-start"
        disabled={passphrase === ''}
        data-testid="identity-export"
        onclick={() => void exportIdentity()}
      >
        Export identity
      </button>
      <label class="flex flex-col gap-1 text-sm">
        <span>Import identity file and passphrase</span>
        <input
          type="file"
          class="file-input file-input-sm"
          accept="application/json"
          data-testid="identity-import-file"
          onchange={(event) => void importIdentityFile(event)}
        />
        <input
          type="password"
          class="input input-sm"
          bind:value={importPassphrase}
          data-testid="identity-import-passphrase"
          autocomplete="off"
        />
      </label>
    </div>
  {/if}
  {#if message !== ''}
    <p class="text-xs" role="status" data-testid="identity-message">{message}</p>
  {/if}
</section>
