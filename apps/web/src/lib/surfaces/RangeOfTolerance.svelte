<script lang="ts">
  // The range-of-tolerance disclosure on a consent step (ADR 0054). Our own drawing: a small
  // preference region inside each person's larger tolerance, three overlapping tolerances, and
  // the overlap labelled "Where we can agree". Colour is token-only (currentColor and the
  // neutral sheet/field), so it follows the theme and never uses the amber "now" role.
  import { RANGE_OF_TOLERANCE_LABELS, RANGE_OF_TOLERANCE_VIEW } from './range-of-tolerance';
</script>

<details class="range-tolerance" data-testid="range-of-tolerance">
  <summary class="text-sm">{RANGE_OF_TOLERANCE_VIEW.summary}</summary>
  <figure class="range-figure">
    <svg
      class="range-svg"
      viewBox="0 0 360 230"
      role="img"
      aria-label={RANGE_OF_TOLERANCE_VIEW.ariaLabel}
      data-testid="range-of-tolerance-svg"
    >
      <title>{RANGE_OF_TOLERANCE_VIEW.ariaLabel}</title>
      <!-- Three people's tolerance regions (larger). -->
      <ellipse
        cx="130"
        cy="105"
        rx="92"
        ry="58"
        fill="currentColor"
        fill-opacity="0.06"
        stroke="currentColor"
        stroke-width="1.5"
      />
      <ellipse
        cx="220"
        cy="98"
        rx="88"
        ry="60"
        fill="currentColor"
        fill-opacity="0.06"
        stroke="currentColor"
        stroke-width="1.5"
      />
      <ellipse
        cx="176"
        cy="134"
        rx="84"
        ry="46"
        fill="currentColor"
        fill-opacity="0.06"
        stroke="currentColor"
        stroke-width="1.5"
      />
      <!-- Where the tolerances overlap: the group's agreement. -->
      <ellipse
        cx="177"
        cy="116"
        rx="28"
        ry="18"
        fill="currentColor"
        fill-opacity="0.2"
        stroke="currentColor"
        stroke-width="1.5"
        stroke-dasharray="3 2"
      />
      <!-- Each person's preference (small, inner). -->
      <circle
        cx="102"
        cy="103"
        r="14"
        fill="var(--color-base-200)"
        stroke="currentColor"
        stroke-width="1.5"
      />
      <circle
        cx="242"
        cy="94"
        r="13"
        fill="var(--color-base-200)"
        stroke="currentColor"
        stroke-width="1.5"
      />
      <circle
        cx="176"
        cy="154"
        r="12"
        fill="var(--color-base-200)"
        stroke="currentColor"
        stroke-width="1.5"
      />
      <!-- Labels and their leader lines. -->
      <line x1="103" y1="88" x2="70" y2="44" stroke="currentColor" stroke-width="1" />
      <text x="12" y="34" fill="currentColor" font-size="11">
        {RANGE_OF_TOLERANCE_LABELS.preference}
      </text>
      <line x1="252" y1="140" x2="228" y2="204" stroke="currentColor" stroke-width="1" />
      <text x="232" y="216" fill="currentColor" font-size="11">
        {RANGE_OF_TOLERANCE_LABELS.tolerance}
      </text>
      <line x1="166" y1="132" x2="92" y2="204" stroke="currentColor" stroke-width="1" />
      <text x="12" y="216" fill="currentColor" font-size="11">
        {RANGE_OF_TOLERANCE_LABELS.agreement}
      </text>
    </svg>
    <figcaption class="range-text" data-testid="range-of-tolerance-text">
      {RANGE_OF_TOLERANCE_VIEW.text}
    </figcaption>
  </figure>
</details>

<style>
  .range-tolerance {
    font-size: 0.875rem;
  }
  .range-tolerance > summary {
    min-height: 1.75rem;
    padding-block: 0.25rem;
    cursor: pointer;
  }
  @media (pointer: coarse) {
    .range-tolerance > summary {
      min-height: 2.75rem;
      padding-block: 0.65rem;
    }
  }
  :global(.stage[data-column]) .range-tolerance > summary {
    min-height: 2.75rem;
    padding-block: 0.65rem;
  }
  .range-figure {
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
    margin: 0.5rem 0 0;
    padding: 0;
  }
  .range-svg {
    display: block;
    width: min(100%, 24rem);
    height: auto;
    color: var(--color-base-content);
    border: 1px solid var(--color-base-300);
    border-radius: var(--radius-field, 0.625rem);
    background: var(--color-base-200);
  }
  .range-text {
    max-width: 46ch;
    color: color-mix(in oklab, var(--color-base-content) 85%, transparent);
  }
</style>
