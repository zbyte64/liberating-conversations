<script lang="ts">
  import { validateKnockReturnUrl } from '#lib/catalogue/groups';
  import TurnstileWidget from '#lib/catalogue/TurnstileWidget.svelte';
  import PageShell from '#lib/ui/PageShell.svelte';
  import type { PageData } from './$types';

  let { data }: { data: PageData } = $props();

  type Pending = { readonly kind: 'join' | 'report'; readonly id: string };

  let pending = $state<Pending | null>(null);
  let busy = $state(false);
  let actionError = $state<{ readonly id: string; readonly message: string } | null>(null);
  let reported = $state<Readonly<Record<string, string>>>({});

  const pageLabel = $derived(
    `${data.total} ${data.total === 1 ? 'group' : 'groups'}${data.language === '' ? '' : ` in ${data.language}`}`,
  );

  function hrefForPage(pageNumber: number): string {
    const language = data.language === '' ? '' : `language=${encodeURIComponent(data.language)}&`;
    return `/groups?${language}page=${pageNumber}`;
  }

  function errorMessage(code: unknown, kind: 'join' | 'report'): string {
    switch (code) {
      case 'turnstile_required':
      case 'turnstile_failed':
        return 'Verification failed. Complete the check and try again.';
      case 'not_found':
        return 'This listing is no longer in the catalogue.';
      case 'no_knock_link':
        return 'This group does not take knocks from the catalogue.';
      case 'catalogue_unavailable':
        return 'The catalogue is not available right now.';
      default:
        return kind === 'join'
          ? 'Could not get the group’s join link. Try again later.'
          : 'Could not send the report. Try again later.';
    }
  }

  function startAction(kind: 'join' | 'report', id: string): void {
    if (busy) return;
    actionError = null;
    pending = { kind, id };
  }

  async function finishAction(action: Pending, token: string): Promise<void> {
    if (busy || pending === null) return;
    busy = true;
    actionError = null;
    const endpoint =
      action.kind === 'join'
        ? `/catalogue/${encodeURIComponent(action.id)}/knock`
        : `/catalogue/${encodeURIComponent(action.id)}/report`;
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ turnstileToken: token }),
      });
      const body = (await response.json().catch(() => null)) as {
        readonly ok?: unknown;
        readonly url?: unknown;
        readonly error?: unknown;
      } | null;
      if (!response.ok || body?.ok !== true) {
        actionError = { id: action.id, message: errorMessage(body?.error, action.kind) };
        pending = null;
        busy = false;
        return;
      }
      if (action.kind === 'join') {
        const raw = typeof body.url === 'string' ? body.url : '';
        if (raw === '') {
          actionError = { id: action.id, message: 'The catalogue did not return a join link.' };
          pending = null;
          busy = false;
          return;
        }
        const url = validateKnockReturnUrl(raw, window.location.origin);
        if (url === null) {
          actionError = {
            id: action.id,
            message: 'The catalogue returned a join link that cannot be opened safely.',
          };
          pending = null;
          busy = false;
          return;
        }
        window.location.assign(url);
        return;
      }
      reported = { ...reported, [action.id]: 'Report submitted. Thank you.' };
      pending = null;
      busy = false;
    } catch {
      actionError = { id: action.id, message: errorMessage(null, action.kind) };
      pending = null;
      busy = false;
    }
  }

  function onToken(token: string | null): void {
    if (token === null || pending === null || busy) return;
    void finishAction(pending, token);
  }
</script>

<svelte:head>
  <title>Groups — Liberating Conversations</title>
</svelte:head>

<PageShell>
  <article class="flex flex-col gap-5">
    <header class="flex flex-col gap-2">
      <h1 class="font-display text-5xl md:text-6xl">Groups</h1>
      <p class="text-base-content/75">
        Listed working groups that have agreed to be seen. Each listing shows only what its group
        agreed to publish, while a member is online.
      </p>
    </header>

    {#if data.disabled}
      <p class="text-[1.125rem] leading-7" data-testid="groups-disabled">
        The public catalogue is switched off on this instance. Group links still work; ask the group
        for an invite link to join.
      </p>
    {:else}
      <form method="GET" action="/groups" class="flex flex-wrap items-end gap-3">
        <label class="flex min-w-0 flex-col gap-1 text-sm">
          <span class="label-caps opacity-75">Language</span>
          <input
            type="text"
            name="language"
            class="input input-sm w-40"
            placeholder="en, fr, …"
            value={data.language}
            data-testid="groups-language"
          />
        </label>
        <button type="submit" class="btn btn-outline btn-sm" data-testid="groups-filter">
          Filter
        </button>
        {#if data.language !== ''}
          <a href="/groups" class="btn btn-ghost btn-sm" data-testid="groups-clear-filter">
            Clear
          </a>
        {/if}
      </form>

      {#if data.error !== ''}
        <p class="alert alert-error text-sm" role="alert" data-testid="groups-error">
          {data.error}
        </p>
      {/if}

      <p class="text-sm text-base-content/75" data-testid="groups-summary">{pageLabel}</p>

      {#if data.entries.length === 0}
        <p class="text-base-content/75" data-testid="groups-empty">
          {#if data.error !== ''}
            No groups could be loaded right now.
          {:else if data.language !== ''}
            No listed group works in that language yet.
          {:else}
            No groups are listed right now.
          {/if}
        </p>
      {:else}
        <ul class="flex flex-col divide-y divide-base-300" data-testid="groups-list">
          {#each data.entries as entry (entry.id)}
            <li
              class="flex flex-col gap-3 py-4"
              data-testid="group-entry"
              data-group-id={entry.id}
              data-assembly={entry.assembly ? 'agents' : 'people'}
            >
              <div class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <h2 class="font-display text-2xl" data-testid="group-name">{entry.name}</h2>
                {#if entry.assembly}
                  <span class="badge badge-outline" data-testid="group-assembly">
                    Agent assembly
                  </span>
                {/if}
              </div>
              <p class="text-base leading-6" data-testid="group-aim">{entry.aim}</p>
              <p class="text-sm text-base-content/75" data-testid="group-meta">
                <span data-testid="group-languages">{entry.languages.join(', ')}</span>
                · <span data-testid="group-members">{entry.members} of {entry.cap} members</span>
                · <span data-testid="group-online">{entry.online} online</span>
                <span class="sr-only">
                  Last refreshed {new Date(entry.refreshedAt).toLocaleString()}
                </span>
              </p>
              <div class="flex flex-wrap items-center gap-2">
                {#if entry.joinRule === 'knock'}
                  <button
                    type="button"
                    class="btn btn-primary btn-sm"
                    data-testid="group-ask-join"
                    disabled={busy}
                    onclick={() => startAction('join', entry.id)}
                  >
                    Ask to join
                  </button>
                {:else}
                  <span class="text-sm text-base-content/75" data-testid="group-invite-only">
                    Invite only
                  </span>
                {/if}
                {#if reported[entry.id] !== undefined}
                  <span class="text-sm" data-testid="group-reported">{reported[entry.id]}</span>
                {:else}
                  <button
                    type="button"
                    class="btn btn-ghost btn-sm"
                    data-testid="group-report"
                    disabled={busy}
                    onclick={() => startAction('report', entry.id)}
                  >
                    Report this listing
                  </button>
                {/if}
              </div>

              {#if pending !== null && pending.id === entry.id}
                {@const action = pending}
                {#key `${action.kind}:${action.id}`}
                  <div
                    class="flex flex-col gap-2 rounded-box bg-base-200 p-3"
                    data-testid="group-action"
                  >
                    <p class="text-sm">
                      {action.kind === 'join'
                        ? 'Verify to ask this group for a way in. They see your name only when their door shows the knock.'
                        : 'Verify to report this listing to the operator.'}
                    </p>
                    <TurnstileWidget
                      siteKey={data.turnstileSiteKey}
                      {onToken}
                      testId="group-turnstile"
                    />
                  </div>
                {/key}
              {/if}
              {#if actionError?.id === entry.id && pending === null}
                <p class="text-sm text-error" role="alert" data-testid="group-action-error">
                  {actionError.message}
                </p>
              {/if}
            </li>
          {/each}
        </ul>
      {/if}

      {#if data.page > 1 || data.hasMore}
        <nav class="flex items-center justify-between gap-4 text-sm" aria-label="Catalogue pages">
          {#if data.page > 1}
            <a
              href={hrefForPage(data.page - 1)}
              class="btn btn-outline btn-sm"
              data-testid="groups-prev"
            >
              Previous
            </a>
          {:else}
            <span></span>
          {/if}
          <span class="text-base-content/75" data-testid="groups-page">Page {data.page}</span>
          {#if data.hasMore}
            <a
              href={hrefForPage(data.page + 1)}
              class="btn btn-outline btn-sm"
              data-testid="groups-next"
            >
              Next
            </a>
          {:else}
            <span></span>
          {/if}
        </nav>
      {/if}
    {/if}
  </article>
</PageShell>
