// Every popup, menu and list Esc closes says it's open (useOver), so the browser's Back closes it too. A file that draws
// one is found here by its role, or by the list it's made of, and either says so, as useDialogFocus does for a dialog, or
// is one of these.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const UI = join(import.meta.dirname, '..');
const ROLES = 'dialog|alertdialog|menu|listbox';
const DRAWN = new RegExp(`(?<!\\[)role=("(${ROLES})"|\\{[^}]*'(${ROLES})')|<SearchList\\b|<dialog\\b`);
const SAYS = /\b(useOver|useDialogFocus)(<\w+>)?\(/;
/** Lists that are part of what holds them, which is what Back closes, and which has its own say. */
const PART: Record<string, string> = {
  'components/SearchList.tsx': 'the list itself, which what draws it speaks for',
  'components/ds/TagChooser.tsx': "the tag filter's picker and the Tags sheet, which hold it",
  'screens/capture/TaskSearch.tsx': 'Capture, which closes with it open',
  'screens/notes/HomePicker.tsx': "a note's popup, or Process, which hold it",
  'screens/process/Milestones.tsx': 'Process, which closes with it open',
  'screens/process/Picker.tsx': 'Process, which closes with it open',
};

describe('what opens over the page', () => {
  const files = readdirSync(UI, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.tsx') && !f.includes('.test.'));
  const drawing = files.map((f) => ({ f, text: readFileSync(join(UI, f), 'utf8') })).filter(({ text }) => DRAWN.test(text));

  it("says so, for the browser's Back to close", () => {
    expect(drawing.map(({ f }) => f)).toEqual(expect.arrayContaining(['components/Menu.tsx', 'components/Sheet.tsx', 'components/SearchSelect.tsx', 'tour/TourHost.tsx', 'screens/settings/Tags.tsx']));
    expect(drawing.filter(({ f, text }) => !PART[f] && !SAYS.test(text)).map(({ f }) => f)).toEqual([]);
  });

  it('or is part of what does', () => {
    expect(Object.keys(PART).filter((f) => !drawing.some((d) => d.f === f))).toEqual([]);
  });
});
