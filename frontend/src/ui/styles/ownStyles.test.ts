import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { expect, it } from 'vitest';

// Each screen's code and styles load when it's first opened, so a component drawn there has to load its own. One that
// leans on another screen's looks right only once that screen has been opened: a practice's popup did, on Today.

const src = join(import.meta.dirname, '../..');
const files = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((file) => /\.(css|tsx?)$/.test(file) && !/\.(test|fuzz)\.|testing|^reference/.test(file));
const text = new Map(
  files.map((file) => {
    const all = readFileSync(join(src, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    return [file, file.endsWith('.css') ? all : all.replace(/^\s*\/\/.*$/gm, '')];
  }),
);
const found = (from: string, to: string) => {
  const path = relative(src, resolve(src, dirname(from), to));
  return ['', '.ts', '.tsx', '/index.ts', '/index.tsx'].map((end) => path + end).find((file) => text.has(file) && existsSync(join(src, file)));
};
const matches = (file: string, pattern: RegExp) => [...text.get(file)!.matchAll(pattern)].flatMap((m) => (m[1]!.startsWith('.') ? (found(file, m[1]!) ?? []) : []));
const loads = new Map(
  files.map((file) => [file, matches(file, file.endsWith('.css') ? /@import\s+(?:url\()?['"]([^'"]+)/g : /(?:^|\n)\s*(?:import|export)\s+(?!type\b)(?:[^'";]*?\sfrom\s+)?['"]([^'"]+)['"]/g)]),
);
/** A file and all that arrives with it. */
const with_ = (entry: string) => {
  const all = new Set([entry]);
  for (const file of all) loads.get(file)!.forEach((next) => all.add(next));
  return all;
};
/** Where each class is styled at all, and which are styled by themselves, not only inside something else's. */
const styledIn = new Map<string, Set<string>>();
const alone = new Set<string>();
for (const file of files.filter((f) => f.endsWith('.css'))) {
  for (const [, selectors] of text.get(file)!.matchAll(/([^{}]+)\{/g)) {
    // Not at the commas inside :is() and :where().
    for (const selector of selectors!.split(/,(?![^(]*\))/)) {
      const classes = [...selector.matchAll(/\.([a-zA-Z][\w-]*)/g)].map((m) => m[1]!);
      classes.forEach((name) => styledIn.set(name, (styledIn.get(name) ?? new Set()).add(file)));
      if (classes.length === 1) alone.add(classes[0]!);
    }
  }
}
const classesOf = (file: string) => {
  const names = [...text.get(file)!.matchAll(/className(?:=|:\s*)(?:"([^"]*)"|\{([^\n]*?)\}(?=[\s/>]))/g)].flatMap((m) =>
    m[1] !== undefined ? [m[1]] : [...m[2]!.matchAll(/'([^']*)'|`([^`]*)`/g)].map((q) => (q[1] ?? q[2]!).replace(/\$\{[^}]*\}/g, ' ')),
  );
  return new Set(names.flatMap((name) => name.split(/\s+/)));
};

/** A part of these files is drawn only where this sheet is loaded: the practices' line, a card on Plan alone. */
const onlyWith: Record<string, string> = { 'ui/screens/kept/Kept.tsx': 'ui/screens/plan/cards/cards.css' };

const always = with_('main.tsx');
const screens = [...new Set(files.filter((file) => /\.tsx?$/.test(file)).flatMap((file) => matches(file, /import\(\s*['"]([^'"]+)['"]\s*\)/g)))];

it('come with every screen that draws what they style', () => {
  expect(screens.length).toBeGreaterThan(15);
  const missing = [...screens, 'main.tsx'].flatMap((screen) => {
    const here = new Set([...always, ...with_(screen)]);
    return [...here]
      .filter((file) => file.endsWith('.tsx'))
      .flatMap((file) =>
        [...classesOf(file)]
          .filter((name) => alone.has(name) && ![...styledIn.get(name)!].some((css) => here.has(css) || onlyWith[file] === css))
          .map((name) => `${file}: .${name} is styled in ${[...styledIn.get(name)!].join(', ')}`),
      );
  });
  expect([...new Set(missing)].sort()).toEqual([]);
});
