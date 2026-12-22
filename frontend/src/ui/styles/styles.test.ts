import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ui = join(import.meta.dirname, '..');
const sheets = readdirSync(ui, { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.css'));

describe('the stylesheets', () => {
  // On an iPhone it makes a scrolling area a stacking context, so a sheet opened inside a page sits under the tab bar
  // and the + button, and its buttons can't be tapped. Scrolling has had momentum without it since iOS 13.
  it('never use -webkit-overflow-scrolling', () => {
    expect(sheets.length).toBeGreaterThan(0);
    expect(sheets.filter((file) => readFileSync(join(ui, file), 'utf8').includes('-webkit-overflow-scrolling'))).toEqual([]);
  });

  // iOS has dvh only from 15.4, and ignores a declaration it can't read, so without a vh one before it there's no limit.
  it('give every dvh a vh fallback just before it', () => {
    const missing = sheets.flatMap((file) => {
      const css = readFileSync(join(ui, file), 'utf8').replace(/\s/g, '');
      return [...css.matchAll(/([\w-]+):([^;{}]*dvh[^;{}]*);/g)]
        .filter((m) => !css.slice(0, m.index).endsWith(`${m[1]}:${m[2]!.replaceAll('dvh', 'vh')};`))
        .map((m) => `${file}: ${m[0]}`);
    });
    expect(missing).toEqual([]);
  });

  // A block gone by is struck through only when it was done, on every calendar: Partly, Not done and no answer never are.
  it('strike through only what was done', () => {
    const struck = sheets.flatMap((file) =>
      readFileSync(join(ui, file), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .split('}')
        .filter((rule) => rule.includes('line-through'))
        .flatMap((rule) => rule.split('{')[0]!.split(','))
        .filter((selector) => !/\.(s-|is)?done\b/.test(selector))
        .map((selector) => `${file}: ${selector.trim()}`),
    );
    expect(struck).toEqual([]);
  });

  // Hue is kept for the kind of work (design.md, principle 3): what's chosen, the current step and the bars that act on
  // a choice take the accent, not a project's colour.
  it("show what's chosen in the accent, not a kind's colour", () => {
    const chosen = ['.tabs button.on', '.wday.on', '.flowstep.on', '.tray', '.paxis .wk', '.flowcap'];
    const rules = readFileSync(join(ui, 'styles/phone.css'), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .split('}')
      .map((rule) => rule.split('{').map((part) => part.trim()) as [string, string]);
    const kind = chosen.flatMap((sel) =>
      rules.filter(([s, body]) => body && s.split(',').some((one) => one.trim().endsWith(` ${sel}`)) && /var\(--(project|practice|oneoff)/.test(body)).map(([s]) => s),
    );
    expect(kind).toEqual([]);
  });

  // The current-time line passes behind blocks, so it never strikes through the block under way, and only its dot is
  // drawn in front. Each calendar draws the line before its blocks, so the line takes no z-index of its own (which would
  // lift it, dot and all, over them); the dot takes one. Phone Week's rows hold a block in the flow, under anything
  // positioned, so there the line is left out of a row that holds one, and only the dot shows. Neither takes a pointer.
  // A sheet's own scrim is never over it: every rule that lifts a scrim lifts the sheet after it by one more, and the
  // general rules weigh less than a sheet's own, which has two classes.
  it('lift a sheet over its own scrim', () => {
    const css = readFileSync(join(ui, 'styles/shell.css'), 'utf8');
    const lifts = [...css.matchAll(/\[data-layout='phone'\] :where\(([^)]*)\) ([~+]) \.(scrim|sheet) \{\s*z-index: calc\(var\(--z-overlay\) \+ (\d)\)/g)].map(([, , , what, by]) => [what, Number(by)]);
    expect(lifts).toEqual([
      ['scrim', 2],
      ['sheet', 3],
      ['scrim', 4],
      ['sheet', 5],
    ]);
  });

  it('leave the current step its one look in weekly planning too', () => {
    const css = readFileSync(join(ui, 'screens/planning/planning.css'), 'utf8');
    expect([...css.matchAll(/([^{}]*\.(?:steptab|flowstep)[^{}]*)\{([^}]*)\}/g)].filter(([, , rule]) => /background|box-shadow|font-weight/.test(rule!)).map(([, selector]) => selector!.trim()).filter((x) => !x.includes('.stepcount'))).toEqual([]);
  });

  // Where you are, on every surface that says it: ink, strong, on the wash, the other places in its set regular, and none
  // of them filled on hover.
  it.each([
    ['styles/phone.css', '.tabs button', '.on'],
    ['styles/desktop.css', '.nav button', '.on'],
    ['styles/phone.css', '.flowstep', '.on'],
    ['styles/desktop.css', '.steptab', '.on'],
    ['styles/desktop.css', '.schedrow', '.cur'],
    ['styles/phone.css', '.wday', '.on'],
  ])('mark the current place in %s %s with one look, and only it strong', (file, place, on) => {
    const css = readFileSync(join(ui, file), 'utf8');
    const rule = (selector: string) => new RegExp(`\\) ${selector.replace(/[.]/g, '\\.')}\\{([^}]*)\\}`).exec(css)?.[1] ?? '';
    expect(rule(place + on)).toContain('background:var(--wash)');
    expect(rule(place + on)).toContain('color:var(--ink)');
    expect(rule(place + on)).toContain('font-weight:var(--fw-strong)');
    expect(rule(place)).not.toContain('--fw-strong');
    expect(rule(place)).not.toMatch(/background:var\(/);
  });

  it('draw the current-time line behind blocks, with only its dot in front, and let pointers through', () => {
    const rules = sheets.flatMap((file) =>
      readFileSync(join(ui, file), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .split('}')
        .filter((rule) => rule.includes('.nowline'))
        .map((rule) => rule.split('{').map((part) => part.trim()) as [string, string]),
    );
    const style = (selector: string) => rules.find(([sel]) => sel === selector)?.[1] ?? '';
    expect(style('.nowline')).toMatch(/pointer-events:none/);
    expect(rules.filter(([, body]) => /z-index/.test(body)).map(([sel]) => sel)).toEqual(['.nowline i']);
    expect(rules.some(([sel, body]) => /\.tlrow:has\(\.tlblock\)\s*>\s*\.nowline$/.test(sel) && /background:\s*none/.test(body))).toBe(true);
  });

  // design.md: dialogs, sheets, popovers and the tab bar are raised, in dark a step above the cards behind them. What
  // stays put inside a sheet as it scrolls, such as its Save row, is drawn in the sheet's colour to cover what passes.
  it('draw sheets, dialogs, the tab bar and the bars that stay put in a sheet on --raised', () => {
    const sheetish = /(^|[\s>)])\.(sheet|tabs|bothask|capsheet|capgrab|capbtns|homeacts)$|\.sheet form > \.row:last-child:has\(> \.btn\.pri\)$/;
    const card = sheets.flatMap((file) =>
      readFileSync(join(ui, file), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .split('}')
        .map((rule) => rule.split('{').map((part) => part.trim()) as [string, string])
        .filter(([sel, body]) => body && sel.split(',').some((one) => sheetish.test(one.trim())) && /var\(--card\)/.test(body))
        .map(([sel]) => `${file}: ${sel}`),
    );
    expect(card).toEqual([]);
  });

  // design.md's layers, on both layouts: the tab bar and the + button on --z-nav, scrims and sheets on --z-overlay and
  // the toast on --z-toast, each a step up within its own layer at most. Built as offsets from --z-raised and
  // --z-sticky, the phone's scrim sat under Today's sticky strip, which stayed bright over a dimmed page, and each
  // desktop dialog had to lift the toast over itself.
  it('put the tab bar, the + button, scrims, sheets and toasts on their own layers', () => {
    const layer: Record<string, string> = { tabs: 'nav', fab: 'nav', scrim: 'overlay', overlay: 'overlay', sheet: 'overlay', toast: 'toast' };
    const off = sheets.flatMap((file) =>
      readFileSync(join(ui, file), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .split('}')
        .map((rule) => rule.split('{').map((part) => part.trim()) as [string, string])
        .filter(([, body]) => body && /z-index/.test(body))
        .flatMap(([sel, body]) => {
          const z = body.match(/z-index:\s*([^;]+)/)![1]!.trim();
          return sel.split(',').flatMap((one) => {
            const last = one.replace(/:has\([^)]*\)/g, '').trim().split(/[\s>+~]+/).pop()!;
            const want = layer[last.match(/^\.([\w-]+)/)?.[1] ?? ''];
            const on = new RegExp(`^(var\\(--z-${want}\\)|calc\\(var\\(--z-${want}\\) \\+ \\d\\))$`);
            return want && !on.test(z) ? [`${file}: ${one.trim()} { z-index: ${z} }`] : [];
          });
        }),
    );
    expect(off).toEqual([]);
  });

  // Dark mode reaches only colours that come from tokens.css. Black shadows suit both themes, and the select's
  // mid-grey chevron, inside an image, is 3:1 on both themes' fields.
  it('take every colour from the tokens', () => {
    const raw = /#[0-9a-f]{3,8}\b|rgba?\((?!var\(|0, ?0, ?0|0 0 0)|%23(?!777')|(stroke|fill)='white'/i;
    const found = sheets
      .filter((file) => !file.endsWith('tokens.css'))
      .flatMap((file) => readFileSync(join(ui, file), 'utf8').split('\n').flatMap((line, i) => (raw.test(line) ? [`${file}:${i + 1}`] : [])));
    expect(found).toEqual([]);
  });
});
