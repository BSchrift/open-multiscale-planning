// Property test for the menus the app hands macOS to draw: every menu the UI builds passes the main process's check,
// so a right-click on the Mac always shows its menu.

import { describe, expect, it } from 'vitest';
import { menuItems } from '../../../electron/security';
import { nativeMenu } from './Menu';
import type { MenuChoice, MenuEntry } from './Menu';
import { fc, fuzz, printableId } from '../../test/fuzz';

// Labels are glossary strings the app writes, a few lower-case words, some ending in an ellipsis.
const label = fc
  .tuple(fc.array(fc.stringMatching(/^[a-z]{1,12}$/), { minLength: 1, maxLength: 6 }), fc.integer({ min: 1, max: 100 }), fc.boolean())
  .map(([words, cut, ellipsis]) => words.join(' ').slice(0, cut) + (ellipsis ? '…' : ''));
const id = printableId(12).filter((s) => !/[/\\]/.test(s) && s !== '.' && s !== '..');
const shortcut = fc.option(fc.stringMatching(/^(Alt\+)?[A-Z0-9]$/), { nil: undefined });
const choice: fc.Arbitrary<MenuChoice> = fc.record({ id, label, shortcut }).map(({ shortcut: key, ...c }) => (key ? { ...c, shortcut: key } : c));
const entries = (inner: fc.Arbitrary<MenuEntry>) => fc.array(fc.oneof({ weight: 1, arbitrary: fc.constant('separator' as const) }, { weight: 5, arbitrary: inner }), { minLength: 1, maxLength: 40 });
const withSubmenu: fc.Arbitrary<MenuEntry> = fc.oneof({ weight: 5, arbitrary: choice }, { weight: 1, arbitrary: fc.tuple(choice, entries(choice)).map(([c, submenu]) => ({ ...c, submenu })) });

describe('nativeMenu', () => {
  it('builds menus the main process draws', () => {
    fuzz(entries(withSubmenu), (menu) => {
      const native = nativeMenu(menu);
      expect(menuItems(native)).toEqual(native);
    });
  });

  it("refuses a label that's only an ellipsis, and one that title case grows past 200 characters", () => {
    expect(menuItems(nativeMenu([{ id: 'a', label: '…' }]))).toBeNull();
    const native = nativeMenu([{ id: 'a', label: `ß${'a'.repeat(199)}` }]);
    expect((native[0] as { label: string }).label).toBe(`SS${'a'.repeat(199)}`);
    expect(menuItems(native)).toBeNull();
  });
});
