import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { toastFault, toastOffences } from './toasts';

describe('a toast', () => {
  it.each([
    'Moved Call Sam to Later.',
    'Added 2 items to One offs.',
    'Answered Write the report with Partly, 30m left.',
    'Moved 3 blocks: 2 to other days, 1 to To schedule.',
    'Undid: Moved Call Sam to Later.',
    'Redid: Dropped Paint the fence.',
    'Saved Call Sam to Home.',
    'Saved your planning.',
    "Couldn't save Call Sam.",
    "Couldn't connect Google Calendar: access was removed.",
  ])('may say %s', (text) => expect(toastFault(text)).toBeNull());

  it.each([
    ['Practice added.', 'no past-tense verb first'],
    ['Link added.', 'no past-tense verb first'],
    ['Saved Call Sam.', 'no past-tense verb first'],
    ['Moved Call Sam. It runs at 2pm.', 'a second sentence'],
    ["Couldn't save that. Try again.", 'Try again'],
    ['Moved Call Sam', 'no full stop'],
  ])("may not say %s", (text, fault) => expect(toastFault(text)).toBe(fault));

  it('is read from every call that shows one, each way its words can come out', () => {
    const source = `const a = () => {
      toast.show(done ? 'Moved it.' : 'All moved.');
      void withUndo((w) => write(w), \`Practice \${name} added.\`, {});
    };`;
    expect(toastOffences('a.ts', source)).toEqual([
      { file: 'a.ts', line: 2, text: 'no past-tense verb first: All moved.' },
      { file: 'a.ts', line: 3, text: 'no past-tense verb first: Practice … added.' },
    ]);
  });
});

describe('the app', () => {
  it('says every toast as one sentence, its verb first', () => {
    const ui = join(import.meta.dirname, '..');
    const files = readdirSync(ui, { recursive: true, encoding: 'utf8' }).filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$|^styles\//.test(file));
    expect(files.flatMap((file) => toastOffences(file, readFileSync(join(ui, file), 'utf8'))).map((o) => `${o.file}:${o.line} ${o.text}`)).toEqual([]);
  });
});
