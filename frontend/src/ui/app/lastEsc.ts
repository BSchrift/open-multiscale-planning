// Esc for something that takes it only once nothing else has: an open dialog, menu or list, or a text field, keeps Esc for
// itself, and so does anything that moves focus or changes the page as Esc goes down, such as an inline form it closes.
// That's read once the page has drawn what the key did.

/** Inputs that take no typing. */
const UNTYPED = new Set(['checkbox', 'radio', 'range', 'button', 'submit', 'reset', 'color', 'file', 'image']);

/** Whether focus is where typing goes, which has its own undo and Esc: a text field or area, a select, or anything editable. */
export function typing(el: Element | null): boolean {
  if (el instanceof HTMLInputElement) return !UNTYPED.has(el.type);
  return el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement || (el instanceof HTMLElement && el.isContentEditable);
}

/** What keeps Esc for itself while it's open. Not desktop's corner prompt, which has Esc only with focus inside it. */
const OPEN = '[role=dialog]:not(.prompt), [role=menu], [role=listbox]';

/** Whether it's in sight, rather than hidden with the tab or the page it opened from, where it stays as it was. */
export const showing = (el: Element) => !el.closest('.pane[aria-hidden="true"]') && getComputedStyle(el).visibility !== 'hidden';

/** Whether Esc is free, with focus here: not in a field, nor with something open that it would close. */
export const escFree = (focus: Element | null) => !typing(focus) && ![...document.querySelectorAll(OPEN)].some(showing);

/**
 * takes: whether it wants this Esc, read before anything hears it. act: once nothing else took it. own: its own element,
 * whose changes aren't something else taking it. Returns what stops it.
 */
export function onLastEsc(on: { takes(event: KeyboardEvent, focus: Element | null): boolean; act(focus: Element | null): void; own?: Element }): () => void {
  let press: { event: KeyboardEvent; focus: Element | null; changes: MutationObserver } | null = null;
  const stop = () => {
    press?.changes.disconnect();
    press = null;
  };
  const pressed = (event: KeyboardEvent) => {
    stop();
    const focus = document.activeElement;
    if (event.key !== 'Escape' || !on.takes(event, focus)) return;
    const changes = new MutationObserver(() => {});
    changes.observe(document.body, { childList: true, subtree: true });
    press = { event, focus, changes };
  };
  // Last, as the key reaches the window: not when something on the way stopped it.
  const reached = (event: KeyboardEvent) => {
    const p = press;
    if (p?.event !== event) return;
    queueMicrotask(() => {
      const changed = p.changes.takeRecords().some((record) => !on.own?.contains(record.target));
      if (press === p) stop();
      if (event.defaultPrevented || changed || document.activeElement !== p.focus) return;
      on.act(p.focus);
    });
  };
  window.addEventListener('keydown', pressed, true);
  window.addEventListener('keydown', reached);
  return () => {
    stop();
    window.removeEventListener('keydown', pressed, true);
    window.removeEventListener('keydown', reached);
  };
}
