<script lang="ts">
  // Cloudflare Turnstile (ADR 0072 §4): the real widget loads Cloudflare's script with the
  // deployment's site key. Cloudflare's documented always-pass test site key is used locally
  // and in e2e; it needs no external script, so the test environment stays offline-friendly.
  import { onMount } from 'svelte';

  import { isTurnstileTestSiteKey, TURNSTILE_TEST_TOKEN } from '#lib/catalogue/turnstile';

  interface Props {
    readonly siteKey: string;
    readonly onToken: (token: string | null) => void;
    readonly testId?: string;
  }

  let { siteKey, onToken, testId = 'turnstile' }: Props = $props();

  let root = $state<HTMLDivElement | null>(null);
  let failed = $state(false);

  interface TurnstileApi {
    render(
      element: HTMLElement,
      options: {
        sitekey: string;
        callback: (token: string) => void;
        'error-callback'?: () => void;
        'expired-callback'?: () => void;
      },
    ): string;
    remove?(widgetId: string): void;
  }

  onMount(() => {
    if (!root || siteKey.trim() === '') return;
    if (isTurnstileTestSiteKey(siteKey)) {
      // The always-pass test key: Cloudflare's test widget accepts any token. Emit one on the
      // next tick so the test flow needs no third-party script.
      const timer = setTimeout(() => onToken(TURNSTILE_TEST_TOKEN), 0);
      return () => clearTimeout(timer);
    }
    let cancelled = false;
    let widgetId: string | null = null;
    const render = (): void => {
      if (cancelled || !root) return;
      const turnstile = (window as unknown as { turnstile?: TurnstileApi }).turnstile;
      if (!turnstile) {
        failed = true;
        onToken(null);
        return;
      }
      widgetId = turnstile.render(root, {
        sitekey: siteKey,
        callback: (token: string) => onToken(token),
        'error-callback': () => {
          failed = true;
          onToken(null);
        },
        'expired-callback': () => onToken(null),
      });
    };
    const existing = (window as unknown as { turnstile?: TurnstileApi }).turnstile;
    if (existing) {
      render();
    } else {
      const script = document.createElement('script');
      script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      script.async = true;
      script.onload = render;
      script.onerror = () => {
        if (!cancelled) {
          failed = true;
          onToken(null);
        }
      };
      document.head.appendChild(script);
    }
    return () => {
      cancelled = true;
      if (widgetId !== null) {
        try {
          (window as unknown as { turnstile?: TurnstileApi }).turnstile?.remove?.(widgetId);
        } catch {
          // The widget is gone with the page.
        }
      }
    };
  });
</script>

<div class="flex flex-col gap-1" data-testid={`${testId}-wrapper`}>
  <div bind:this={root} data-testid={`${testId}-widget`}></div>
  {#if siteKey.trim() === ''}
    <p class="text-xs text-warning" data-testid={`${testId}-unconfigured`}>
      Turnstile is not configured on this instance, so publishing needs an operator to set the site
      key.
    </p>
  {:else if isTurnstileTestSiteKey(siteKey)}
    <p class="text-xs opacity-75" data-testid={`${testId}-test-note`}>
      Test verification (Cloudflare’s always-pass test key).
    </p>
  {:else if failed}
    <p class="text-xs text-error" data-testid={`${testId}-failed`}>
      Verification could not load. Check your connection and try again.
    </p>
  {/if}
</div>
