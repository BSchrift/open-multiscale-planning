import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TAG_COLOURS } from '../../core/tags';

const css = readFileSync(join(import.meta.dirname, 'tokens.css'), 'utf8');

/** The custom properties of the rule that starts at `at`. */
function rule(at: number): Map<string, string> {
  const body = css.slice(css.indexOf('{', at), css.indexOf('}', at)).replace(/\/\*[\s\S]*?\*\//g, '');
  return new Map([...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!.trim()]));
}

/** The first rule for a selector, alone or first of a list. */
function block(selector: string): Map<string, string> {
  const at = css.search(new RegExp(`^ *${selector.replace(/[[\]()]/g, '\\$&')}(,\\n[^{]*)? \\{`, 'm'));
  if (at < 0) throw new Error(`tokens.css has no ${selector} block`);
  return rule(at);
}

const light = block(':root');
const themes = {
  light,
  // The system's dark, unless Light was chosen; and Dark chosen on a light system. They must say the same thing.
  dark: block(":root:not([data-theme='light'])"),
  chosenDark: block(":root[data-theme='dark']"),
};
// Brown is the default. Orange and Blue say only what differs from it (Settings › Appearance › Colors).
const OTHERS = ['orange', 'blue'] as const;
const differs = (colors: (typeof OTHERS)[number]) => ({
  light: block(`[data-colors='${colors}']`),
  dark: block(`:root:not([data-theme='light'])[data-colors='${colors}']`),
  chosenDark: block(`:root[data-theme='dark'][data-colors='${colors}']`),
});
/** What each set draws with, light and dark. */
const sets = {
  brown: { light: themes.light, dark: themes.dark },
  ...(Object.fromEntries(
    OTHERS.map((colors) => [colors, { light: new Map([...themes.light, ...differs(colors).light]), dark: new Map([...themes.dark, ...differs(colors).dark]) }]),
  ) as Record<(typeof OTHERS)[number], { light: Map<string, string>; dark: Map<string, string> }>),
};

// The 29 colour roles, as docs/design.md lists them. A new one means a new role in the design, not a new shade.
const ROLES = [
  'ground', 'card', 'raised',
  'ink', 'ink-2', 'ink-3',
  'line',
  'accent', 'on-accent', 'accent-text', 'accent-mark', 'link', 'accent-tint', 'focus',
  'project', 'project-tint', 'project-ink', 'practice', 'practice-tint', 'practice-ink', 'oneoff', 'oneoff-tint', 'oneoff-ink', 'placing', 'on-placing',
  'danger', 'warn', 'ok', 'ink-action',
];
// Colours made from the roles: [name, the colour, its strength, or for an opaque mix the colour mixed into the second].
const DERIVED: [string, string, number, string?][] = [
  ['hairline', 'ink', 0.11],
  ['wash', 'ink', 0.07],
  ['pressed', 'ink', 0.13],
  ['accent-hover', 'ink', 0.18, 'accent'],
  ['danger-tint', 'danger', 0.14],
  ['warn-tint', 'warn', 0.14],
  ['ok-tint', 'ok', 0.14],
  ['placing-tint', 'placing', 0.16],
  ['veil', 'ground', 0.7],
];
const EFFECTS = ['shadow-1', 'shadow-2', 'shadow-3', 'scrim', 'check'];
// The eight tag colours, each an ink and the fill under it: 16 roles, drawn only inside a tag's pill.
const TAGS = TAG_COLOURS.flatMap((colour) => [`tag-${colour}`, `tag-${colour}-fill`]);
const colourNames = [...ROLES, ...TAGS, ...DERIVED.map(([name]) => name), ...EFFECTS].map((name) => `--${name}`);

type Rgba = [number, number, number, number];
function parse(colour: string): Rgba {
  const hex = colour.slice(1);
  const full = hex.length === 3 ? [...hex].map((c) => c + c).join('') : hex;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16));
  return [r!, g!, b!, full.length === 8 ? parseInt(full.slice(6), 16) / 255 : 1];
}
/** A colour laid over an opaque one, as the screen shows it. */
function over([r, g, b, a]: Rgba, [R, G, B]: Rgba): Rgba {
  return [r * a + R * (1 - a), g * a + G * (1 - a), b * a + B * (1 - a), 1];
}
// WCAG 2 relative luminance and contrast ratio.
function luminance([r, g, b]: Rgba): number {
  const [R, G, B] = [r, g, b].map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * R! + 0.7152 * G! + 0.0722 * B!;
}
const contrast = (a: Rgba, b: Rgba) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
};
// CIE76 colour difference, through Lab: under about 3 two colours can't be told apart by eye.
function lab([r, g, b]: Rgba): [number, number, number] {
  const lin = [r, g, b].map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  const xyz = [
    (0.4124 * lin[0] + 0.3576 * lin[1] + 0.1805 * lin[2]) / 0.95047,
    0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2],
    (0.0193 * lin[0] + 0.1192 * lin[1] + 0.9505 * lin[2]) / 1.08883,
  ].map((t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116)) as [number, number, number];
  return [116 * xyz[1] - 16, 500 * (xyz[0] - xyz[1]), 200 * (xyz[1] - xyz[2])];
}
const deltaE = (a: Rgba, b: Rgba) => Math.hypot(...lab(a).map((v, i) => v - lab(b)[i]!));

const BODY = 4.5;
const PART = 3;
// A tag's name on its pill: well past the body bar, since pills are drawn as small as Caption.
const TAG_NAME = 6.5;
// [text or part, the surface it sits on, the least contrast it needs]. A derived colour is laid over the card.
const PAIRS: [string, string, number][] = [
  ...['ground', 'card', 'raised', 'wash', 'pressed', 'accent-tint'].map((bg): [string, string, number] => ['ink', bg, BODY]),
  ...['ground', 'card', 'raised', 'wash'].map((bg): [string, string, number] => ['ink-2', bg, BODY]),
  ...['ground', 'card', 'raised', 'wash', 'pressed', 'accent-tint', 'project-tint', 'practice-tint', 'oneoff-tint'].map((bg): [string, string, number] => ['ink-3', bg, BODY]),
  ...['ground', 'card', 'raised', 'accent-tint'].map((bg): [string, string, number] => ['accent-text', bg, BODY]),
  ...['ground', 'card', 'raised', 'wash', 'pressed'].map((bg): [string, string, number] => ['link', bg, BODY]),
  ['on-accent', 'accent', BODY],
  ['on-accent', 'accent-hover', BODY],
  ['project-ink', 'project-tint', BODY],
  ['project-ink', 'accent-tint', BODY],
  ['project-ink', 'card', BODY],
  ['practice-ink', 'practice-tint', BODY],
  ['oneoff-ink', 'oneoff-tint', BODY],
  // Words are written on the block being placed, and never on a kind's own colour.
  ['on-placing', 'placing', BODY],
  ['ink', 'placing-tint', BODY],
  // The time a dragged card would land at, on the card.
  ...['project-tint', 'practice-tint', 'oneoff-tint'].map((bg): [string, string, number] => ['ink', bg, BODY]),
  ...['card', 'ground', 'danger-tint'].map((bg): [string, string, number] => ['danger', bg, BODY]),
  ...['card', 'ground', 'wash', 'warn-tint'].map((bg): [string, string, number] => ['warn', bg, BODY]),
  ...['card', 'ok-tint'].map((bg): [string, string, number] => ['ok', bg, BODY]),
  // Done and Delete's words, on the wash a button takes on hover.
  ['ok', 'wash', BODY],
  ['danger', 'wash', BODY],
  // A confirming Delete is filled; the toast is the reverse of the page, with Undo in its own colour.
  ['card', 'danger', BODY],
  ['card', 'ink', BODY],
  ['ground', 'ink', BODY],
  ['ink-action', 'ink', BODY],
  // Control boundaries, focus rings, kind edges, bars and meters: 3:1 against what's beside them.
  ...['card', 'ground', 'raised'].map((bg): [string, string, number] => ['line', bg, PART]),
  ...['card', 'ground', 'raised'].map((bg): [string, string, number] => ['focus', bg, PART]),
  ['accent', 'card', PART],
  ['accent', 'raised', PART],
  ['accent', 'accent-tint', PART],
  ['accent', 'wash', PART],
  // Sliders, switches, ticked boxes, rings, the line at now and a quiet button's mark, on what each sits on; and the tick.
  ...['card', 'ground', 'raised', 'wash', 'accent-tint', 'project-tint', 'practice-tint', 'oneoff-tint'].map((bg): [string, string, number] => ['accent-mark', bg, PART]),
  ['on-accent', 'accent-mark', PART],
  ...['project', 'practice', 'oneoff'].flatMap((kind): [string, string, number][] => [
    [kind, 'card', PART],
    [kind, `${kind}-tint`, PART],
    [kind, 'wash', PART],
  ]),
  ['placing', 'card', PART],
  ['placing', 'accent-tint', PART],
  ...['warn', 'ok', 'danger'].map((part): [string, string, number] => [part, 'wash', PART]),
  // A tag's name on its fill, and the focus ring of a pill's remove button, or of a pill chosen to remove, on that fill.
  ...TAG_COLOURS.flatMap((colour): [string, string, number][] => [
    [`tag-${colour}`, `tag-${colour}-fill`, TAG_NAME],
    ['focus', `tag-${colour}-fill`, PART],
  ]),
];

// [text, a translucent surface, the opaque one under it, the least contrast it needs]: the pairs drawn on a raised
// sheet, menu or popover, or straight on the ground, rather than on a card.
const OVER: [string, string, string, number][] = [
  // A row under the pointer or pressed, in a menu, a popover or a sheet, with its meta text.
  ...['ink', 'ink-2', 'ink-3', 'accent-text', 'link'].map((fg): [string, string, string, number] => [fg, 'wash', 'raised', BODY]),
  ...['ink', 'ink-2'].map((fg): [string, string, string, number] => [fg, 'pressed', 'raised', BODY]),
  ['danger', 'danger-tint', 'raised', BODY],
  ['ok', 'ok-tint', 'raised', BODY],
  ['warn', 'warn-tint', 'raised', BODY],
  ['warn', 'warn-tint', 'ground', BODY],
  ['ink-3', 'wash', 'ground', BODY],
  // The lit row's edge in a menu or a list, on the row's wash and beside it on the menu.
  ['focus', 'wash', 'raised', PART],
];

describe('the colour tokens', () => {
  it('are the 29 roles, the 16 tag colours, the colours derived from the roles and the shadows, in dark under the same names', () => {
    const colours = [...light.keys()];
    expect(colours.sort()).toEqual([...colourNames].sort());
    expect([...themes.dark.keys()].sort()).toEqual(colours.sort());
    expect(themes.chosenDark).toEqual(themes.dark);
  });

  // A role a set names only in light would keep its light value in dark, over Brown's.
  it.each(OTHERS)('in %s differ from Brown in the same colours in light and dark, and in each more than in name', (colors) => {
    const set = differs(colors);
    expect([...set.dark.keys()]).toEqual([...set.light.keys()]);
    expect(set.chosenDark).toEqual(set.dark);
    for (const name of set.light.keys()) {
      expect(colourNames).toContain(name);
      expect([set.light.get(name), set.dark.get(name)], name).not.toEqual([themes.light.get(name), themes.dark.get(name)]);
    }
  });

  // An unknown name draws nothing, silently: a branch from before the roles, using an old name, has to fail here.
  it('are the only custom properties used, beside the ones the app sets itself', () => {
    const src = join(import.meta.dirname, '../..');
    const files = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((file) => /\.(css|tsx?)$/.test(file) && !/\.test\.tsx?$/.test(file));
    const text = files.map((file) => readFileSync(join(src, file), 'utf8')).join('\n');
    const defined = new Set([...text.matchAll(/(--[\w-]+)\s*:|['"`](--[\w-]+)['"`]/g)].map((m) => m[1] ?? m[2]));
    // A name built in a template, such as var(--fs-${style}), is checked where its whole names are listed.
    const used = [...text.matchAll(/var\((--[\w-]+)(\$\{)?/g)].filter((m) => !m[2]).map((m) => m[1]!);
    const unknown = [...new Set(used)].filter((name) => !defined.has(name));
    expect(unknown).toEqual([]);
  });

  // The Mac app's window is drawn in --ground before the page is, so a resize or a reload never flashes another colour.
  // Electron's main process can't read the stylesheet, so it keeps a copy, which has to stay the same. Settings ›
  // Appearance reaches it through nativeTheme.themeSource, which shouldUseDarkColors follows.
  it("give the Mac app's window the ground of each theme", () => {
    const main = readFileSync(join(import.meta.dirname, '../../../electron/main.ts'), 'utf8');
    const [dark, light] = /shouldUseDarkColors \? '(#[0-9a-f]{6})' : '(#[0-9a-f]{6})'/.exec(main)?.slice(1) ?? [];
    for (const set of Object.values(sets)) expect([light, dark]).toEqual([set.light.get('--ground'), set.dark.get('--ground')]);
  });

  // The browser's bars around the page, and the iPhone's launch screen before it.
  it('give the page around the app, and the launch screen, the ground of each theme', () => {
    const frontend = join(import.meta.dirname, '../../..');
    const ground = [themes.light.get('--ground'), themes.dark.get('--ground')];
    const metas = [...readFileSync(join(frontend, 'index.html'), 'utf8').matchAll(/<meta name="theme-color" content="(#[0-9a-f]{6})"/g)];
    expect(metas.map((m) => m[1])).toEqual(ground);
    const { colors } = JSON.parse(readFileSync(join(frontend, 'ios/App/App/Assets.xcassets/Ground.colorset/Contents.json'), 'utf8')) as {
      colors: { color: { components: Record<'red' | 'green' | 'blue', string> } }[];
    };
    const hex = (c: string) => c.slice(2).toLowerCase();
    expect(colors.map(({ color: { components: c } }) => `#${hex(c.red)}${hex(c.green)}${hex(c.blue)}`)).toEqual(ground);
  });

  // The Mac's quick capture window has a page of its own, with nothing of the app's in it, so it keeps a copy too.
  it("give the Mac's quick capture window its colours, in each theme", () => {
    const [light, dark] = readFileSync(join(import.meta.dirname, '../../../electron/capture.css'), 'utf8').split('@media (prefers-color-scheme: dark)');
    for (const [theme, rules] of [['light', light], ['dark', dark]] as const) {
      const used = [...rules!.matchAll(/(background|color): (#[0-9a-f]+)/g)].map((m) => `${m[1]} ${m[2]}`);
      const roles = [['background', 'raised'], ['color', 'ink'], ['color', 'ink-3'], ['color', 'danger']] as const;
      const drawn = (set: Map<string, string>) => roles.map(([prop, role]) => `${prop} ${set.get(`--${role}`)}`);
      // Brown's, then the one Blue changes. Orange changes none.
      expect(used, theme).toEqual([...drawn(themes[theme]), ...drawn(sets.blue[theme]).filter((c) => !drawn(themes[theme]).includes(c))]);
      expect(rules, theme).toContain(`[data-colors='blue'] [data-problem] {`);
      expect(drawn(sets.orange[theme]), theme).toEqual(drawn(themes[theme]));
    }
  });

  it('set the matching color-scheme, so scrollbars and form controls follow', () => {
    expect(css).toMatch(/:root,\n\[data-colors\] \{\s*color-scheme: light;/);
    expect(css).toMatch(/:root:not\(\[data-theme='light'\]\) \[data-colors\] \{\s*color-scheme: dark;/);
    expect(css).toMatch(/:root\[data-theme='dark'\] \[data-colors\] \{\s*color-scheme: dark;/);
  });

  describe.each(
    (['brown', ...OTHERS] as const).flatMap((colors) => (['light', 'dark'] as const).map((theme) => [colors, theme] as const)),
  )('in %s, %s', (colors, theme) => {
    const raw = (name: string) => sets[colors][theme].get(`--${name}`) ?? '';
    const card = () => parse(raw('card'));
    const colour = (name: string) => over(parse(raw(name)), card());

    it.each([...ROLES, ...TAGS])('give the role %s one opaque colour', (role) => {
      expect(raw(role)).toMatch(/^#([0-9a-f]{3}|[0-9a-f]{6})$/);
    });

    it.each(DERIVED)('derive %s from %s at %s', (name, from, strength, into) => {
      const base = parse(raw(from));
      if (into) {
        const want = over([base[0], base[1], base[2], strength], parse(raw(into)));
        expect(deltaE(parse(raw(name)), want)).toBeLessThan(1);
      } else {
        expect(raw(name)).toMatch(/^#[0-9a-f]{8}$/);
        const [r, g, b, a] = parse(raw(name));
        expect([r, g, b]).toEqual(base.slice(0, 3));
        expect(a).toBeCloseTo(strength, 2);
      }
    });

    // Two roles closer than that can't be told apart, so one of them is a shade nobody can choose between.
    it('keep roles apart by ΔE 5, unless one is the other', () => {
      const close = ROLES.flatMap((a, i) =>
        ROLES.slice(i + 1).flatMap((b) => {
          const d = deltaE(parse(raw(a)), parse(raw(b)));
          return d > 0.5 && d < 5 ? [`${a} ~ ${b} (${d.toFixed(1)})`] : [];
        }),
      );
      expect(close).toEqual([]);
    });

    // Dark has real steps between the ground, cards and raised sheets, so each reads as above the last.
    if (theme === 'dark') {
      it('step up from the ground to cards to raised surfaces', () => {
        expect(luminance(parse(raw('card')))).toBeGreaterThan(luminance(parse(raw('ground'))));
        expect(luminance(parse(raw('raised')))).toBeGreaterThan(luminance(parse(raw('card'))));
        expect(contrast(parse(raw('card')), parse(raw('ground')))).toBeGreaterThanOrEqual(1.15);
        expect(contrast(parse(raw('raised')), parse(raw('card')))).toBeGreaterThanOrEqual(1.15);
      });
    }

    it.each(PAIRS)('%s on %s meets %s:1', (fg, bg, least) => {
      const surface = colour(bg);
      expect(contrast(over(parse(raw(fg)), surface), surface)).toBeGreaterThanOrEqual(least);
    });

    // A calendar block outside the tag filter keeps its state's fill under the veil, the ground at 70%, with its title
    // and its pills' names drawn above it in ink-3 (docs/design.md, Calendar blocks).
    const VEILED = ['project-tint', 'practice-tint', 'oneoff-tint', 'wash', 'pressed', 'card', ...TAG_COLOURS.map((colour) => `tag-${colour}-fill`)];
    it.each(VEILED)('draw ink-3 on a veiled %s at 4.5:1', (fill) => {
      const veiled = over(parse(raw('veil')), colour(fill));
      expect(contrast(over(parse(raw('ink-3')), veiled), veiled)).toBeGreaterThanOrEqual(BODY);
    });

    it.each(OVER)('%s on %s over %s meets %s:1', (fg, bg, under, least) => {
      const surface = over(parse(raw(bg)), parse(raw(under)));
      expect(contrast(over(parse(raw(fg)), surface), surface)).toBeGreaterThanOrEqual(least);
    });

    it('draw the checkbox tick in the colour on the accent', () => {
      expect(/stroke='([^']+)'/.exec(raw('check'))?.[1]?.replace('%23', '#')).toBe(raw('on-accent'));
    });

    // The focus ring around a toast's button sits on the toast, which is ink, so the usual ring won't do.
    it.each(['.toastact', '.pktoast button'])('ring a focused %s at 3:1 on its toast', (button) => {
      const rules = readFileSync(join(import.meta.dirname, 'shell.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').split('}');
      const rule = rules.find((r) => r.split('{')[0]!.split(',').some((s) => s.trim() === `${button}:focus-visible`));
      const ring = /outline-color: var\(--([\w-]+)\)/.exec(rule ?? '')?.[1] ?? 'focus';
      expect(contrast(parse(raw(ring)), parse(raw('ink')))).toBeGreaterThanOrEqual(PART);
    });

    // The hour sliders' handles drop the usual ring for one drawn round the handle, so that ring has to show on the card.
    it('ring a focused hour handle at 3:1 on its card', () => {
      const sheet = readFileSync(join(import.meta.dirname, '../screens/settings/settings.css'), 'utf8');
      const rings = [...sheet.matchAll(/:focus-visible::-(?:webkit-slider|moz-range)-thumb\s*\{[^}]*radial-gradient\(([^;]*)\);/g)].map(
        (m) => [...m[1]!.matchAll(/var\(--([\w-]+)\)/g)].at(-1)![1]!,
      );
      expect(rings).toHaveLength(2);
      for (const ring of rings) expect(contrast(colour(ring), card())).toBeGreaterThanOrEqual(PART);
    });

    // The browsers' own slider tracks fall under 3:1, and in dark all but vanish, so every slider draws its own.
    it('draw every slider’s track, and its part before the handle, at 3:1 on cards and sheets', () => {
      const sheet = readFileSync(join(import.meta.dirname, 'shell.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
      const rule = (part: string) => new RegExp(`input\\[type='range'\\][^{,]*::${part}\\s*\\{([^}]*)\\}`).exec(sheet)?.[1] ?? '';
      const gradient = /border-image:\s*linear-gradient\(([^;]*)\)/.exec(rule('-webkit-slider-thumb'))?.[1] ?? '';
      const parts = [...gradient.matchAll(/var\(--([\w-]+)\)/g)].map((m) => m[1]!);
      expect(parts).toHaveLength(2);
      // Firefox draws the same two from its own parts.
      expect(['-moz-range-progress', '-moz-range-track'].map((part) => /background:\s*var\(--([\w-]+)\)/.exec(rule(part))?.[1])).toEqual(parts);
      for (const bg of ['card', 'raised']) {
        for (const part of parts) expect(contrast(over(parse(raw(part)), parse(raw(bg))), parse(raw(bg))), `${part} on ${bg}`).toBeGreaterThanOrEqual(PART);
      }
    });

    // An icon button has no fill and no outline, so its icon is what has to show.
    it('draw every icon button at 3:1 on its card', () => {
      const ui = join(import.meta.dirname, '..');
      const sheets = readdirSync(ui, { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.css'));
      const colours = sheets.flatMap((file) =>
        readFileSync(join(ui, file), 'utf8')
          .replace(/\/\*[\s\S]*?\*\//g, '')
          .split('}')
          .filter((rule) => /\.btn-icon(?![\w-])(?![^{]*:(disabled|hover))[^{]*\{/.test(rule))
          .flatMap((rule) => [...rule.matchAll(/(?:^|[;{\s])color:\s*var\(--([\w-]+)\)/g)].map((m) => `${file}: ${m[1]}`)),
      );
      expect(colours.length).toBeGreaterThan(0);
      expect(colours.filter((c) => contrast(colour(c.split(': ')[1]!), card()) < PART)).toEqual([]);
    });
  });
});

// The design's budget (docs/design.md): a new size, space or layer means changing the design, not adding a token.
describe('the scales', () => {
  // In a rule of their own, so a swatch wearing a set of colours keeps the page's sizes; the shadows are colours'.
  const scales = new Map([...light, ...rule(css.indexOf('\n:root {'))]);
  const names = (prefix: string) => [...scales.keys()].filter((name) => name.startsWith(prefix));
  const px = (name: string) => Number(/^(\d+)px$/.exec(scales.get(name) ?? '')?.[1]);

  it('hold seven text styles, each a size and a line height, at two weights', () => {
    const styles = ['display', 'title', 'heading', 'body', 'label', 'meta', 'caption'];
    expect(names('--fs-')).toEqual(styles.map((s) => `--fs-${s}`));
    expect(names('--lh-')).toEqual(styles.map((s) => `--lh-${s}`));
    expect(names('--fw-').map((name) => scales.get(name))).toEqual(['400', '600']);
    // Nothing under 12px, on any layout.
    expect(Math.min(...names('--fs-').map(px))).toBe(12);
  });

  it('space in eight steps on the 4px grid, each named by its multiple of 4', () => {
    const steps = names('--space-');
    expect(steps).toHaveLength(8);
    for (const step of steps) expect(px(step)).toBe(Number(step.slice('--space-'.length)) * 4);
  });

  it('round by role: four radii, the pill and the circle', () => {
    expect(names('--radius-')).toEqual(['--radius-block', '--radius-control', '--radius-card', '--radius-sheet', '--radius-pill', '--radius-circle']);
  });

  it('size taps, icons and the clear check: one mark, growing with phone text to 96px', () => {
    expect([...names('--tap'), ...names('--icon-'), ...names('--mark')]).toEqual(['--tap', '--tap-compact', '--icon-sm', '--icon-md', '--icon-lg', '--icon-stroke', '--mark']);
    expect(scales.get('--mark')).toBe('min(calc(64 * var(--pt)), 96px)');
    // Set again where phone text sets --pt, as the text styles are, so the mark follows the text size there.
    expect(css.slice(css.indexOf("[data-layout='phone'] {"))).toMatch(/--mark: min\(calc\(64 \* var\(--pt\)\), 96px\)/);
  });

  it('lift with three shadows, stack in six named layers, and move in three durations', () => {
    expect(names('--shadow-')).toHaveLength(3);
    const layers = names('--z-').map((name) => Number(scales.get(name)));
    expect(layers).toHaveLength(6);
    expect([...layers].sort((a, b) => a - b)).toEqual(layers);
    const durations = names('--dur-').map((name) => Number(/^(\d+)ms$/.exec(scales.get(name)!)?.[1]));
    expect(durations).toHaveLength(3);
    // Transitions take 250ms or less.
    expect(Math.max(...durations)).toBeLessThanOrEqual(250);
  });

  it('give phone text its larger sizes, following the iPhone text-size setting in the app', () => {
    const phone = css.slice(css.indexOf("[data-layout='phone'] {"));
    expect(phone).toMatch(/--fs-body: calc\(17 \* var\(--pt\)\)/);
    expect(css).toMatch(/:root\[data-platform='ios'\] \{\s*font: -apple-system-body;\s*--pt: calc\(1rem \/ 17\);/);
    expect(scales.get('--pt')).toBe('1px');
  });
});
