// Property tests for the capture shortcut's accelerators: the keys someone presses give a canonical one or none, the
// main process accepts exactly the ones a key press can give, and every one has a Mac label.

import { describe, expect, it } from 'vitest';
import { isAccelerator, shortcutFromKeys, shortcutLabel } from './shortcut';
import { anyText, fc, fuzz } from '../test/fuzz';

const LETTERS = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'];
const NAMED = ['Space', 'Enter', 'Tab', 'Backspace', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Minus', 'Equal', 'BracketLeft', 'BracketRight', 'Semicolon', 'Quote', 'Comma', 'Period', 'Slash', 'Backslash', 'Backquote'];
const CODES = [...LETTERS.map((l) => `Key${l}`), ...[...'0123456789'].map((d) => `Digit${d}`), ...Array.from({ length: 24 }, (_, i) => `F${i + 1}`), ...NAMED];
const FLAGS = ['ctrlKey', 'altKey', 'shiftKey', 'metaKey'] as const;
const MODIFIERS = ['Control', 'Alt', 'Shift', 'Command'];
const MARKS = ['⌃', '⌥', '⇧', '⌘'];

// Every accelerator a key press can give: each usable key with each of the 16 sets of modifiers.
const VALID = new Set(
  CODES.flatMap((code) =>
    Array.from({ length: 16 }, (_, bits) => shortcutFromKeys({ code, ...Object.fromEntries(FLAGS.map((flag, i) => [flag, Boolean(bits & (1 << i))])) } as Parameters<typeof shortcutFromKeys>[0])),
  ).filter((a): a is string => a !== null),
);
const validAccelerator = fc.constantFrom(...VALID);
const keys = fc.record({
  code: fc.oneof(fc.constantFrom(...CODES, 'F25', 'F0', 'ShiftLeft', 'MetaRight', '__proto__', 'toString'), anyText({ maxLength: 8 })),
  metaKey: fc.boolean(),
  ctrlKey: fc.boolean(),
  altKey: fc.boolean(),
  shiftKey: fc.boolean(),
});

describe('shortcutFromKeys', () => {
  it('gives a canonical accelerator, or none', () => {
    fuzz(keys, (e) => {
      const a = shortcutFromKeys(e);
      if (a === null) return;
      expect(isAccelerator(a)).toBe(true);
      const parts = a.split('+');
      const key = parts.pop()!;
      expect(parts).toEqual(MODIFIERS.filter((_, i) => e[FLAGS[i]!]));
      if (!/^F\d+$/.test(key)) expect(e.metaKey || e.ctrlKey || e.altKey).toBe(true);
    });
  });
});

describe('isAccelerator', () => {
  it('accepts exactly what a key press can give', () => {
    const soup = fc
      .tuple(fc.array(fc.constantFrom('Control', 'Alt', 'Shift', 'Command', 'Cmd', 'Ctrl', 'Option', 'Super', ''), { maxLength: 5 }), fc.oneof(fc.constantFrom('A', 'a', '1', 'F1', 'F25', 'Space', 'Return', 'Up', '-', '+', ''), anyText({ maxLength: 4 })))
      .map(([mods, key]) => [...mods, key].join('+'));
    fuzz(fc.oneof(validAccelerator, anyText(), soup, fc.anything()), (a) => expect(isAccelerator(a)).toBe(typeof a === 'string' && VALID.has(a)));
  });
});

describe('shortcutLabel', () => {
  it("shows the modifiers' marks in the Mac's order, then the key's", () => {
    fuzz(validAccelerator, (a) => {
      const parts = a.split('+');
      parts.pop();
      const marks = MARKS.filter((_, i) => parts.includes(MODIFIERS[i]!)).join('');
      const label = shortcutLabel(a);
      expect(label.startsWith(marks)).toBe(true);
      const key = label.slice(marks.length);
      expect(key).not.toBe('');
      expect(MARKS.some((m) => key.includes(m))).toBe(false);
    });
  });
});
