<script lang="ts">
  import type { CardSource } from '@libcon/engine';

  import { cardSourceDisplay } from './card-source';

  /**
   * A card's source (ADR 0074 §1): the cite, or the host when there is no cite, as a safe
   * link; a cite-only source reads as plain text. The host always stands beside a cite. The
   * anchor is bound as an attribute (never `{@html}`), and nothing here fetches the URL.
   */
  interface Props {
    readonly source: CardSource | undefined;
  }

  let { source }: Props = $props();

  const display = $derived(cardSourceDisplay(source));
</script>

{#if display !== null}
  <span class="card-source" data-testid="card-source">
    <span class="card-source-label">Source:</span>
    {#if display.kind === 'link'}
      <a
        class="card-source-link"
        data-testid="card-source-link"
        href={display.href}
        target="_blank"
        rel="noopener noreferrer nofollow"
        referrerpolicy="no-referrer"
      >
        {display.text}
      </a>
      {#if display.cite !== undefined}
        <span class="card-source-host" data-testid="card-source-host">({display.host})</span>
      {/if}
    {:else}
      <span class="card-source-cite" data-testid="card-source-cite">{display.text}</span>
    {/if}
  </span>
{/if}

<style>
  .card-source {
    display: block;
    margin: 0;
    font-size: 0.8rem;
    line-height: 1.35;
    opacity: 0.9;
    overflow-wrap: anywhere;
  }
  .card-source-label {
    margin-right: 0.25em;
    font-weight: 600;
  }
  .card-source-link {
    color: inherit;
    text-decoration: underline;
    text-underline-offset: 0.15em;
  }
  .card-source-host {
    margin-left: 0.35em;
    opacity: 0.85;
  }
</style>
