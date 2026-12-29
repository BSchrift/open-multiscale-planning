// The iPhone widgets draw with the app's tokens and font, copied into their Swift package since a widget can't read
// CSS. These keep the copies the same as the originals, so the widgets never drift from the app.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const widgets = join(import.meta.dirname, '../../../ios/App/MultiscaleWidgets/Sources/WidgetUI');
const css = readFileSync(join(import.meta.dirname, 'tokens.css'), 'utf8');
const swift = readFileSync(join(widgets, 'Tokens.swift'), 'utf8');

/** A theme's custom properties: the first rule after `start`, up to its closing brace. */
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

/** The Swift dictionary literal after `name:`. */
function swiftTheme(name: 'light' | 'dark', source = swift): Map<string, string> {
  const from = source.indexOf('= [', source.indexOf(`static let ${name}:`));
  const body = source.slice(from, source.indexOf(']', from));
  return new Map([...body.matchAll(/"([\w-]+)": (0x[0-9A-F]{8})/g)].map((m) => [m[1]!, m[2]!]));
}

describe('the widgets’ copy of the design tokens', () => {
  const light = theme(':root {');
  const dark = theme(":root:not([data-theme='light']) {");

  it('has each role the widgets draw with, in both themes, with tokens.css’s values', () => {
    for (const [name, values] of [
      ['light', light],
      ['dark', dark],
    ] as const) {
      const copy = swiftTheme(name);
      expect(copy.size, name).toBeGreaterThan(15);
      for (const [role, value] of copy) {
        const original = values.get(role) ?? light.get(role);
        expect(original, `${name} --${role} isn't in tokens.css`).toBeDefined();
        expect(value, `${name} --${role}`).toBe(rgba(original!));
      }
    }
  });
});

describe('the widgets’ kind edges', () => {
  const block = readFileSync(join(import.meta.dirname, '../components/ds/block.css'), 'utf8');

  it('have block.css’s border style for each kind, so only an Inbox item’s is dashed', () => {
    const parts = readFileSync(join(widgets, 'Parts.swift'), 'utf8');
    const styles = new Map([...parts.matchAll(/case \.(\w+): \.(solid|double|dotted|dashed)\n/g)].map((m) => [m[1]!, m[2]!]));
    expect([...styles.keys()].sort()).toEqual(['inbox', 'oneoff', 'planning', 'practice', 'project']);
    for (const [kind, style] of styles) {
      expect(block, `block.css has no .k-${kind}`).toContain(`.k-${kind} {`);
      const own = new RegExp(`\\.blk\\.k-${kind} \\{\\s*border-left-style: (\\w+);`).exec(block)?.[1];
      expect(style, kind).toBe(own ?? 'solid');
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

  it('draw each kind’s worked bar and aim at 3:1 on its wash track, in both themes', () => {
    for (const name of ['light', 'dark'] as const) {
      const copy = swiftTheme(name);
      const track = over(parse(copy.get('wash')!), parse(copy.get('card')!));
      for (const kind of ['project', 'practice', 'oneoff', 'ink-3']) {
        expect(contrast(parse(copy.get(kind)!), track), `${name} --${kind}`).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it('draw This week’s bars for the other days at 3:1 on the card, in both themes, since their heights are the chart (WCAG 1.4.11)', () => {
    const week = readFileSync(join(widgets, 'Week.swift'), 'utf8');
    const role = /\.fill\(day\.isToday \? palette\.\w+ : palette\.(\w+)\)/.exec(week)?.[1];
    expect(role).toBeDefined();
    const token = role!.replace(/([A-Z0-9])/g, '-$1').toLowerCase().replace(/(\D)(\d)/, '$1-$2');
    for (const name of ['light', 'dark'] as const) {
      const copy = swiftTheme(name);
      const card = parse(copy.get('card')!);
      expect(contrast(over(parse(copy.get(token)!), card), card), `${name} --${token}`).toBeGreaterThanOrEqual(3);
    }
  });
});

describe('the iPhone app’s native parts', () => {
  it('draw the duration wheel’s popover and the page’s ground with tokens.css’s values, in both themes', () => {
    const plugin = readFileSync(join(import.meta.dirname, '../../../ios/App/App/DurationPickerPlugin.swift'), 'utf8');
    for (const [name, values] of [
      ['light', theme(':root {')],
      ['dark', theme(":root:not([data-theme='light']) {")],
    ] as const) {
      const copy = swiftTheme(name, plugin);
      expect([...copy.keys()], name).toEqual(['raised', 'ground', 'ink', 'accent', 'line']);
      for (const [role, value] of copy) expect(value, `${name} --${role}`).toBe(rgba(values.get(role)!));
    }
  });
});

describe('the iPhone app’s launch', () => {
  const app = join(import.meta.dirname, '../../../ios/App/App');

  it('stands on the page’s own ground, light and dark, so the colour doesn’t step as the page draws', () => {
    expect(readFileSync(join(app, 'Base.lproj/LaunchScreen.storyboard'), 'utf8')).toContain('<color key="backgroundColor" name="Ground"/>');
    const asset = JSON.parse(readFileSync(join(app, 'Assets.xcassets/Ground.colorset/Contents.json'), 'utf8')) as {
      colors: { appearances?: { value: string }[]; color: { components: Record<'red' | 'green' | 'blue', string> } }[];
    };
    const hex = (dark: boolean) => {
      const { red, green, blue } = asset.colors.find((c) => (c.appearances?.[0]?.value === 'dark') === dark)!.color.components;
      return `#${[red, green, blue].map((v) => v.slice(2)).join('')}`.toLowerCase();
    };
    expect(hex(false)).toBe(theme(':root {').get('ground'));
    expect(hex(true)).toBe(theme(":root:not([data-theme='light']) {").get('ground'));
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
