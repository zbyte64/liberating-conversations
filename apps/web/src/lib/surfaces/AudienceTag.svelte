<script lang="ts" module>
  /** Who sees a card: only its author (held or kept), their group, or the whole room. */
  export type Audience = 'you' | 'group' | 'room';

  const LABELS: Record<Audience, string> = {
    you: 'Only you',
    group: 'Your group',
    room: 'The room',
  };
</script>

<script lang="ts">
  // The "who sees this" cue (feedback 2026-12-20, item 9): a line glyph and its label, never a
  // colour, since a card's colour is its author's (DESIGN.md, the Ink Rule).
  import { EyeOff, Users, UsersRound } from '@lucide/svelte';

  import { iconClass, type IconRole } from '#lib/icon-roles';

  interface Props {
    readonly audience: Audience;
    /** Overrides the label ("Only you, until released"). */
    readonly label?: string;
    readonly testId?: string;
    /** On the field (a composer) rather than on a card: muted text, no ink pill. */
    readonly plain?: boolean;
  }

  let { audience, label, testId = 'audience-tag', plain = false }: Props = $props();

  const Icon = $derived(audience === 'you' ? EyeOff : audience === 'group' ? UsersRound : Users);
  const role = $derived<IconRole>(audience === 'you' ? 'describe' : 'people');
</script>

<span
  class="audience-tag"
  class:note-tag={!plain}
  class:plain
  data-testid={testId}
  data-audience={audience}
>
  <Icon size={plain ? 15 : 12} strokeWidth={1.5} aria-hidden="true" class={iconClass(role)} />
  <span class="audience-label">{label ?? LABELS[audience]}</span>
</span>

<style>
  .audience-tag {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
  }
  .audience-tag :global(svg) {
    flex: none;
  }
  /* On a tight note foot the pill's word gives way before the glyph does. A plain line (under a
     composer) wraps instead. */
  .note-tag .audience-label {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  /* Inside the dark pill the eye glyph takes the pill's own text colour: the Fitzgerald hue
     would sit dark blue on dark ink and disappear. */
  .audience-tag.note-tag :global(svg) {
    color: inherit;
  }
  .plain {
    gap: 0.35rem;
    font-size: 0.875rem;
    color: color-mix(in oklab, var(--color-base-content) 80%, transparent);
  }
</style>
