import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cssViolations, tsxViolations } from './designRules';
import type { Violation } from './designRules';

const rules = (found: Violation[]) => found.map((v) => `${v.rule}: ${v.text}`);

describe('the stylesheet rules', () => {
  it('pass values taken from the tokens', () => {
    const css = `.a { color: var(--ink); background: var(--wash); padding: var(--space-2) var(--space-4); margin: 0 auto;
      gap: calc(var(--space-2) + env(safe-area-inset-bottom)); font-size: var(--fs-body); font-weight: var(--fw-strong);
      border-radius: var(--radius-control); box-shadow: var(--shadow-2); z-index: var(--z-sticky);
      transition: opacity var(--dur-fast) var(--ease); border: 1px solid var(--line); margin-top: -1px; width: 120px; }`;
    expect(rules(cssViolations('a.css', css))).toEqual([]);
  });

  it('pass a ring drawn as a shadow in a token colour, and none at all', () => {
    expect(rules(cssViolations('a.css', '.a { box-shadow: inset 0 0 0 2px var(--focus); } .b { box-shadow: none; }'))).toEqual([]);
    expect(rules(cssViolations('a.css', '.a { box-shadow: var(--shadow-2), inset 0 0 0 var(--border-emphasis) var(--placing); }'))).toEqual([]);
  });

  it('pass a step within a layer, a looping animation, mixed corners, a fluid size between two styles, and a solid shape drawn as a shadow', () => {
    const css = `.a { z-index: calc(var(--z-raised) + 2); animation: spin .8s linear infinite; border-radius: var(--radius-sheet) var(--radius-sheet) 0 0;
      font-size: clamp(var(--fs-title), 4vw, var(--fs-display)); box-shadow: 0 var(--space-3) 0 var(--space-3) var(--card); }
      .b { box-shadow: inset 0 0 0 100px var(--wash), inset 3px 0 0 var(--oneoff); }`;
    expect(rules(cssViolations('a.css', css))).toEqual([]);
  });

  // design.md: one curve. A keyword or a curve of its own moves differently from everything else.
  it('report a timing function other than the curve token, and pass linear and the token', () => {
    const css = `.a { animation: pop var(--dur-medium) ease-out; } .b { transition: opacity var(--dur-fast) ease; }
      .c { animation-timing-function: cubic-bezier(0.4, 0, 1, 1); } .d { transition: opacity var(--dur-fast) var(--ease); }
      .e { animation: spin .8s linear infinite; }`;
    expect(rules(cssViolations('a.css', css))).toEqual([
      'motion: animation: pop var(--dur-medium) ease-out',
      'motion: transition: opacity var(--dur-fast) ease',
      'motion: animation-timing-function: cubic-bezier(0.4, 0, 1, 1)',
    ]);
  });

  it('report each raw colour, size, space, radius, shadow, layer and duration', () => {
    const css = `.a { color: #fff; background: rgba(0, 0, 0, 0.3); border-color: white; font-size: 13px; font-weight: 600;
      padding: 6px var(--space-2); gap: 10px; border-radius: 10px; box-shadow: 0 2px 8px var(--scrim); z-index: 12;
      transition: opacity 0.3s ease; animation: pop 200ms both; }`;
    expect(rules(cssViolations('a.css', css))).toEqual([
      'colour: color: #fff',
      'colour: background: rgba(0, 0, 0, 0.3)',
      'colour: border-color: white',
      'type: font-size: 13px',
      'type: font-weight: 600',
      'spacing: padding: 6px var(--space-2)',
      'spacing: gap: 10px',
      'radius: border-radius: 10px',
      'shadow: box-shadow: 0 2px 8px var(--scrim)',
      'layer: z-index: 12',
      'motion: transition: opacity 0.3s ease',
      'motion: animation: pop 200ms both',
    ]);
  });

  // A line height in px stays put as the phone's text grows, so the words spill out of their box at the larger sizes.
  it('report a line height in px, and pass one from the tokens or as a multiple of the size', () => {
    const css = `.a { line-height: 16px; } .b { line-height: var(--lh-caption); } .c { line-height: 1.25; } .d { line-height: 1; }`;
    expect(rules(cssViolations('a.css', css))).toEqual(['type: line-height: 16px']);
  });

  it('say where each one is', () => {
    expect(cssViolations('screens/x.css', '.a {\n  color: var(--ink);\n  gap: 6px;\n}')).toEqual([
      { file: 'screens/x.css', line: 3, rule: 'spacing', text: 'gap: 6px' },
    ]);
  });

  it("report a tag's colour used outside the pill's own stylesheet, since a tag's colour is only ever inside its pill", () => {
    const css = '.a { color: var(--tag-red); } .b { --x: var(--tag-blue-fill); }';
    expect(rules(cssViolations('screens/a.css', css))).toEqual(['tag: color: var(--tag-red)', 'tag: --x: var(--tag-blue-fill)']);
    expect(cssViolations('components/ds/tags.css', '.tag-red { --pill-ink: var(--tag-red); --pill-fill: var(--tag-red-fill); }')).toEqual([]);
  });

  // Words break where they must, without breaking anywhere or hyphenating; addresses and pasted strings may.
  it('report overflow-wrap: anywhere outside addresses and pasted strings, and hyphens', () => {
    const css = '.a { overflow-wrap: anywhere; } .b { overflow-wrap: break-word; min-width: 0; } .c { hyphens: auto; }';
    expect(rules(cssViolations('screens/a.css', css))).toEqual(['wrap: .a { overflow-wrap: anywhere }', 'wrap: .c { hyphens: auto }']);
    expect(cssViolations('components/attachments/attachments.css', '.url { overflow-wrap: anywhere; }')).toEqual([]);
  });

  // al-09 A: what scrolls under a sticky head or a fixed bar never shows through it; the scrims are see-through on purpose.
  it('report a sticky or fixed surface on a see-through background, but not the scrims and the veil', () => {
    const css = `.head { position: sticky; top: 0; background: var(--wash); } .bar { position: fixed; background: var(--raised); }
      .scrim { position: fixed; background: var(--scrim); } .tray { position: fixed; background: transparent; }`;
    expect(rules(cssViolations('screens/a.css', css))).toEqual(['opaque: .head { background: var(--wash) }', 'opaque: .tray { background: transparent }']);
  });

  it('report a control hidden until hovered', () => {
    const css = '.row:not(:hover) .act { opacity: 0; } .row .act { opacity: 0.5; }';
    expect(rules(cssViolations('screens/a.css', css))).toEqual(['hover: .row:not(:hover) .act { opacity: 0 }']);
  });

  it("report a layer's slide not multiplied by --motion-distance", () => {
    const css = `@keyframes sheet-in { from { opacity: 0; transform: translateY(24px); } }
      @keyframes taskpop-up { from { transform: translateY(calc(100% * var(--motion-distance))); } }
      @keyframes spin { to { transform: rotate(360deg); } } @keyframes sf-slide { from { transform: translateX(100%); } }`;
    expect(rules(cssViolations('screens/a.css', css))).toEqual(['distance: @keyframes sheet-in { transform: translateY(24px) }']);
  });

  it('leave the tokens file and comments alone', () => {
    expect(cssViolations('styles/tokens.css', ':root { --ink: #1e2126; }')).toEqual([]);
    expect(cssViolations('a.css', '/* gap: 6px; color: #fff */ .a { color: var(--ink); }')).toEqual([]);
  });
});

describe('the component rules', () => {
  it('report a text glyph used as an icon', () => {
    const tsx = `export const A = () => <div><span>Done today ›</span>{open ? '▾' : '▸'}<Pill label="× is fine here">x</Pill></div>;`;
    expect(rules(tsxViolations('screens/a.tsx', tsx))).toEqual(['glyph: ›', 'glyph: ▾', 'glyph: ▸']);
  });

  it('report a bullet, a star or a leading + drawn as text, but not a sign on a number', () => {
    const tsx = `export const A = () => <div><b>•</b><span>★ Suggested</span><Button>+ Task</Button>{phone ? '+ Project' : 'Add project'}<i>+{more}</i><i>+ {minutes}</i><i>+3 more</i></div>;`;
    expect(rules(tsxViolations('screens/a.tsx', tsx))).toEqual(['glyph: •', 'glyph: ★', 'glyph: +', 'glyph: +']);
  });

  it('report a button hand-built with the btn class, outside the design-system components', () => {
    const tsx = `export const A = () => <><button className="btn pri" type="button">Save</button><button className={\`btn \${x}\`}>B</button><button className="icbtn">C</button></>;`;
    expect(rules(tsxViolations('screens/a.tsx', tsx))).toEqual(['button: <button className="btn pri"', 'button: <button className={`btn ${x}`}']);
    expect(tsxViolations('components/ds/Button.tsx', tsx)).toEqual([]);
  });

  it('report a link-styled button outside the design system, as text actions are the shared Button', () => {
    const tsx = `export const A = () => <><button className="link small" type="button">Change</button><Button variant="quiet">Change</Button></>;`;
    expect(rules(tsxViolations('screens/a.tsx', tsx))).toEqual(['button: <button className="link small"']);
  });

  it('report the typed glyphs that are icons: chevron, tick, dashes, more, drag, return and repeat, and a lone sign', () => {
    const tsx = `export const A = () => <div><i>▸</i><i>✓</i><i>–</i><i>⋯</i><i>⠿</i><i>−</i><i>↵</i><i>↩</i><i>↻</i><b>+</b></div>;`;
    expect(rules(tsxViolations('screens/a.tsx', tsx))).toEqual(['▸', '✓', '–', '⋯', '⠿', '−', '↵', '↩', '↻', '+'].map((g) => `glyph: ${g}`));
  });

  it('report aria-modal, and inert set outside the layer stack', () => {
    const tsx = `export const A = () => { el.setAttribute('inert', ''); return <div role="dialog" aria-modal="true" />; };`;
    expect(rules(tsxViolations('screens/a.tsx', tsx))).toEqual(["layer: setAttribute('inert')", 'layer: aria-modal'].sort((a, b) => (a < b ? 1 : -1)));
  });

  it("report a destructive question's Yes filled in the accent", () => {
    const tsx = `export const A = () => <><Button variant="primary">Yes, delete</Button><Button variant="destructive" filled>Yes, drop</Button><Button variant="primary">Yes, reset</Button></>;`;
    expect(rules(tsxViolations('screens/a.tsx', tsx))).toEqual(['confirm: Yes, delete in the accent']);
  });

  // design.md: done is the check circle, a choice the shared Checkbox. The system's own square is neither.
  it("report a checkbox the system draws, outside the parts that draw the app's, and pass a switch", () => {
    const tsx = `export const A = () => <><input type="checkbox" checked={on} /><input className="x" type={'checkbox'} /><Checkbox checked={on} /><input type="checkbox" role="switch" /><input type="text" /></>;`;
    expect(rules(tsxViolations('screens/a.tsx', tsx))).toEqual(['checkbox: <input type="checkbox">', 'checkbox: <input type="checkbox">']);
    for (const part of ['components/TaskRow.tsx', 'components/DayChips.tsx', 'components/ds/Checkbox.tsx']) expect(tsxViolations(part, tsx)).toEqual([]);
  });

  it("report a field's error with no id for its field to name", () => {
    const tsx = `export const A = () => <><div className="fielderr" role="alert">No</div><p className="fielderr" id={id}>Ok</p><p className="fielderr" {...err.message}>Ok</p></>;`;
    expect(rules(tsxViolations('screens/a.tsx', tsx))).toEqual(['fielderr: className="fielderr"']);
  });

  it('pass text and buttons that use the shared components', () => {
    const tsx = `export const A = () => <Button variant="primary">Save <Icon name="chevron-right" /></Button>;`;
    expect(tsxViolations('screens/a.tsx', tsx)).toEqual([]);
  });
});

describe('the rules about looks', () => {
  it('keep kind colour to work, a project or practice, its timeline, meters and legends', () => {
    const css = `.mhead { border-left: 4px solid var(--oneoff); } .kindmark.k-oneoff { border-left: 4px dotted var(--oneoff); } .pn { color: var(--project-ink); }`;
    expect(rules(cssViolations('a.css', css))).toEqual(['kind: .mhead { var(--oneoff) }', 'kind: .pn { var(--project-ink) }']);
    expect(cssViolations('components/ds/block.css', '.any { background: var(--project-tint); }')).toEqual([]);
  });

  it("keep the accent's tint to what's chosen, and never mix a fill of the accent", () => {
    const css = `.now { background: var(--accent-tint); } .chip[aria-pressed='true'] { background: var(--accent-tint); } .col { background: color-mix(in srgb, var(--accent) 16%, transparent); }`;
    expect(rules(cssViolations('a.css', css))).toEqual(['tint: .now { --accent-tint }', 'tint: .col { background: color-mix(in srgb, var(--accent) 16%, transparent) }']);
  });

  it('give no hover fill to a list of places, where the wash says which you are in', () => {
    expect(rules(cssViolations('a.css', `.nav button:hover { background: var(--wash); } .nav button:hover { color: var(--ink); } .btn:hover { background: var(--wash); }`))).toEqual([
      'place: .nav button:hover { background: var(--wash) }',
    ]);
  });

  it('move nothing outside the no-preference guard, by a transition, a keyframe or a script', () => {
    const css = `.a { transition: transform var(--dur-fast) var(--ease); } .b { transition: opacity var(--dur-fast) var(--ease); } .c { animation: grow var(--dur-slow) var(--ease); }
      @media (prefers-reduced-motion: no-preference) { .d { animation: grow var(--dur-slow) var(--ease); } }
      @keyframes grow { from { max-height: 0; } }`;
    expect(rules(cssViolations('a.css', css))).toEqual(['guard: .a { transition: transform var(--dur-fast) var(--ease) }', 'guard: .c { animation: grow var(--dur-slow) var(--ease) }']);
    expect(rules(tsxViolations('a.tsx', `const go = () => el.animate([{ opacity: 0 }], 200);`))).toEqual(['guard: .animate(']);
    expect(tsxViolations('a.tsx', `const go = () => still() || el.animate([{ opacity: 0 }], 200);`)).toEqual([]);
  });

  it('draw every tooltip with data-tip, and name a task by its title', () => {
    const tsx = `export const A = () => <><button title="Close" /><Sheet title="Tags" /><button aria-label={\`Edit task \${t}\`} /></>;`;
    expect(rules(tsxViolations('a.tsx', tsx))).toEqual(['tooltip: <button title', 'name: Edit task']);
    expect(rules(cssViolations('a.css', '.x:hover::after { content: attr(data-tip); }'))).toEqual(['tooltip: .x:hover::after { content: attr(data-tip) }']);
  });

  it('keep a button whose change is being saved as it was: busy, never disabled or renamed', () => {
    const tsx = `export const A = () => <><Button disabled={!ok || save.pending}>Save</Button><Button busy={going}>{going ? 'Syncing…' : 'Sync now'}</Button><Button disabled={!ok}>Add</Button></>;`;
    expect(rules(tsxViolations('a.tsx', tsx))).toEqual(['busy: disabled={!ok || save.pending}', 'busy: Syncing…']);
  });

  it("fill Yes in the destructive colour for Drop and Delete alone", () => {
    const tsx = `export const A = () => <><Button variant="destructive" filled>Yes, reset</Button><Button variant="destructive" filled>Yes, delete</Button></>;`;
    expect(rules(tsxViolations('a.tsx', tsx))).toEqual(['confirm: Yes, reset in the destructive fill']);
  });
});

// With less motion the spinner turns slowly rather than flickering at the reset's all-but-zero duration.
describe('the spinner', () => {
  it('turns no faster under reduced motion than by default', () => {
    const base = readFileSync(join(import.meta.dirname, 'base.css'), 'utf8');
    const period = (css: string) => Number(/\.spinner\{[^}]*animation:spin (\d*\.?\d+)s linear infinite/.exec(css)?.[1]);
    const reduced = base.slice(base.indexOf('@media (prefers-reduced-motion:reduce){.spinner'));
    expect(period(base)).toBeGreaterThan(0);
    expect(period(reduced)).toBeGreaterThanOrEqual(period(base));
    expect(reduced).toMatch(/animation:spin [\d.]+s linear infinite !important/);
    const shell = readFileSync(join(import.meta.dirname, 'shell.css'), 'utf8');
    expect(shell).toMatch(/animation-iteration-count: 1 !important/);
  });
});

// Nothing in the app breaks them: a raw value, a glyph icon, a hand-built button, a system checkbox or an untied field
// error fails here, saying where it is.
describe('the app', () => {
  const ui = join(import.meta.dirname, '..');
  const files = readdirSync(ui, { recursive: true, encoding: 'utf8' }).filter((file) => !/\.test\.tsx?$/.test(file));

  it('breaks none of the design rules', () => {
    const found = files.flatMap((file) => {
      if (file.endsWith('.css')) return cssViolations(file, readFileSync(join(ui, file), 'utf8'));
      if (file.endsWith('.tsx')) return tsxViolations(file, readFileSync(join(ui, file), 'utf8'));
      return [];
    });
    expect(found.map((v) => `${v.file}:${v.line} ${v.rule}: ${v.text}`)).toEqual([]);
  });
});
