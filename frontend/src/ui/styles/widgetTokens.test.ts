// The iPhone widgets draw with the app's tokens and font, copied into their Swift package since a widget can't read
// CSS. These keep the copies the same as the originals, so the widgets never drift from the app.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const widgets = join(import.meta.dirname, '../../../ios/App/MultiscaleWidgets/Sources/WidgetUI');
const css = readFileSync(join(import.meta.dirname, 'tokens.css'), 'utf8');
const swift = readFileSync(join(widgets, 'Tokens.swift'), 'utf8');

/** Brown's custom properties, the default, in one theme: the first rule after `start`, up to its closing brace. */
function theme(start: string): Map<string, string> {
  const from = css.indexOf(start);
  const body = css.slice(css.indexOf('{', from + start.length - 1) + 1, css.indexOf('}', from));
  return new Map([...body.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!.trim()]));
}

/** #fff, #1e2126 or #1e21261c as the Swift file writes it, 0xRRGGBBAA. */
function rgba(hex: string): string {
  const h = hex.slice(1);
  const full = h.length === 3 ? [...h].map((c) => c + c).join('') : h;
  return `0x${(full.length === 6 ? `${full}ff` : full).toUpperCase()}`;
}

/** What each set draws with in tokens.css, light and dark: Brown's, with what the set changes over it. */
const sets = (['brown', 'orange', 'blue'] as const).flatMap((colors) => {
  const [light, dark] = [theme(':root,\n'), theme(":root:not([data-theme='light']),\n")];
  const own = (start: string) => (colors === 'brown' ? [] : [...theme(start)]);
  return [
    { colors, name: 'light' as const, values: new Map([...light, ...own(`\n[data-colors='${colors}'] {`)]) },
    { colors, name: 'dark' as const, values: new Map([...light, ...dark, ...own(`:root[data-theme='dark'][data-colors='${colors}'],\n`)]) },
  ];
});

/** A set's roles in one theme as a Swift file has them: `light` or `dark`, with the set's own, such as `blueLight`, over it. */
function swiftSet(colors: 'brown' | 'orange' | 'blue', name: 'light' | 'dark', source = swift): Map<string, string> {
  const own = `${colors}${name === 'light' ? 'Light' : 'Dark'}`;
  return new Map([...swiftTheme(name, source), ...(source.includes(`static let ${own}:`) ? swiftTheme(own, source) : [])]);
}

/** The Swift dictionary literal after `name:`. */
function swiftTheme(name: string, source = swift): Map<string, string> {
  const from = source.indexOf('= [', source.indexOf(`static let ${name}:`));
  const body = source.slice(from, source.indexOf(']', from));
  return new Map([...body.matchAll(/"([\w-]+)": (0x[0-9A-F]{8})/g)].map((m) => [m[1]!, m[2]!]));
}

describe('the widgets’ copy of the design tokens', () => {
  it.each(sets)('has each role the widgets draw with, in $colors, $name, with tokens.css’s values', ({ colors, name, values }) => {
    const copy = swiftSet(colors, name);
    expect(copy.size).toBe(swiftTheme('light').size);
    expect(copy.size).toBeGreaterThan(15);
    for (const [role, value] of copy) {
      const original = values.get(role);
      expect(original, `--${role} isn't in tokens.css`).toBeDefined();
      expect(value, `--${role}`).toBe(rgba(original!));
    }
  });
});

describe('the widgets’ colours', () => {
  type Rgba = [number, number, number, number];
  const parse = (hex: string): Rgba => [0, 2, 4, 6].map((i, n) => parseInt(hex.slice(2 + i, 4 + i), 16) / (n === 3 ? 255 : 1)) as Rgba;
  const over = ([r, g, b, a]: Rgba, [R, G, B]: Rgba): Rgba => [r * a + R * (1 - a), g * a + G * (1 - a), b * a + B * (1 - a), 1];
  const luminance = (c: Rgba) => {
    const [r, g, b] = c.slice(0, 3).map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  const contrast = (a: Rgba, b: Rgba) => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi! + 0.05) / (lo! + 0.05);
  };

  it('draw This week’s bars for the other days at 3:1 on the card, in each set and theme, since their heights are the chart (WCAG 1.4.11)', () => {
    const week = readFileSync(join(widgets, 'Week.swift'), 'utf8');
    const role = /\.fill\(day\.isToday \? palette\.\w+ : palette\.(\w+)\)/.exec(week)?.[1];
    expect(role).toBeDefined();
    const token = role!.replace(/([A-Z0-9])/g, '-$1').toLowerCase().replace(/(\D)(\d)/, '$1-$2');
    for (const { colors, name } of sets) {
      const copy = swiftSet(colors, name);
      const card = parse(copy.get('card')!);
      expect(contrast(over(parse(copy.get(token)!), card), card), `${colors} ${name} --${token}`).toBeGreaterThanOrEqual(3);
    }
  });
});

describe('the iPhone app’s duration wheel', () => {
  it('draws its popover, and what’s past the page’s foot over the keyboard, with tokens.css’s values, in each set and theme', () => {
    const plugin = readFileSync(join(import.meta.dirname, '../../../ios/App/App/DurationPickerPlugin.swift'), 'utf8');
    for (const { colors, name, values } of sets) {
      const copy = swiftSet(colors, name, plugin);
      expect([...copy.keys()], name).toEqual(['raised', 'ground', 'ink', 'accent']);
      for (const [role, value] of copy) expect(value, `${colors} ${name} --${role}`).toBe(rgba(values.get(role)!));
    }
  });
});

describe('the widgets’ font', () => {
  it('is the file the web app loads, with its licence beside it', () => {
    const fontsource = join(import.meta.dirname, '../../../node_modules/@fontsource-variable/instrument-sans');
    for (const file of ['instrument-sans-latin-wght-normal.woff2', 'instrument-sans-latin-ext-wght-normal.woff2']) {
      expect(readFileSync(join(widgets, 'Fonts', file)).equals(readFileSync(join(fontsource, 'files', file))), file).toBe(true);
    }
    expect(readFileSync(join(widgets, 'Fonts', 'OFL.txt'), 'utf8')).toContain('SIL Open Font License');
  });
});
