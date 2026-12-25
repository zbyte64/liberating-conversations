<script lang="ts">
  import { SIDE_BOARD_PRESETS } from '@libcon/structures';
  import { X } from '@lucide/svelte';

  import { MAX_BOARDS } from '#lib/builder/model';
  import type { BuilderDraftState } from '#lib/builder/state.svelte';
  import { longPressTip } from '#lib/ui/tip';

  interface Props {
    readonly builder: BuilderDraftState;
  }

  let { builder }: Props = $props();

  /** The string's side boards and the shipped presets it does not carry yet. */
  const boards = $derived(builder.draft.boards ?? []);
  const missingBoards = $derived(
    SIDE_BOARD_PRESETS.filter((board) => !boards.some((current) => current.id === board.id)),
  );
</script>

<section aria-labelledby="boards-heading" class="flex flex-col gap-3 px-2">
  <div class="flex flex-col gap-1">
    <h3 id="boards-heading" class="label-caps opacity-75">Side boards</h3>
    <p class="text-sm opacity-75">
      Anyone can post here at any time; reviewed in Next Step and kept in the export.
    </p>
  </div>
  {#if boards.length > 0}
    <ul
      class="grid grid-cols-[repeat(auto-fill,minmax(min(100%,19rem),1fr))] gap-3"
      data-testid="builder-boards"
    >
      {#each boards as board (board.id)}
        <li
          class="flex flex-col gap-3 rounded-box bg-base-200 p-4"
          data-testid="builder-board"
          data-board={board.id}
        >
          <div class="flex items-end gap-2">
            <label class="flex min-w-0 flex-1 flex-col gap-1.5">
              <span class="text-sm font-semibold">Board label</span>
              <input
                class="input input-sm w-full bg-base-100"
                data-testid="builder-board-label"
                data-board={board.id}
                maxlength="48"
                value={board.label}
                oninput={(event) => builder.renameBoard(board.id, event.currentTarget.value)}
              />
            </label>
            <button
              type="button"
              class="btn btn-ghost btn-sm btn-square tip"
              aria-label="Remove {board.label}"
              data-tip="Remove this board"
              data-testid="builder-board-remove"
              data-board={board.id}
              {@attach longPressTip}
              onclick={() => builder.setBoard(board, false)}
            >
              <X size={16} strokeWidth={1.75} aria-hidden="true" class="icon-negate" />
            </button>
          </div>
          <label class="flex flex-col gap-1.5">
            <span class="text-sm font-semibold">Prompt</span>
            <input
              class="input input-sm w-full bg-base-100"
              data-testid="builder-board-prompt"
              data-board={board.id}
              maxlength="200"
              value={board.prompt ?? ''}
              placeholder="What goes on this board?"
              oninput={(event) => builder.setBoardPrompt(board.id, event.currentTarget.value)}
            />
          </label>
          <label class="flex items-start gap-2">
            <input
              type="checkbox"
              class="checkbox checkbox-sm mt-0.5"
              data-testid="builder-board-keep"
              data-board={board.id}
              checked={board.keep === true}
              onchange={(event) => builder.setBoardKeep(board.id, event.currentTarget.checked)}
            />
            <span class="text-sm">
              Ledger board: entries their author marks Keep go into the room ledger for next time.
            </span>
          </label>
        </li>
      {/each}
    </ul>
  {/if}
  {#if missingBoards.length > 0}
    <div class="flex flex-col gap-2" data-testid="builder-board-presets">
      <span class="text-sm font-semibold">Add a shipped board</span>
      <ul class="flex flex-wrap gap-2">
        {#each missingBoards as board (board.id)}
          <li>
            <button
              type="button"
              class="flex max-w-sm flex-col items-start gap-0.5 rounded-field border border-base-content/25 px-3 py-2 text-left hover:bg-base-200 disabled:opacity-50"
              data-testid="builder-board-add"
              data-board={board.id}
              disabled={boards.length >= MAX_BOARDS}
              onclick={() => builder.setBoard(board, true)}
            >
              <span class="text-sm font-semibold">{board.label}</span>
              {#if board.zones && board.zones.length > 0}
                <span class="text-xs opacity-75" data-testid="builder-board-zones">
                  {board.zones.map((zone) => zone.label).join(' → ')}
                </span>
              {/if}
              {#if board.prompt}
                <span class="text-xs opacity-75">{board.prompt}</span>
              {/if}
            </button>
          </li>
        {/each}
      </ul>
      {#if boards.length >= MAX_BOARDS}
        <p class="text-sm opacity-75" data-testid="builder-board-limit">
          A string holds up to {MAX_BOARDS} side boards. Remove one to add another.
        </p>
      {/if}
    </div>
  {/if}
</section>
