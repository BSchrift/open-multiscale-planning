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

  // The blur under the phone's tab bar asked one, and every screen on desktop opened 4 ms slower.
  it('report a :has() that reads how a page is shown, and pass one that reads a class, or a page read outside it', () => {
    const css = `.a:has(.pane:is([aria-hidden='false'], [data-leave]) :is(.tray, .srdock)) .b { top: 0; } .c:has(> .pane[inert]) { top: 0; }
      .d:has(.srdock.big) .b { top: 0; } .pane[aria-hidden='false']:has(.tray) .b { top: 0; } .e:has(.tray) .pane[data-leave] { top: 0; }`;
    expect(rules(cssViolations('a.css', css))).toEqual(["restyle: .a:has(.pane:is([aria-hidden='false'], [data-leave]) :is(.tray, .srdock)) .b", 'restyle: .c:has(> .pane[inert])']);
  });

  // A project's page asked one of its first child, and a task picked in Plan took 26 ms longer on desktop.
  it('report a :has() with nothing named after it, and pass one that names what it changes', () => {
    const css = `.a:has(> .b) > :first-child { top: 0; } .c:has(.d) * { top: 0; } .e:has(.f) > :not(.g) { top: 0; }
      .h:has(> .b) > .i { top: 0; } .j:has(.d) button { top: 0; } .k:has(.d) { top: 0; } .l > :first-child:has(.d) { top: 0; }`;
    expect(rules(cssViolations('a.css', css))).toEqual(['restyle: .a:has(> .b) > :first-child', 'restyle: .c:has(.d) *', 'restyle: .e:has(.f) > :not(.g)']);
  });

  it('report each raw colour, size, space, radius, shadow, layer and duration', () => {
    const css = `.a { color: #fff; background: rgba(0, 0, 0, 0.3); border-color: white; font-size: 13px; font-weight: 600;
      padding: 6px var(--space-2); gap: 10px; border-radius: 10px; box-shadow: 0 2px 8px var(--scrim); z-index: 12;
      transition: transform 0.3s ease; animation: pop 200ms both; }`;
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
      'motion: transition: transform 0.3s ease',
      'motion: animation: pop 200ms both',
    ]);
  });

  // A line height in px stays put as the phone's text grows, so the words spill out of their box at the larger sizes.
  it('report a line height in px, and pass one from the tokens or as a multiple of the size', () => {
    const css = `.a { line-height: 16px; } .b { line-height: var(--lh-caption); } .c { line-height: 1.25; } .d { line-height: 1; }`;
    expect(rules(cssViolations('a.css', css))).toEqual(['type: line-height: 16px']);
  });

  it("report a solid edge in a one off's or a practice's colour, which is a project's, and pass its own", () => {
    const solid = '.row { border-left: 4px solid var(--oneoff); } .p { border-inline-start: var(--edge) solid var(--practice); }';
    expect(rules(cssViolations('a.css', solid))).toEqual(['edge: border-left: 4px solid var(--oneoff)', 'edge: border-inline-start: var(--edge) solid var(--practice)']);
    const own = '.row { border-left: 4px dotted var(--oneoff); border: 1px solid var(--oneoff); } .p { border-left: 4px double var(--practice); }';
    expect(rules(cssViolations('a.css', own))).toEqual([]);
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

  // design.md, States: the tint marks a value picked, so it means one thing; where you are is the wash, and a hover there
  // would look like it.
  it("report the accent's tint on anything but a chosen value, and a fill under the pointer in a list of places", () => {
    const css = `.now { background: var(--accent-tint); } .nav button.on { background: var(--accent-tint); } .menu .mi:hover { background: var(--accent-tint); }
      .chip[aria-pressed='true'] { background: var(--accent-tint); } .dchip.on, .day[aria-checked='true'] .num { background: var(--accent-tint); }
      .nav button:hover { background: var(--wash); } .steptab:hover { color: var(--ink); } .btn:hover { background: var(--wash); }`;
    expect(rules(cssViolations('a.css', css))).toEqual([
      'tint: .now { background: var(--accent-tint) }',
      'tint: .nav button.on { background: var(--accent-tint) }',
      'tint: .menu .mi:hover { background: var(--accent-tint) }',
      'place: .nav button:hover { background: var(--wash) }',
    ]);
  });

  // design.md: a fold and a screen change move one way everywhere, so their motion lives in styles/motion.css alone.
  it("report a fold's or a screen's motion outside the shared motion stylesheet", () => {
    const css = `.a { transition: grid-template-rows var(--dur-medium) var(--ease); }
      .pane[data-enter] { animation: fade var(--dur-medium) var(--ease) both; }
      .row[data-arrive] { animation: fade var(--dur-medium) var(--ease) both; }
      .b { transition: opacity var(--dur-fast) var(--ease); }`;
    expect(rules(cssViolations('screens/a.css', css))).toEqual([
      'shared: transition: grid-template-rows var(--dur-medium) var(--ease)',
      'shared: animation: fade var(--dur-medium) var(--ease) both',
      'shared: animation: fade var(--dur-medium) var(--ease) both',
    ]);
  });

  // With reduced motion a fold opens and a screen changes at once, so each motion there says how it goes with reduced
  // motion, rather than leaning on shell.css's reset, which shortens transitions rather than taking them away.
  it('report a shared motion with no reduced-motion form', () => {
    const css = `.foldbox { transition: grid-template-rows var(--dur-medium) var(--ease); }
      .pane[data-enter] { animation: screen-in var(--dur-medium) var(--ease) both; }
      .pane[data-enter='back'] { animation-name: screen-back; }
      @media (prefers-reduced-motion: reduce) { .foldbox, .pane[data-enter] { transition: none; animation: none; } }`;
    expect(rules(cssViolations('styles/motion.css', css))).toEqual(["reduced: .pane[data-enter='back']"]);
  });

  // A slide is multiplied by --motion-distance, which reduced motion sets to 0, as every layer's is.
  it('report a shared slide not multiplied by --motion-distance', () => {
    const css = `@keyframes screen-in { from { opacity: 0; transform: translateX(var(--space-6)); } }
      @keyframes screen-back { from { transform: translateX(calc(-1 * var(--space-6) * var(--motion-distance))); } }`;
    expect(rules(cssViolations('styles/motion.css', css))).toEqual(['distance: transform: translateX(var(--space-6))']);
  });

  it('leave the tokens file and comments alone', () => {
    expect(cssViolations('styles/tokens.css', ':root { --ink: #1e2126; }')).toEqual([]);
    expect(cssViolations('a.css', '/* gap: 6px; color: #fff */ .a { color: var(--ink); }')).toEqual([]);
  });
});

describe('the component rules', () => {
  it('report a text glyph used as an icon', () => {
    const tsx = `export const A = () => <div><span>Done today ›</span>{open ? '▾' : '▸'}<b title="× is fine here">x</b></div>;`;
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

  // A build writes 200ms as .2s, so only app/motion.ts, whose ms() reads the unit too, takes a duration from the styles.
  it('report a duration token read by hand, by name or through a helper, and pass a length and the shared reader', () => {
    const ts = `const a = parseFloat(getComputedStyle(root).getPropertyValue('--dur-medium')) || 200;
      const ms = (el: HTMLElement, token: string) => parseFloat(getComputedStyle(el).getPropertyValue(token));
      const fold = parseFloat(getComputedStyle(pane).getPropertyValue('--fold-band')) || 0;
      const ease = css.getPropertyValue('--ease').trim();
      const b = ms('--dur-medium');`;
    expect(rules(tsxViolations('screens/a.ts', ts))).toEqual(["duration: getPropertyValue('--dur-medium')", 'duration: getPropertyValue(token)']);
    expect(tsxViolations('app/motion.ts', ts)).toEqual([]);
  });

  // design.md: Delete asks first, with the one question, and red is only for Drop, Delete and erasing a device.
  it('report a delete with no DeleteQuestion to ask first, and pass one that asks or a popup that names what goes', () => {
    const run = `const run = () => w.run((x) => closeTask(x, id, 'deleted', clock));`;
    expect(rules(tsxViolations('screens/a.tsx', run))).toEqual(["ask: closeTask(x, id, 'deleted'"]);
    expect(rules(tsxViolations('screens/a.ts', 'const run = (w: Writer) => deleteTasks(w, ids, clock);'))).toEqual(['ask: deleteTasks(']);
    expect(tsxViolations('screens/a.tsx', `${run} export const A = () => <DeleteQuestion what={title} onYes={run} onCancel={close} />;`)).toEqual([]);
    expect(tsxViolations('screens/a.tsx', `${run} export const A = () => <PopupShell remove={{ label: 'Delete task…', what: title, run }} />;`)).toEqual([]);
  });

  it('report red on a button or a menu choice that neither drops, deletes nor erases', () => {
    const tsx = `export const A = () => <><Button variant="destructive">Reset plan</Button><Button variant="destructive" filled>Yes, delete</Button>
      <Button variant="destructive">Drop{noun}</Button><Button variant="destructive">{props.yes}</Button>
      <Button variant="destructive">Erase from this Mac</Button><Button variant="destructive">Sign out anyway</Button></>;
      const menu = [{ id: 'reset', label: "Reset this week's plan", tone: 'danger' }, { id: 'delete', label: 'Delete…', tone: 'danger' }];`;
    expect(rules(tsxViolations('screens/a.tsx', tsx))).toEqual(['red: Reset plan', "red: Reset this week's plan"]);
  });

  it('pass text and buttons that use the shared components', () => {
    const tsx = `export const A = () => <Button variant="primary">Save <Icon name="chevron-right" /></Button>;`;
    expect(tsxViolations('screens/a.tsx', tsx)).toEqual([]);
  });
});

// Nothing in the app breaks them: a raw value, a glyph icon, a hand-built button, a system checkbox, an untied field error or a duration read
// by hand fails here, saying where it is.
describe('the app', () => {
  const ui = join(import.meta.dirname, '..');
  const files = readdirSync(ui, { recursive: true, encoding: 'utf8' }).filter((file) => !/\.test\.tsx?$/.test(file));

  it('breaks none of the design rules', () => {
    const found = files.flatMap((file) => {
      if (file.endsWith('.css')) return cssViolations(file, readFileSync(join(ui, file), 'utf8'));
      if (/\.tsx?$/.test(file)) return tsxViolations(file, readFileSync(join(ui, file), 'utf8'));
      return [];
    });
    expect(found.map((v) => `${v.file}:${v.line} ${v.rule}: ${v.text}`)).toEqual([]);
  });
});
