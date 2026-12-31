// The design system's rules, as checks over the source: stylesheets take every raw value from tokens.css, a tag's
// colour is read only by the pill's own stylesheet, and
// components draw icons with the SVG set, buttons with the shared Button and ticks with the check circle or the shared
// Checkbox, and a field's error has an id for its field to name, and only app/motion.ts reads a duration token. docs/design.md explains the rules;
// designRules.test.ts runs them over the app. Test-only: nothing in the app imports this.

import { parseAst } from 'vite';

export interface Violation {
  file: string;
  line: number;
  rule: string;
  text: string;
}

const COLOUR = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(|\b(?:white|black|red|blue|green|gray|grey|orange|purple|yellow|pink|silver)\b/i;
const PX = /(?<![\w.-])-?\d*\.?\d+px\b/g;
const SPACING = /^(?:padding|margin|gap|row-gap|column-gap)(?:-(?:top|right|bottom|left|inline|block)(?:-(?:start|end))?)?$/;
// A shadow with no blur is a solid shape, not elevation: a ring, an edge, a cover or a hover's overlay. Its colour is a
// token; its lengths draw a line, not a space.
const LEN = String.raw`(?:0|-?[\d.]+px|var\(--[\w-]+\)|calc\(-1 \* var\(--[\w-]+\)\))`;
const RING = new RegExp(String.raw`^(?:inset\s+)?${LEN}\s+${LEN}\s+0(?:\s+${LEN})?\s+var\(--[\w-]+\)$`);
const DURATION = /(?<![\w.-])\d*\.?\d+m?s\b/g;

// How a page is shown, hidden or leaving, read inside a :has(). Once any rule does, the browser works out again, at every
// change of screen, the styles of all that any other :has() could change: 3,800 elements over eight changes, not 130.
const HAS = /:has\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)/g;
const READS_THE_PAGE = /\[(?:aria-hidden|inert|data-enter|data-leave)\b/;
// A :has() whose last part, further down, names nothing: `*` or `:first-child`. The browser can't tell what it changes, so
// anything added or taken away works out the whole page's styles again.
const PARENS = String.raw`\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)`;
const NAMES_NOTHING = new RegExp(String.raw`(?<![+~])[\s>](?=[*:])\*?(?:::?(?!is\b|where\b)[\w-]+(?:${PARENS})?)*$`);
const restylesAll = (selector: string) => NAMES_NOTHING.test(selector) && selector.replace(NAMES_NOTHING, '').includes(':has(');

/** The rule a declaration breaks, if any. */
function ruleFor(prop: string, value: string): string | null {
  const v = value.replace(/!important/, '').trim();
  // A url() holds an image, such as the select's chevron, whose colours aren't the page's.
  if (!/^--/.test(prop) && COLOUR.test(v.replace(/url\([^)]*\)/g, ''))) return 'colour';
  // A solid edge is a project's: a one off's is dotted and a practice's double (docs/design.md, Blocks).
  if (/^border-(left|inline-start)$/.test(prop) && /\bsolid\b/.test(v) && /var\(--(oneoff|practice)\)/.test(v)) return 'edge';
  // A size between two styles that follows the window, such as the clock's, is still made of the styles.
  if (prop === 'font-size') return /^(var\(--fs-[\w-]+\)|inherit|1em|100%)$/.test(v) || /^clamp\(var\(--fs-[\w-]+\), [\d.]+vw, var\(--fs-[\w-]+\)\)$/.test(v) ? null : 'type';
  if (prop === 'font-weight') return /^(var\(--fw-[\w-]+\)|inherit)$/.test(v) ? null : 'type';
  // A line height in px stays put while the phone's text grows: a token, which grows with it, or a multiple of the size.
  if (prop === 'line-height') return /\dpx\b/.test(v) ? 'type' : null;
  // A hairline (1px) nudges a box over its neighbour's border; anything bigger is a step on the spacing scale.
  if (SPACING.test(prop)) return [...v.matchAll(PX)].some((m) => !/^-?(0|1)px$/.test(m[0])) ? 'spacing' : null;
  if (/^border(-(top|bottom)-(left|right))?-radius$/.test(prop)) return /^((var\(--radius-[\w-]+\)|0)\s*)+$|^inherit$/.test(v) ? null : 'radius';
  if (prop === 'box-shadow') {
    const parts = v.split(/,(?![^(]*\))/).map((p) => p.trim());
    return v === 'none' || parts.every((p) => /^var\(--shadow-\d\)$/.test(p) || RING.test(p)) ? null : 'shadow';
  }
  // calc(var(--z-raised) + 1) lifts one thing over its neighbour within a layer.
  if (prop === 'z-index') return /^(var\(--z-[\w-]+\)|calc\(var\(--z-[\w-]+\) [+-] \d{1,2}\)|0|auto)$/.test(v) ? null : 'layer';
  if (/^(transition|animation)(-duration|-delay|-timing-function)?$/.test(prop)) {
    // One curve, the token: a keyword or a curve of its own moves unlike everything else. Linear, as a loop's, is none.
    if (/(?<![\w-])(ease(-in|-out|-in-out)?|cubic-bezier\()/.test(v)) return 'motion';
    // A loop, such as the spinner, has a period rather than a duration. Reduced motion turns movement off with an
    // all-but-zero duration.
    if (/\binfinite\b/.test(v)) return null;
    return [...v.matchAll(DURATION)].some((m) => !/^(0m?s|0?\.01ms)$/.test(m[0])) ? 'motion' : null;
  }
  return null;
}

/** Each block in a stylesheet: what comes before its brace, such as a selector or an at-rule, and where it runs. */
function blocksOf(text: string): { head: string; start: number; end: number }[] {
  const blocks: { head: string; start: number; end: number }[] = [];
  const open: { head: string; start: number }[] = [];
  let from = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '{') open.push({ head: text.slice(from, i).trim(), start: i });
    else if (text[i] === '}') {
      const block = open.pop();
      if (block) blocks.push({ ...block, end: i });
    } else if (text[i] !== ';') continue;
    from = i + 1;
  }
  return blocks;
}

const MOTION = /^(transition|animation)(-name|-property|-duration|-timing-function)?$/;
const REDUCED = /prefers-reduced-motion:\s*reduce/;
// A fold's height, rows arriving in a list and a screen change move one way, from the shared motion stylesheet only.
const SHARED_MOTION = /(^|\/)styles\/motion\.css$/;
const selectorsOf = (head: string) => head.split(',').map((s) => s.trim().replace(/\s+/g, ' '));

// A value picked, the one thing the accent's tint marks.
const CHOSEN = /\[aria-(?:pressed|checked)='true'\]|\.(?:on|chk|picked)(?![\w-])/;
// The lists of places, where the wash says which you're in.
const PLACE = /\.(?:nav button|tabs button|tabsearch|steptab|flowstep|schedrow|schedbtn)(?![\w-])/;

/** The rule about states (docs/design.md, States) a declaration breaks, if any. */
function stateRule(selectors: string[], prop: string, value: string): string | null {
  if (/var\(--accent-tint\)/.test(value) && selectors.some((s) => !CHOSEN.test(s) || PLACE.test(s))) return 'tint';
  const fill = /^background(-color)?$/.test(prop) && !/^(none|transparent)$/.test(value);
  return fill && selectors.some((s) => /:hover/.test(s) && PLACE.test(s)) ? 'place' : null;
}

/**
 * Each declaration outside tokens.css that takes a raw value instead of a token; a fold's or a screen's motion outside
 * the shared motion stylesheet; and in it, a motion with no reduced-motion form or a slide not multiplied by
 * --motion-distance.
 */
export function cssViolations(file: string, css: string): Violation[] {
  if (file.endsWith('tokens.css')) return [];
  // Blank out comments, keeping their newlines, so line numbers stay true.
  const text = css.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));
  const blocks = blocksOf(text);
  const around = (at: number) => blocks.filter((b) => b.start < at && at < b.end).sort((a, b) => a.start - b.start);
  const shared = SHARED_MOTION.test(file);
  const lineOf = (at: number) => text.slice(0, at).split('\n').length;
  const found: Violation[] = [];
  const unreduced: { selector: string; line: number }[] = [];
  for (const m of text.matchAll(/([\w-]+)\s*:\s*([^;{}]+)(?=[;}])/g)) {
    // A selector such as a:hover isn't a declaration: declarations follow { or ; on their own.
    // Read back a character at a time: copying the file so far for each of its declarations took seconds over the app.
    let start = m.index;
    while (start > 0 && /\s/.test(text[start - 1]!)) start--;
    if (text[start - 1] !== '{' && text[start - 1] !== ';') continue;
    const [prop, value] = [m[1]!.toLowerCase(), m[2]!.trim()];
    const line = lineOf(m.index);
    // A tag's colour is only ever inside its pill, so only the pill's stylesheet reads the tag colours.
    const tagColour = /var\(--tag-/.test(value) && !/(^|\/)components\/ds\/tags\.css$/.test(file);
    const rule = tagColour ? 'tag' : ruleFor(prop, value);
    if (rule) found.push({ file, line, rule, text: `${m[1]}: ${value}` });
    const heads = around(m.index).map((b) => b.head);
    const selector = heads.at(-1) ?? '';
    const state = stateRule(selectorsOf(selector), prop, value);
    if (state) found.push({ file, line, rule: state, text: `${selectorsOf(selector).join(', ')} { ${m[1]}: ${value} }` });
    const moves = MOTION.test(prop) && value !== 'none';
    if (!shared && moves && (/grid-template-rows/.test(value) || /\[data-(enter|leave|arrive)\b/.test(selector))) {
      found.push({ file, line, rule: 'shared', text: `${m[1]}: ${value}` });
    }
    if (!shared) continue;
    if (heads.some((h) => h.startsWith('@keyframes'))) {
      if (prop === 'transform' && /translate/.test(value) && !/var\(--motion-distance\)/.test(value) && !/translate[XY]?\(0\)/.test(value)) {
        found.push({ file, line, rule: 'distance', text: `transform: ${value}` });
      }
    } else if (moves && !heads.some((h) => REDUCED.test(h))) {
      for (const one of selectorsOf(selector)) unreduced.push({ selector: one, line });
    }
  }
  for (const { head, start } of blocks) if (head.match(HAS)?.some((has) => READS_THE_PAGE.test(has)) || selectorsOf(head).some(restylesAll)) found.push({ file, line: lineOf(start), rule: 'restyle', text: head.trim().replace(/\s+/g, ' ') });
  // In the shared motion stylesheet, each rule that moves something says how it goes with reduced motion.
  const reduced = new Set(blocks.filter((b) => around(b.start).some((a) => REDUCED.test(a.head))).flatMap((b) => selectorsOf(b.head)));
  const said = new Set<string>();
  for (const { selector, line } of unreduced) {
    if (reduced.has(selector) || said.has(selector)) continue;
    said.add(selector);
    found.push({ file, line, rule: 'reduced', text: selector });
  }
  return found.sort((a, b) => a.line - b.line);
}

const GLYPHS = /[›‹▾▸✓×✕•★]/g;
// A + before a word is the plus icon typed as text, as in "+ Task"; one before a number is a sign, as in "+3 more".
const PLUS = /^\s*\+ ?\p{L}/u;
type Node = { type: string; start: number; [key: string]: unknown };
const isNode = (x: unknown): x is Node => typeof x === 'object' && x !== null && typeof (x as Node).type === 'string';

/** Strings an expression can render, without going into JSX inside it, which is checked on its own. */
function strings(node: unknown, out: string[] = []): string[] {
  if (Array.isArray(node)) node.forEach((n) => strings(n, out));
  else if (isNode(node)) {
    if (node.type === 'JSXElement' || node.type === 'JSXFragment') return out;
    if (node.type === 'Literal' && typeof node.value === 'string') out.push(node.value);
    else if (node.type === 'TemplateElement') out.push(String((node.value as { cooked?: string }).cooked ?? ''));
    else for (const [key, value] of Object.entries(node)) if (key !== 'type') strings(value, out);
  }
  return out;
}

// The parts that draw a tick: the check circle, for done; Checkbox, for a choice; and the day chips, whose box is the chip.
const TICKS = /(^|\/)components\/(TaskRow|DayChips|ds\/Checkbox)\.tsx$/;

// Planning's delete is a hook's, asked for by the row that calls it (StretchRow.tsx).
const ASKED_FOR = /(^|\/)components\/planning\/usePlanning\.ts$/;

/**
 * Text glyphs used as icons, buttons built by hand with the btn class outside components/ds, the system's own checkboxes,
 * durations read from the styles anywhere but app/motion.ts, a delete that doesn't ask, and red on anything but Drop, Delete and erasing a device.
 */
export function tsxViolations(file: string, source: string): Violation[] {
  const found: (Violation & { start: number })[] = [];
  const at = (start: number) => source.slice(0, start).split('\n').length;
  const buttonsAllowed = /(^|\/)components\/ds\//.test(file);
  const readsDurations = /(^|\/)app\/motion\.ts$/.test(file);
  const visit = (node: unknown): void => {
    if (Array.isArray(node)) return node.forEach(visit);
    if (!isNode(node)) return;
    if (node.type === 'JSXElement' || node.type === 'JSXFragment') {
      for (const child of node.children as Node[]) {
        const texts = child.type === 'JSXText' ? [String(child.value)] : child.type === 'JSXExpressionContainer' ? strings(child.expression) : [];
        for (const glyph of texts.join('').match(GLYPHS) ?? []) found.push({ file, line: at(child.start), rule: 'glyph', text: glyph, start: child.start });
        if (texts.some((t) => PLUS.test(t))) found.push({ file, line: at(child.start), rule: 'glyph', text: '+', start: child.start });
      }
    }
    if (node.type === 'JSXOpeningElement' && !buttonsAllowed && (node.name as Node & { name?: string }).name === 'button') {
      const cls = (node.attributes as Node[]).find((a) => a.type === 'JSXAttribute' && (a.name as { name?: string }).name === 'className');
      if (cls && strings(cls.value).some((s) => /(^|\s)btn(\s|$)/.test(s))) {
        const end = (cls as { end?: number }).end ?? cls.start;
        found.push({ file, line: at(node.start), rule: 'button', text: `<button ${source.slice(cls.start, end)}`, start: node.start });
      }
    }
    // The system's square fits nothing here: done is the check circle, and a choice is Checkbox. A switch is drawn as one.
    if (node.type === 'JSXOpeningElement' && !TICKS.test(file) && (node.name as Node & { name?: string }).name === 'input') {
      const value = (name: string) => strings((node.attributes as Node[]).find((a) => a.type === 'JSXAttribute' && (a.name as { name?: string }).name === name)?.value);
      if (value('type').includes('checkbox') && !value('role').includes('switch')) {
        found.push({ file, line: at(node.start), rule: 'checkbox', text: '<input type="checkbox">', start: node.start });
      }
    }
    // A build writes 200ms as .2s, so a duration's number means nothing without its unit, which motion.ts's ms() reads. A
    // property named by a variable may be a duration, as in a helper that takes the token.
    if (node.type === 'CallExpression' && !readsDurations && ((node.callee as Node).property as Node | undefined)?.name === 'getPropertyValue') {
      const [name] = node.arguments as Node[];
      if (name && (name.type !== 'Literal' || /^--dur-/.test(String(name.value)))) {
        found.push({ file, line: at(node.start), rule: 'duration', text: `getPropertyValue(${source.slice(name.start, (name as { end?: number }).end)})`, start: node.start });
      }
    }
    // Red is only for Drop, Delete and what erases the plan from a device (design.md, Words). Words read from elsewhere, such as props, have none here to check.
    const button = node.type === 'JSXElement' && (node.openingElement as Node);
    const attrs = button && (button.name as { name?: string }).name === 'Button' ? (button.attributes as Node[]) : [];
    const props = node.type === 'ObjectExpression' ? (node.properties as Node[]) : [];
    const of = (list: Node[], name: string) => strings(list.find((x) => ((x.name ?? x.key) as { name?: string } | undefined)?.name === name)?.value);
    if (of(attrs, 'variant').includes('destructive') || of(props, 'tone').includes('danger')) {
      const words = button ? (node.children as Node[]).flatMap((c) => (c.type === 'JSXText' ? String(c.value) : strings(c))).join('').trim() : of(props, 'label').join('');
      if (words && !/\b(drop|delete|erase|sign out anyway)/i.test(words)) found.push({ file, line: at(node.start), rule: 'red', text: words, start: node.start });
    }
    // A field's error has an id, or takes one from useFieldError, for its field's aria-describedby (WCAG 1.3.1).
    if (node.type === 'JSXOpeningElement') {
      const attrs = node.attributes as Node[];
      const cls = attrs.find((a) => a.type === 'JSXAttribute' && (a.name as { name?: string }).name === 'className');
      const tied = attrs.some((a) => a.type === 'JSXSpreadAttribute' || (a.type === 'JSXAttribute' && (a.name as { name?: string }).name === 'id'));
      if (cls && !tied && strings(cls.value).some((s) => /(^|\s)fielderr(\s|$)/.test(s))) {
        const end = (cls as { end?: number }).end ?? cls.start;
        found.push({ file, line: at(node.start), rule: 'fielderr', text: source.slice(cls.start, end), start: node.start });
      }
    }
    for (const [key, value] of Object.entries(node)) if (key !== 'type') visit(value);
  };
  visit(parseAst(source, { lang: file.endsWith('.ts') ? 'ts' : 'tsx' } as never));
  // Every delete asks first, with the one question (design.md, Words): in the file that deletes, or by a popup's bar given what goes.
  if (!ASKED_FOR.test(file) && !/<DeleteQuestion\b|\bremove=\{\{[^}]*\bwhat:/.test(source)) {
    for (const m of source.matchAll(/\b(?:deleteTasks|deleteNote|deleteGoal|deletePlanning|deleteBoth)\(|\bcloseTask\([^;]*?'deleted'/g)) {
      found.push({ file, line: at(m.index), rule: 'ask', text: m[0], start: m.index });
    }
  }
  return found.sort((a, b) => a.start - b.start).map(({ start: _, ...v }) => v);
}
