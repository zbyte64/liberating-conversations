<script lang="ts">
  // The in-room listing panel (ADR 0072 §5): members see exactly the entry that was published
  // (the server's listing object), its last refresh, the Turnstile check when a first publish
  // needs one, and the plain note that the operator can read these fields.
  import TurnstileWidget from '#lib/catalogue/TurnstileWidget.svelte';
  import type { CataloguePublisherSnapshot } from '#lib/catalogue/publisher';

  interface Props {
    readonly snapshot: CataloguePublisherSnapshot;
    readonly siteKey: string;
    readonly onToken: (token: string | null) => void;
  }

  let { snapshot, siteKey, onToken }: Props = $props();

  const listing = $derived(snapshot.listing);
  const visibility = $derived(snapshot.visibility);
  const refreshLabel = $derived(
    listing === null ? '' : new Date(listing.refreshedAt).toLocaleString(),
  );
  const joinLabel = $derived(
    listing === null
      ? ''
      : listing.joinRule === 'knock'
        ? 'Anyone with the link may ask to join'
        : 'Invitation only',
  );

  const ERROR_TEXT: Readonly<Record<string, string>> = {
    'name-length': 'The charter name is longer than 60 characters.',
    'aim-length': 'The charter aim is longer than 280 characters.',
    'url-or-email': 'The charter name or aim contains a URL or email address.',
    'word-list': 'The operator’s word list refuses the charter name or aim.',
    catalogue_full: 'The catalogue is full right now; try again later.',
    turnstile_required: 'Verification is needed again to publish this listing.',
    turnstile_failed: 'Verification failed. Complete the check and try again.',
    blocked: 'The operator has blocked this group’s catalogue key.',
  };
  const errorText = $derived(
    snapshot.error === '' ? '' : (ERROR_TEXT[snapshot.error] ?? snapshot.error),
  );
</script>

<section
  class="flex flex-col gap-3"
  aria-labelledby="catalogue-panel-heading"
  data-testid="catalogue-panel"
>
  <h2 id="catalogue-panel-heading" class="label-caps opacity-75">Public listing</h2>

  {#if visibility === 'hidden'}
    <p class="text-sm opacity-75" data-testid="catalogue-hidden">
      Hidden: this group is not in the public catalogue.
    </p>
  {:else if visibility === null}
    <p class="text-sm opacity-75" data-testid="catalogue-no-decision">
      This group has not agreed whether to list itself publicly.
    </p>
  {:else if listing !== null}
    <div
      class="flex flex-col gap-2 rounded-box bg-base-200 p-3 text-sm"
      data-testid="catalogue-entry"
    >
      <p class="font-semibold" data-testid="catalogue-entry-name">{listing.name}</p>
      <p data-testid="catalogue-entry-aim">{listing.aim}</p>
      <p class="text-xs opacity-75">
        <span data-testid="catalogue-entry-languages">{listing.languages.join(', ')}</span>
        ·
        <span data-testid="catalogue-entry-members">
          {listing.members} of {listing.cap} members
        </span>
        · <span data-testid="catalogue-entry-online">{listing.online} online</span>
      </p>
      <p class="text-xs opacity-75" data-testid="catalogue-entry-join">{joinLabel}</p>
      {#if listing.assembly}
        <p class="text-xs font-semibold" data-testid="catalogue-entry-assembly">
          Agent assembly — listed with its label, never ranked with people’s rooms.
        </p>
      {/if}
      <p
        class="text-xs opacity-75"
        data-testid="catalogue-entry-refreshed"
        data-refreshed-at={listing.refreshedAt}
      >
        Last refreshed {refreshLabel}
      </p>
    </div>
    <p class="text-xs opacity-75" data-testid="catalogue-operators-note">
      The operator can read these fields while the group is listed and someone is online: its name,
      aim, languages, member count, size, join rule and who is online. Nothing else from the room is
      published.
    </p>
  {:else if snapshot.elected}
    <p class="text-sm opacity-75" data-testid="catalogue-publishing">
      Listed publicly. This browser will publish the entry as soon as it is verified below.
    </p>
  {:else}
    <p class="text-sm opacity-75" data-testid="catalogue-other-publisher">
      Listed publicly. The first present member’s browser publishes and refreshes the entry every
      minute while someone is online.
    </p>
  {/if}

  {#if visibility === 'listed' && snapshot.needsToken && snapshot.elected}
    <div class="flex flex-col gap-2" data-testid="catalogue-first-publish">
      <p class="text-sm">Verify once to publish this group’s first listing.</p>
      <TurnstileWidget {siteKey} {onToken} testId="catalogue-turnstile" />
    </div>
  {/if}

  {#if errorText !== ''}
    <p class="text-sm text-error" role="alert" data-testid="catalogue-error">{errorText}</p>
  {/if}
</section>
