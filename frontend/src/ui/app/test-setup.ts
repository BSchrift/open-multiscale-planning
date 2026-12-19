import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, vi } from 'vitest';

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

// A console.error in a test is a bug the test didn't ask about, such as React's warning that two siblings share a key,
// which once hid a duplicated field: each one fails the test that made it, with the message. A test that expects one
// spies on console.error itself, which takes the call.
const errors: string[] = [];
let spy: { mockRestore(): void } | null = null;
beforeEach(() => {
  errors.length = 0;
  const report = console.error;
  spy = vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    const said = args.map(String).join(' ');
    // shortcut: React's "not configured to support act(...)" comes from Testing Library's act plumbing when an awaited
    // act overlaps a waitFor (reminders.test.tsx), not from the app; it's left out until those tests stop overlapping.
    if (!said.startsWith('The current testing environment is not configured to support act')) errors.push(said);
    report(...args);
  });
});
afterEach(() => {
  spy?.mockRestore();
  spy = null;
  if (errors.length) throw new Error(`console.error was called:\n${errors.join('\n')}`);
});
