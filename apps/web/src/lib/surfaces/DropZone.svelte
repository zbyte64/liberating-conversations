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
    /**
     * Only collide when the pointer is inside, not when the dragged card's rectangle merely
     * overlaps (the tear strip must not swallow a drop aimed at a zone above it).
     */
    readonly pointerOnly?: boolean;
    element?: HTMLDivElement | null;
    readonly children?: Snippet;
  }

  let {
    id,
    priority,
    pointerOnly = false,
    element = $bindable(null),
    children,
    ...rest
  }: Props = $props();

  interface PointerCollisionInput {
    readonly dragOperation: {
      readonly position: { readonly current?: { readonly x: number; readonly y: number } | null };
    };
    readonly droppable: {
      readonly id: string | number;
      readonly shape?:
        | {
            readonly center: { readonly x: number; readonly y: number };
            containsPoint(point: { readonly x: number; readonly y: number }): boolean;
          }
        | undefined;
    };
  }

  function pointerOnlyCollision(input: PointerCollisionInput) {
    const pointer = input.dragOperation.position.current;
    const shape = input.droppable.shape;
    if (pointer === null || pointer === undefined || shape === undefined) return null;
    if (!shape.containsPoint(pointer)) return null;
    const distance = Math.hypot(shape.center.x - pointer.x, shape.center.y - pointer.y);
    return { id: input.droppable.id, value: 1 / Math.max(distance, 1), type: 2, priority: 4 };
  }

  const droppable = createDroppable({
    get id() {
      return id;
    },
    get collisionPriority() {
      return priority;
    },
    get collisionDetector() {
      return pointerOnly ? pointerOnlyCollision : undefined;
    },
  });
</script>

<div bind:this={element} {...rest} class:over={droppable.isDropTarget} {@attach droppable.attach}>
  {@render children?.()}
</div>
