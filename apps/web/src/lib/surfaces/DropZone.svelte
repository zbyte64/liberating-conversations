<script lang="ts">
  // A drop target on the sticky-note board: the board itself, or the tear strip. dnd-kit's
  // `createDroppable` must run in a child of `DragDropProvider`, hence its own component.

  import { createDroppable } from '@dnd-kit/svelte';
  import type { Snippet } from 'svelte';
  import type { HTMLAttributes } from 'svelte/elements';

  interface Props extends HTMLAttributes<HTMLDivElement> {
    readonly id: string;
    /** Wins over lower-priority targets under the same pointer (tear strip > card > board). */
    readonly priority?: number;
    element?: HTMLDivElement | null;
    readonly children?: Snippet;
  }

  let { id, priority, element = $bindable(null), children, ...rest }: Props = $props();

  const droppable = createDroppable({
    get id() {
      return id;
    },
    get collisionPriority() {
      return priority;
    },
  });
</script>

<div bind:this={element} {...rest} class:over={droppable.isDropTarget} {@attach droppable.attach}>
  {@render children?.()}
</div>
