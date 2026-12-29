import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TAG_COLOURS } from '../../core/tags';

const css = readFileSync(join(import.meta.dirname, 'tokens.css'), 'utf8');

function block(selector: string): Map<string, string> {
  const at = css.indexOf(`${selector} {`);
  if (at < 0) throw new Error(`tokens.css has no ${selector} block`);
  const body = css.slice(at, css.indexOf('}', at)).replace(/\/\*[\s\S]*?\*\//g, '');
  return new Map([...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!.trim()]));
}

const light = block(':root');
const themes = {
  light,
  // The system's dark, unless Light was chosen; and Dark chosen on a light system. They must say the same thing.
  dark: block(":root:not([data-theme='light'])"),
  chosenDark: block(":root[data-theme='dark']"),
};

// The 27 colour roles, as docs/design.md lists them. A new one means a new role in the design, not a new shade.
const ROLES = [
  'ground', 'card', 'raised',
  'ink', 'ink-2', 'ink-3',
  'line',
  'accent', 'on-accent', 'accent-text', 'accent-tint', 'focus',
  'project', 'project-tint', 'project-ink', 'practice', 'practice-tint', 'practice-ink', 'oneoff', 'oneoff-tint', 'oneoff-ink', 'on-kind', 'placing',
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
];
const EFFECTS = ['shadow-1', 'shadow-2', 'shadow-3', 'scrim', 'check'];
// The disabled look's own colours, the values of a role or a derived colour, kept apart so Increase Contrast leaves them.
const DISABLED: [string, string][] = [
  ['disabled-ink', 'ink-3'],
  ['disabled-edge', 'hairline'],
];
// The eight tag colours, each an ink and the fill under it: 16 roles, drawn only inside a tag's pill.
const TAGS = TAG_COLOURS.flatMap((colour) => [`tag-${colour}`, `tag-${colour}-fill`]);
const colourNames = [...ROLES, ...TAGS, ...DERIVED.map(([name]) => name), ...DISABLED.map(([name]) => name), ...EFFECTS].map((name) => `--${name}`);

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
  ['ink-2', 'accent-tint', BODY],
  ...['ground', 'card', 'raised', 'wash', 'pressed', 'accent-tint', 'project-tint', 'practice-tint', 'oneoff-tint'].map((bg): [string, string, number] => ['ink-3', bg, BODY]),
  ...['ground', 'card', 'raised', 'accent-tint'].map((bg): [string, string, number] => ['accent-text', bg, BODY]),
  ['on-accent', 'accent', BODY],
  ['on-accent', 'accent-hover', BODY],
  ['project-ink', 'project-tint', BODY],
  ['project-ink', 'accent-tint', BODY],
  ['project-ink', 'card', BODY],
  ['practice-ink', 'practice-tint', BODY],
  ['oneoff-ink', 'oneoff-tint', BODY],
  ...['project', 'practice', 'oneoff', 'placing'].map((bg): [string, string, number] => ['on-kind', bg, BODY]),
  ['ink', 'placing-tint', BODY],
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
  // A field's placeholder, on a field and on a sheet.
  ['ink-3', 'card', BODY],
  ['ink-3', 'raised', BODY],
  // A keycap inside a primary button, in the button's own ink.
  ['on-accent', 'accent', BODY],
  // The chosen segment and chip (Chip's look), and an unchosen segment on Segmented's track.
  ['accent-text', 'accent-tint', BODY],
  ['ink-2', 'wash', BODY],
  // A tooltip: card-coloured text on ink, as the toast takes.
  ['card', 'ink', BODY],
  // The Overdue pill, and a Delete in danger ink on a menu or sheet.
  ['danger', 'danger-tint', BODY],
  ['danger', 'raised', 5.7],
  // The chosen look's edge on Segmented's track, and the edges the stretch's band and the this-week column draw on a
  // timeline's track.
  ['accent-text', 'wash', PART],
  ['line', 'wash', PART],
  // Control boundaries, focus rings, kind edges, bars and meters: 3:1 against what's beside them.
  ...['card', 'ground', 'raised'].map((bg): [string, string, number] => ['line', bg, PART]),
  ...['card', 'ground', 'raised'].map((bg): [string, string, number] => ['focus', bg, PART]),
  ['accent', 'card', PART],
  // The lit row's edge in a menu or a list, beside its tint, on the raised menu.
  ['accent', 'raised', PART],
  ['accent', 'accent-tint', PART],
  ['accent', 'wash', PART],
  ...['project', 'practice', 'oneoff'].flatMap((kind): [string, string, number][] => [
    [kind, 'card', PART],
    [kind, `${kind}-tint`, PART],
    [kind, 'wash', PART],
  ]),
  ['placing', 'card', PART],
  ['placing', 'accent-tint', PART],
  ...['warn', 'ok', 'danger'].map((part): [string, string, number] => [part, 'wash', PART]),
  // Every chart and meter fill, at full strength, against the --wash track and the card it sits on.
  ...['project', 'practice', 'oneoff', 'accent', 'ok', 'warn', 'danger'].flatMap((fill): [string, string, number][] => [
    [fill, 'wash', PART],
    [fill, 'card', PART],
  ]),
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
  ...['ink', 'ink-2', 'ink-3', 'accent-text'].map((fg): [string, string, string, number] => [fg, 'wash', 'raised', BODY]),
  ...['ink', 'ink-2'].map((fg): [string, string, string, number] => [fg, 'pressed', 'raised', BODY]),
  ['danger', 'danger-tint', 'raised', BODY],
  ['ok', 'ok-tint', 'raised', BODY],
  ['warn', 'warn-tint', 'raised', BODY],
  ['warn', 'warn-tint', 'ground', BODY],
  ['ink-3', 'wash', 'ground', BODY],
  // The current place, on a page's own ground: the sidebar, and a strip.
  ['ink', 'wash', 'ground', BODY],
];

describe('the colour tokens', () => {
  it('are the 27 roles, the 16 tag colours, the colours derived from the roles and the shadows, in dark under the same names', () => {
    const colours = [...light.keys()].filter((name) => !/^--(font|fw-|fs-|lh-|space-|radius-|border-|edge|tap|icon-|mark|meter-h|toast-h|z-|dur-|ease|motion-|pt)/.test(name));
    expect(colours.sort()).toEqual([...colourNames].sort());
    expect([...themes.dark.keys()].sort()).toEqual(colours.sort());
    expect(themes.chosenDark).toEqual(themes.dark);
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
    expect([light, dark]).toEqual([themes.light.get('--ground'), themes.dark.get('--ground')]);
  });

  // The Mac capture panel is a page of its own with no access to the app's stylesheet, so it keeps a copy of the tokens it
  // draws with, the same in each theme, and the app's font.
  it("give the Mac capture panel the app's raised surface, edge, ink, danger and Heading type, in each theme", () => {
    const panel = readFileSync(join(import.meta.dirname, '../../../electron/capture.css'), 'utf8');
    const copy = (start: string) => {
      const at = panel.indexOf(`${start} {`);
      const body = panel.slice(at, panel.indexOf('}', at));
      return new Map([...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!.trim()]));
    };
    const names = ['--raised', '--line', '--ink', '--ink-2', '--ink-3', '--danger'];
    const pick = (from: Map<string, string>, keys: string[]) => keys.map((k) => [k, from.get(k)]);
    expect(pick(copy(':root'), [...names, '--fs-heading', '--lh-heading'])).toEqual(pick(themes.light, [...names, '--fs-heading', '--lh-heading']));
    expect(pick(copy('  :root'), names)).toEqual(pick(themes.dark, names));
    expect(panel).toContain(`font-family: ${themes.light.get('--font')};`);
  });

  it('set the matching color-scheme, so scrollbars and form controls follow', () => {
    expect(css).toMatch(/:root \{\s*color-scheme: light;/);
    expect(css).toMatch(/:root:not\(\[data-theme='light'\]\) \{\s*color-scheme: dark;/);
    expect(css).toMatch(/:root\[data-theme='dark'\] \{\s*color-scheme: dark;/);
  });

  describe.each(['light', 'dark'] as const)('in %s', (theme) => {
    const raw = (name: string) => themes[theme].get(`--${name}`) ?? '';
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

    it.each(DISABLED)('give %s the value of %s', (name, of) => {
      expect(raw(name)).toBe(raw(of));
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

    it.each(OVER)('%s on %s over %s meets %s:1', (fg, bg, under, least) => {
      const surface = over(parse(raw(bg)), parse(raw(under)));
      expect(contrast(over(parse(raw(fg)), surface), surface)).toBeGreaterThanOrEqual(least);
    });

    it('draw the checkbox tick in the colour on the accent', () => {
      const stroke = /stroke='([^']+)'/.exec(raw('check'))?.[1]?.replace('%23', '#');
      expect(contrast(parse(stroke === 'white' ? '#fff' : stroke!), parse(raw('accent')))).toBeGreaterThanOrEqual(BODY);
    });

    // The focus ring around a toast's button sits on the toast, which is ink, so the usual ring won't do.
    it.each(['.toastact', '.toastclose', '.pktoast button', '.plundo button', '.planundo button'])('ring a focused %s at 3:1 on its toast', (button) => {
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

    // An icon button with no fill, such as a planning row's Delete, is only its icon, so the icon is what has to show.
    it('draw every icon button at 3:1 on its card', () => {
      const ui = join(import.meta.dirname, '..');
      const sheets = readdirSync(ui, { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.css'));
      const colours = sheets.flatMap((file) =>
        readFileSync(join(ui, file), 'utf8')
          .replace(/\/\*[\s\S]*?\*\//g, '')
          .split('}')
          .filter((rule) => /\.icbtn(?![\w-])(?![^{]*:(disabled|hover))[^{]*\{/.test(rule))
          .flatMap((rule) => [...rule.matchAll(/(?:^|[;{\s])color:\s*var\(--([\w-]+)\)/g)].map((m) => `${file}: ${m[1]}`)),
      );
      expect(colours.length).toBeGreaterThan(0);
      expect(colours.filter((c) => contrast(colour(c.split(': ')[1]!), card()) < PART)).toEqual([]);
    });
  });
});

// Increase Contrast (prefers-contrast: more) deepens the third ink to the second and hairlines to the 3:1 line; every
// pair still holds on that set, in both themes.
describe.each(['light', 'dark'] as const)('under Increase Contrast, in %s', (theme) => {
  const more = css.slice(css.indexOf('@media (prefers-contrast: more)'));
  const remap = new Map([...more.slice(0, more.indexOf('}\n}')).matchAll(/(--[\w-]+):\s*var\((--[\w-]+)\);/g)].map((m) => [m[1]!, m[2]!]));
  const raw = (name: string) => themes[theme].get(remap.get(`--${name}`) ?? `--${name}`) ?? '';
  const card = () => parse(raw('card'));
  const colour = (name: string) => over(parse(raw(name)), card());

  it('take --ink-3 to --ink-2 and --hairline to --line, and leave the disabled look alone', () => {
    expect(Object.fromEntries(remap)).toEqual({ '--ink-3': '--ink-2', '--hairline': '--line' });
  });

  it.each(PAIRS)('%s on %s meets %s:1', (fg, bg, least) => {
    const surface = colour(bg);
    expect(contrast(over(parse(raw(fg)), surface), surface)).toBeGreaterThanOrEqual(least);
  });

  it.each(OVER)('%s on %s over %s meets %s:1', (fg, bg, under, least) => {
    const surface = over(parse(raw(bg)), parse(raw(under)));
    expect(contrast(over(parse(raw(fg)), surface), surface)).toBeGreaterThanOrEqual(least);
  });
});

// The design's budget (docs/design.md): a new size, space or layer means changing the design, not adding a token.
describe('the scales', () => {
  const names = (prefix: string) => [...light.keys()].filter((name) => name.startsWith(prefix));
  const px = (name: string) => Number(/^(\d+)px$/.exec(light.get(name) ?? '')?.[1]);

  it('hold seven text styles, each a size and a line height, at two weights', () => {
    const styles = ['display', 'title', 'heading', 'body', 'label', 'meta', 'caption'];
    expect(names('--fs-')).toEqual(styles.map((s) => `--fs-${s}`));
    expect(names('--lh-')).toEqual(styles.map((s) => `--lh-${s}`));
    expect(names('--fw-').map((name) => light.get(name))).toEqual(['400', '600']);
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
    expect(light.get('--mark')).toBe('min(calc(64 * var(--pt)), 96px)');
    // Set again where phone text sets --pt, as the text styles are, so the mark follows the text size there.
    expect(css.slice(css.indexOf("[data-layout='phone'] {"))).toMatch(/--mark: min\(calc\(64 \* var\(--pt\)\), 96px\)/);
  });

  it('lift with three shadows, stack in six named layers, and move in three durations', () => {
    expect(names('--shadow-')).toHaveLength(3);
    const layers = names('--z-').map((name) => Number(light.get(name)));
    expect(layers).toHaveLength(6);
    expect([...layers].sort((a, b) => a - b)).toEqual(layers);
    const durations = names('--dur-').map((name) => Number(/^(\d+)ms$/.exec(light.get(name)!)?.[1]));
    expect(durations).toHaveLength(3);
    // Transitions take 250ms or less.
    expect(Math.max(...durations)).toBeLessThanOrEqual(250);
  });

  // Apple's Title 1 at Body 17, 23 and 53pt (the default, xxxL and AX5): 28, 34 and 58.
  it("size phone Title as Apple's Title 1 within a point, Display as Title and 12, and Heading as Body", () => {
    const phone = block("[data-layout='phone']");
    const title = (pt: number) => Math.min(...[...phone.get('--fs-title')!.matchAll(/calc\(([\d.]+) \* var\(--pt\) \+ ([\d.]+)px\)/g)].map((m) => Number(m[1]) * pt + Number(m[2])));
    for (const [body, want] of [[17, 28], [23, 34], [53, 58]] as const) expect(Math.abs(title(body / 17) - want)).toBeLessThanOrEqual(1);
    expect(phone.get('--lh-title')).toBe('calc(var(--fs-title) * 1.2)');
    expect(phone.get('--fs-display')).toBe('calc(var(--fs-title) + 12px)');
    expect(phone.get('--lh-display')).toBe('calc(var(--fs-display) + 4px)');
    expect(phone.get('--fs-heading')).toBe('var(--fs-body)');
  });

  // Settings' Text size on desktop, Body 15, 19 and 23: Body's family grows by Body's own ratio, and Title and Display by
  // Apple's Title 1 at the same Body (28, 30 and 34), so a page's title doesn't outgrow its window.
  it.each([
    ['large', 19 / 15, 30 / 28],
    ['larger', 23 / 15, 34 / 28],
  ] as const)("scale desktop's text at %s, Body's family by Body and titles by Title 1, in whole pixels", (step, body, title) => {
    const sized = block(`:root[data-textsize='${step}'] [data-layout='desktop']`);
    for (const style of ['display', 'title', 'heading', 'body', 'label', 'meta', 'caption']) {
      const factor = style === 'title' || style === 'display' ? title : body;
      expect(sized.get(`--fs-${style}`), style).toBe(`${Math.round(px(`--fs-${style}`) * factor)}px`);
      expect(sized.get(`--lh-${style}`), style).toBe(`${Math.round(px(`--lh-${style}`) * factor)}px`);
    }
    // In a window narrow enough for the phone layout, the same choice sizes the phone's text.
    expect(css).toContain(`:root[data-textsize='${step}'] {\n  --pt: calc(${step === 'large' ? 19 : 23}px / 15);`);
  });

  it('give phone text its larger sizes, following the iPhone text-size setting in the app', () => {
    const phone = css.slice(css.indexOf("[data-layout='phone'] {"));
    expect(phone).toMatch(/--fs-body: calc\(17 \* var\(--pt\)\)/);
    expect(css).toMatch(/:root\[data-platform='ios'\] \{\s*font: -apple-system-body;\s*--pt: calc\(1rem \/ 17\);/);
    expect(light.get('--pt')).toBe('1px');
  });
});
