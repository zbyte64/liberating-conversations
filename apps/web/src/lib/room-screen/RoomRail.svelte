<script lang="ts">
  import {
    BookOpen,
    Bot,
    ClipboardList,
    Clock,
    DoorOpen,
    MessageSquare,
    SlidersHorizontal,
    Undo2,
  } from '@lucide/svelte';

  import Rail, { type RailItem } from '#lib/ui/Rail.svelte';
  import { getUndoContext } from '#lib/ui/undo.svelte';

  import type { StageRailItemData } from './stage-model.js';
  import type { SheetState } from './sheets.svelte';
  import { railItemsFor } from './room-chrome.js';

  /**
   * The room's rail: the stage model's items with their glyphs and the handlers that undo,
   * open or toggle a sheet.
   */
  interface Props {
    readonly items: readonly StageRailItemData[];
    readonly sheets: SheetState;
  }

  let { items, sheets }: Props = $props();

  const undo = getUndoContext();

  function railIcon(id: string): RailItem['icon'] {
    switch (id) {
      case 'instructions':
        return BookOpen;
      case 'chat':
        return MessageSquare;
      case 'agent':
        return Bot;
      case 'boards':
        return ClipboardList;
      case 'undo':
        return Undo2;
      case 'history':
        return Clock;
      case 'view':
        return SlidersHorizontal;
      case 'lobby':
        return DoorOpen;
      default:
        return BookOpen;
    }
  }

  const railItems = $derived(
    railItemsFor(
      items,
      {
        undo: () => {
          undo?.undo();
        },
        show: (sheet) => sheets.show(sheet),
        toggle: (sheet) => sheets.toggle(sheet),
      },
      railIcon,
    ),
  );
</script>

<Rail items={railItems} />
