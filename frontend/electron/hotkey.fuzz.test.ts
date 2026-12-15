// Property tests for the saved capture shortcut: whatever the file holds, the app starts with the shortcut saved there
// if it's one, else the default, and never saves anything that isn't one.

import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_SHORTCUT, isAccelerator } from '../src/platform/shortcut';
import { captureHotkey } from './hotkey';
import { anyText, fc, fuzz, jsonValue } from '../src/test/fuzz';

const accelerator = fc.oneof(fc.constantFrom('Control+Alt+K', 'Shift+Command+Space', 'Command+1', 'F5', 'Alt+Shift+Command+F24', 'Command+Control', 'K', 'Command+k', ''), anyText({ maxLength: 12 }), jsonValue);
const content = fc.oneof(anyText(), jsonValue.map((v) => JSON.stringify(v)), fc.constantFrom('null', '"str"', '[1]'), accelerator.map((a) => JSON.stringify({ accelerator: a })));

describe('captureHotkey', () => {
  it('starts with the saved shortcut if it is one, else the default, and saves only shortcuts', () => {
    fuzz(fc.option(content, { nil: undefined }), accelerator, (text, next) => {
      const dir = mkdtempSync(join(tmpdir(), 'hotkey-'));
      try {
        const file = join(dir, 'capture-shortcut.json');
        if (text !== undefined) writeFileSync(file, text);
        const registered = new Set<string>();
        const shortcuts = { register: (a: string) => (registered.add(a), true), unregister: (a: string) => void registered.delete(a), isRegistered: (a: string) => registered.has(a) };
        const hotkey = captureHotkey(file, shortcuts, () => undefined);
        let saved: unknown;
        try {
          saved = (JSON.parse(text ?? '') as { accelerator?: unknown } | null)?.accelerator;
        } catch {
          saved = undefined;
        }
        expect(hotkey.get().accelerator).toBe(isAccelerator(saved) ? saved : DEFAULT_SHORTCUT);
        const before = existsSync(file) ? readFileSync(file, 'utf8') : undefined;
        if (!isAccelerator(next)) {
          expect(hotkey.set(next)).toBe(false);
          expect(existsSync(file) ? readFileSync(file, 'utf8') : undefined).toBe(before);
        } else expect(hotkey.set(next)).toBe(true);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }, { runs: 50 });
  });
});
