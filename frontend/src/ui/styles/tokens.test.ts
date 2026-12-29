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

// The 26 colour roles, as docs/design.md lists them. A new one means a new role in the design, not a new shade.
const ROLES = [
  'ground', 'card', 'raised',
  'ink', 'ink-2', 'ink-3',
  'line',
  'accent', 'on-accent', 'accent-text', 'focus',
  'project', 'project-tint', 'project-ink', 'practice', 'practice-tint', 'practice-ink', 'oneoff', 'oneoff-tint', 'oneoff-ink', 'on-kind', 'placing',
  'danger', 'warn', 'ok', 'ink-action',
];
// Colours made from the roles: [name, the colour, its strength, or for an opaque mix the colour mixed into the second].
const DERIVED: [string, string, number, string?][] = [
  ['hairline', 'ink', 0.11],
  ['wash', 'ink', 0.07],
  ['pressed', 'ink', 0.13],
  ['accent-tint', 'accent', 0.08, 'card'],
  ['accent-hover', 'card', 0.18, 'accent'],
  ['danger-tint', 'danger', 0.14],
  ['warn-tint', 'warn', 0.14],
  ['ok-tint', 'ok', 0.14],
  ['placing-tint', 'placing', 0.16],
];
const EFFECTS = ['shadow-1', 'shadow-2', 'shadow-3', 'scrim', 'check'];
// Roles under the name of their job: [name, the role it names]. Set once, in :root, they follow the theme.
const ALIASES: [string, string][] = [
  ['chosen-fill', 'card'],
  ['chosen-edge', 'accent'],
  ['chosen-ink', 'accent-text'],
  ['current-ink', 'ink'],
  ['current-rule', 'ink'],
  ['disabled-ink', 'ink-3'],
  ['disabled-edge', 'hairline'],
];
// The eight tag colours, each an ink and the fill under it: 16 roles, drawn only inside a tag's pill.
const TAGS = TAG_COLOURS.flatMap((colour) => [`tag-${colour}`, `tag-${colour}-fill`]);
// What the Mac app's sidebar takes from macOS (titlebar.css).
const MAC = ['mac-label', 'mac-sidebar'];
const colourNames = [...ROLES, ...MAC, ...TAGS, ...DERIVED.map(([name]) => name), ...EFFECTS].map((name) => `--${name}`);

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
  // A tag's name on its fill, and the focus ring of a pill's remove button, or of a pill chosen to remove, on that fill.
  ...TAG_COLOURS.flatMap((colour): [string, string, number][] => [
    [`tag-${colour}`, `tag-${colour}-fill`, TAG_NAME],
    ['focus', `tag-${colour}-fill`, PART],
  ]),
];

// [text, a translucent surface, the opaque one under it, the least contrast it needs]: the pairs drawn on a raised
// sheet, menu or popover, or straight on the ground, rather than on a card.
const TRANSLUCENT = new Set(['wash', 'pressed', 'danger-tint', 'warn-tint', 'ok-tint', 'placing-tint']);
const OVER: [string, string, string, number][] = [
  // Every pair above that's on the card, or on a wash or a tint over it, again on a raised sheet. Not --ink-3 on
  // --pressed, as on main: in dark it's 3.9:1 there, so a row pressed on a sheet says its meta in --ink-2.
  ...PAIRS.filter(([fg, bg]) => TRANSLUCENT.has(bg) && !(fg === 'ink-3' && bg === 'pressed')).map(([fg, bg, least]): [string, string, string, number] => [fg, bg, 'raised', least]),
  ['warn', 'warn-tint', 'ground', BODY],
  ['ink-3', 'wash', 'ground', BODY],
  // A quiet button is a wash capsule, and --pressed under the pointer, on a card, the ground or a raised sheet.
  ...['card', 'ground', 'raised'].flatMap((under) => ['wash', 'pressed'].map((bg): [string, string, string, number] => ['accent-text', bg, under, BODY])),
];
const ON_RAISED = PAIRS.filter(([, bg]) => bg === 'card').map(([fg, , least]): [string, string, number] => [fg, 'raised', least]);

describe('the colour tokens', () => {
  it('are the 26 roles, the 16 tag colours, the colours derived from the roles, the shadows and the two of the Mac sidebar, in dark under the same names', () => {
    const aliases = ALIASES.map(([name]) => `--${name}`);
    const colours = [...light.keys()].filter(
      (name) => !/^--(font|fw-|fs-|lh-|space-|pad-|gap-|radius-|border-|edge|tap|commit-|icon-|mark|hour-|trail|z-|dur-|ease|pt)/.test(name) && !aliases.includes(name),
    );
    expect(colours.sort()).toEqual([...colourNames].sort());
    expect([...themes.dark.keys()].sort()).toEqual(colours.sort());
    expect(themes.chosenDark).toEqual(themes.dark);
  });

  it.each(ALIASES)('name --%s as the role --%s, in every theme', (name, role) => {
    expect(light.get(`--${name}`)).toBe(`var(--${role})`);
    expect(themes.dark.has(`--${name}`)).toBe(false);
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

  // The Mac app's chrome layer. The sidebar and the capture panel sit on macOS's own materials, whose words take its label
  // colour. What shows through a material can't be tested, but the opaque colour it takes under Reduce transparency can,
  // and the page draws that one itself. The panel is a page of its own with no access to these tokens, so it keeps copies.
  it("read on the Mac's materials once they're opaque, in each theme, and the capture panel's copies match", () => {
    const panel = readFileSync(join(import.meta.dirname, '../../../electron/capture.css'), 'utf8');
    const copy = (start: string) => {
      const at = panel.indexOf(`${start} {`);
      return new Map([...panel.slice(at, panel.indexOf('}', at)).matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!.trim()]));
    };
    const backing = Number(panel.match(/color-mix\(in srgb, var\(--panel\) (\d+)%, transparent\)/)![1]) / 100;
    // The material alone draws as 215 in light and 98 in dark. The last of each allows for a dark window behind it in
    // light, and a bright one in dark.
    for (const [app, mine, through] of [[themes.light, copy(':root'), 100], [themes.dark, copy('  :root'), 160]] as const) {
      expect([mine.get('--label'), mine.get('--panel')]).toEqual([app.get('--mac-label'), app.get('--mac-sidebar')]);
      const opaque = parse(app.get('--mac-sidebar')!);
      const [r, g, b, a] = parse(app.get('--mac-label')!);
      expect(contrast(over([r, g, b, a], opaque), opaque)).toBeGreaterThanOrEqual(BODY);
      // The panel's placeholder is some of it, and the panel's ground its opaque colour over the material.
      const quiet: Rgba = [r, g, b, a * Number(mine.get('--placeholder'))];
      const ground = over([opaque[0], opaque[1], opaque[2], backing], [through, through, through, 1]);
      for (const on of [opaque, ground]) expect(contrast(over(quiet, on), on)).toBeGreaterThanOrEqual(BODY);
    }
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

    // An accent in a kind's colour makes a button read as project work.
    it("keep the accent apart from every kind's colour", () => {
      const kinds = ['project', 'practice', 'oneoff'].map(raw);
      for (const accent of ['accent', 'accent-text', 'accent-tint']) expect(kinds, `--${accent}`).not.toContain(raw(accent));
      // Ink, so the primary is the strongest thing in a view, and the focus ring, a colour of its own, shows on it.
      expect([raw('accent'), raw('accent-text')]).toEqual([raw('ink'), raw('ink')]);
      expect(raw('focus')).not.toBe(raw('accent'));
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

    it.each([...PAIRS, ...ON_RAISED])('%s on %s meets %s:1', (fg, bg, least) => {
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

// The design's budget (docs/design.md): a new size, space or layer means changing the design, not adding a token.
describe('the scales', () => {
  const names = (prefix: string) => [...light.keys()].filter((name) => name.startsWith(prefix));
  /** A size in px at a given point size, from a token's px, calc() and min() of var(--pt). */
  const at = (value: string, pt = 1): number =>
    Number(new Function(`return ${value.replace(/var\(--pt\)/g, String(pt)).replace(/px/g, '').replace(/\bmin\(/g, 'Math.min(').replace(/\bcalc\(/g, '(')}`)());
  const px = (name: string) => at(light.get(name) ?? 'NaN');

  it('hold seven text styles, each a size and a line height, at two weights', () => {
    const styles = ['display', 'title', 'heading', 'body', 'label', 'meta', 'caption'];
    expect(names('--fs-')).toEqual(styles.map((s) => `--fs-${s}`));
    expect(names('--lh-')).toEqual(styles.map((s) => `--lh-${s}`));
    expect(names('--fw-').map((name) => light.get(name))).toEqual(['400', '600']);
    // Nothing under 12px, on any layout.
    expect(Math.min(...names('--fs-').map(px))).toBe(12);
    // In points, so one setting scales every surface: the desktop sizes at the default, larger as --pt grows.
    expect(styles.map((s) => px(`--fs-${s}`))).toEqual([40, 24, 17, 15, 14, 13, 12]);
    expect(styles.map((s) => px(`--lh-${s}`))).toEqual([44, 30, 24, 22, 20, 18, 16]);
    for (const s of styles) expect(light.get(`--fs-${s}`)).toMatch(/var\(--pt\)/);
  });

  // Apple's Title 1 within a point at Body 17, 23 and 53pt (the default, xxxL and AX5): 28, 34 and 58.
  it("grow phone titles on the iPhone's curve, and Display 12pt over Title", () => {
    const phone = block("[data-layout='phone']");
    expect([17, 23, 53].map((body) => Math.round(at(phone.get('--fs-title')!, body / 17)))).toEqual([28, 34, 58]);
    for (const body of [17, 23, 53]) expect(at(phone.get('--fs-display')!, body / 17)).toBeCloseTo(at(phone.get('--fs-title')!, body / 17) + 12, 5);
  });

  // Larger is Body 23: the title and Display grow by Title 1's share there, so neither runs ahead of the words under it.
  it("grow desktop titles on the same curve, Display with them", () => {
    const curve = (name: string, body: number) => at(light.get(name)!, body / 15) / at(light.get(name)!, 1);
    const phone = (body: number) => at(block("[data-layout='phone']").get('--fs-title')!, body / 15) / 28;
    for (const body of [15, 19, 23]) {
      expect(curve('--fs-title', body)).toBeCloseTo(phone(body), 1);
      expect(curve('--fs-display', body)).toBeCloseTo(phone(body), 1);
    }
  });

  it('space cards, sections and stacks by job, from the steps', () => {
    expect([...light.keys()].filter((n) => /^--(pad|gap)-/.test(n))).toEqual(['--pad-card', '--gap-section', '--gap-stack']);
    // The stack's gap is the gap between a form's fields: 12px.
    expect(['--pad-card', '--gap-section', '--gap-stack'].map((name) => light.get(name))).toEqual(['var(--space-4)', 'var(--space-6)', 'var(--space-3)']);
    expect(block("[data-layout='phone']").get('--gap-section')).toBe('var(--space-4)');
  });

  // The calendars' arithmetic is in TypeScript, so zoom.ts holds the same two hours; they have to stay the same.
  it("give Today, Week and the Schedule step one hour: 40px at rest, 48px while moving blocks", () => {
    const zoom = readFileSync(join(import.meta.dirname, '../components/zoom.ts'), 'utf8');
    const rest = /export const HOUR_REST = (\d+);/.exec(zoom)?.[1];
    const edit = /export const HOUR_EDIT = (\d+);/.exec(zoom)?.[1];
    expect([`${rest}px`, `${edit}px`]).toEqual([light.get('--hour-rest'), light.get('--hour-edit')]);
    expect([light.get('--hour-rest'), light.get('--hour-edit')]).toEqual(['40px', '48px']);
  });

  it('space in eight steps on the 4px grid, each named by its multiple of 4', () => {
    const steps = names('--space-');
    expect(steps).toHaveLength(8);
    for (const step of steps) expect(px(step)).toBe(Number(step.slice('--space-'.length)) * 4);
  });

  it('round by role: four radii, the pill and the circle', () => {
    expect(names('--radius-')).toEqual(['--radius-block', '--radius-control', '--radius-card', '--radius-sheet', '--radius-pill', '--radius-circle']);
  });

  it('size taps, the commit button, icons and the clear check: one mark, growing with phone text to 96px', () => {
    expect([...names('--tap'), ...names('--commit-'), ...names('--icon-'), ...names('--mark')]).toEqual([
      '--tap', '--tap-compact', '--commit-h', '--icon-sm', '--icon-md', '--icon-lg', '--icon-stroke', '--mark',
    ]);
    expect(light.get('--commit-h')).toBe('56px');
    // On phone icons grow with the text to twice their size; the fixed bars keep theirs, as they cap Caption.
    const phone = block("[data-layout='phone']");
    expect(['--icon-sm', '--icon-md', '--icon-lg'].map((n) => [at(phone.get(n)!, 1), at(phone.get(n)!, 4)])).toEqual([[16, 32], [20, 40], [24, 48]]);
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

  it('give phone text its larger sizes, following the iPhone text-size setting in the app', () => {
    const phone = css.slice(css.indexOf("[data-layout='phone'] {"));
    expect(phone).toMatch(/--fs-body: calc\(17 \* var\(--pt\)\)/);
    expect(css).toMatch(/:root\[data-platform='ios'\] \{\s*font: -apple-system-body;\s*--pt: calc\(1rem \/ 17\);/);
    expect(light.get('--pt')).toBe('1px');
  });
});
