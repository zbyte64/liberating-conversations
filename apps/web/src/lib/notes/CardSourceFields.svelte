<script lang="ts">
  import { SOURCE_CITE_MAX, SOURCE_URL_MAX } from '@libcon/engine';

  import { EMPTY_SOURCE_DRAFT, type SourceDraft } from '#lib/room/composer';

  /**
   * The link and citation fields of a card's source (ADR 0074 §1), shared by the room composer,
   * its own-card editor and the guest answer form. The label says whether the board requires a
   * source; validation stays with the caller's composer helpers.
   */
  interface Props {
    readonly draft: SourceDraft;
    readonly required: boolean;
    readonly onChange: (draft: SourceDraft) => void;
    /** Live or submitted validation feedback, shown under the fields. */
    readonly error?: string | null;
    readonly artifactId?: string;
    readonly noteId?: string;
    readonly class?: string;
    readonly testIds?: {
      readonly fields?: string;
      readonly url?: string;
      readonly cite?: string;
      readonly error?: string;
    };
  }

  let {
    draft,
    required,
    onChange,
    error = null,
    artifactId,
    noteId,
    class: className = '',
    testIds = {},
  }: Props = $props();

  const fieldsTestId = $derived(testIds.fields ?? 'composer-source-fields');
  const urlTestId = $derived(testIds.url ?? 'source-url-input');
  const citeTestId = $derived(testIds.cite ?? 'source-cite-input');
  const errorTestId = $derived(testIds.error ?? 'composer-source-error');

  function patch(patch: Partial<SourceDraft>): void {
    onChange({ ...(draft ?? EMPTY_SOURCE_DRAFT), ...patch });
  }
</script>

<div
  class="composer-extras grid grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] items-end gap-2 {className}"
  data-testid={fieldsTestId}
  data-artifact={artifactId}
  data-note={noteId}
  data-required={required ? 'true' : 'false'}
>
  <p class="label-caps col-span-full text-base-content/70">
    Source ({required ? 'required' : 'optional'})
  </p>
  <label class="flex min-w-0 flex-col gap-1">
    <span class="label-caps whitespace-nowrap text-base-content/70"> Link (https://…) </span>
    <input
      type="url"
      class="input input-sm w-full"
      inputmode="url"
      maxlength={SOURCE_URL_MAX}
      placeholder="https://example.org/report"
      data-testid={urlTestId}
      data-artifact={artifactId}
      data-note={noteId}
      value={draft?.url ?? ''}
      oninput={(event) => patch({ url: (event.currentTarget as HTMLInputElement).value })}
    />
  </label>
  <label class="flex min-w-0 flex-col gap-1">
    <span class="label-caps whitespace-nowrap text-base-content/70"> Citation </span>
    <input
      type="text"
      class="input input-sm w-full"
      maxlength={SOURCE_CITE_MAX}
      placeholder="their 2026 annual report"
      data-testid={citeTestId}
      data-artifact={artifactId}
      data-note={noteId}
      value={draft?.cite ?? ''}
      oninput={(event) => patch({ cite: (event.currentTarget as HTMLInputElement).value })}
    />
  </label>
  {#if error}
    <p class="col-span-full text-sm text-error" role="alert" data-testid={errorTestId}>
      {error}
    </p>
  {/if}
</div>
