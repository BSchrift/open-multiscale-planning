// Focus given back to what opened a form or a dialog, as that closes.

/** How long what has just been given focus ignores Enter and Space: a second press of the key that closed it, from habit. */
export const KEY_GUARD_MS = 500;

/** The last key pressed, or '' once the pointer has been. */
let last = '';
globalThis.document?.addEventListener('keydown', (event) => void (last = event.key), true);
globalThis.document?.addEventListener('pointerdown', () => void (last = ''), true);

/**
 * Gives focus back to the button that opened what has closed. Closed by Enter or Space, the button ignores that key for a
 * moment, or the second of two quick presses would open it again. A pointer's click always counts.
 */
export function giveBack(el: HTMLElement | SVGElement | null | undefined, options?: FocusOptions): void {
  el?.focus(options);
  // With nothing in focus as it opened, that's the page, whose every press this would take.
  if (!el || el === document.body || (last !== 'Enter' && last !== ' ')) return;
  const at = Date.now();
  const ignore = (event: Event) => {
    if (event.target !== el || (event as MouseEvent).detail !== 0 || Date.now() - at >= KEY_GUARD_MS) return;
    event.preventDefault();
    event.stopPropagation();
  };
  el.addEventListener('click', ignore, true);
  setTimeout(() => el.removeEventListener('click', ignore, true), KEY_GUARD_MS);
}
