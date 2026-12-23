import '@testing-library/jest-dom/vitest';
import { beforeEach, expect } from 'vitest';

// Recent versions of Node define a localStorage global that shadows jsdom's and can't store anything.
const values = new Map<string, string>();
const storage: Storage = {
  get length() {
    return values.size;
  },
  clear: () => values.clear(),
  getItem: (key) => values.get(key) ?? null,
  key: (index) => [...values.keys()][index] ?? null,
  removeItem: (key) => void values.delete(key),
  setItem: (key, value) => void values.set(key, String(value)),
};
Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true });

// jsdom has no AnimationEvent, so React would listen for webkitAnimationEnd and miss fireEvent.animationEnd. Defined
// before React loads, onAnimationEnd hears animationend, as in a browser.
if (!('AnimationEvent' in window)) Object.defineProperty(window, 'AnimationEvent', { value: class AnimationEvent extends Event {}, configurable: true });

beforeEach(() => storage.clear());

// Disabled is aria-disabled in this app, never the attribute, so a control stays in the Tab order (docs/design.md).
// jest-dom's toBeDisabled reads only the attribute; these read either.
const disabled = (el: Element) => el.matches(':disabled') || el.getAttribute('aria-disabled') === 'true';
expect.extend({
  toBeDisabled(el: Element) {
    const pass = disabled(el);
    return { pass, message: () => `expected ${el.outerHTML.slice(0, 120)} ${pass ? 'not ' : ''}to be disabled` };
  },
  toBeEnabled(el: Element) {
    const pass = !disabled(el);
    return { pass, message: () => `expected ${el.outerHTML.slice(0, 120)} ${pass ? 'not ' : ''}to be enabled` };
  },
});
