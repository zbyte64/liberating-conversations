/**
 * A screen-reader status line (`role="status"`): a board says one sentence after a keyboard move
 * so a person who cannot see the dot knows where it landed. Reactivity is a `$state` string, so
 * binding `<p role="status" aria-live="polite">{announcer.message}</p>` reads out each change.
 */
export interface Announcer {
  /** The latest sentence; empty until the first move. */
  readonly message: string;
  /** Replace the sentence (the live region reads the new text out). */
  readonly say: (text: string) => void;
  /** Clear the sentence (a step change starts quiet). */
  readonly clear: () => void;
}

export function createAnnouncer(): Announcer {
  let message = $state('');
  return {
    get message() {
      return message;
    },
    say(text: string) {
      message = text;
    },
    clear() {
      message = '';
    },
  };
}
