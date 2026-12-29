// The design system's rules, as checks over the source: stylesheets take every raw value from tokens.css, a tag's
// colour is read only by the pill's own stylesheet, and
// components draw icons with the SVG set and buttons with the shared Button, ticks with the check circle or the shared Checkbox, and a field's error has an id for its field
// to name. partViolations finds what a screen still builds by hand though components/ds has a part for it; the ones left
// from before the parts are counted in designRules.left.json, and none can be added. docs/design.md explains the rules;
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

/** The rule a declaration breaks, if any. */
function ruleFor(prop: string, value: string): string | null {
  const v = value.replace(/!important/, '').trim();
  // A url() holds an image, such as the select's chevron, whose colours aren't the page's.
  if (!/^--/.test(prop) && COLOUR.test(v.replace(/url\([^)]*\)/g, ''))) return 'colour';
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

/** Each declaration outside tokens.css that takes a raw value instead of a token. */
export function cssViolations(file: string, css: string): Violation[] {
  if (file.endsWith('tokens.css')) return [];
  // Blank out comments, keeping their newlines, so line numbers stay true.
  const text = css.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));
  const found: Violation[] = [];
  for (const m of text.matchAll(/([\w-]+)\s*:\s*([^;{}]+)(?=[;}])/g)) {
    // A selector such as a:hover isn't a declaration: declarations follow { or ; on their own.
    const before = text.slice(0, m.index).replace(/\s+$/, '').at(-1);
    if (before !== '{' && before !== ';') continue;
    // A tag's colour is only ever inside its pill, so only the pill's stylesheet reads the tag colours.
    const tagColour = /var\(--tag-/.test(m[2]!) && !/(^|\/)components\/ds\/tags\.css$/.test(file);
    const rule = tagColour ? 'tag' : ruleFor(m[1]!.toLowerCase(), m[2]!);
    if (rule) found.push({ file, line: text.slice(0, m.index).split('\n').length, rule, text: `${m[1]}: ${m[2]!.trim()}` });
  }
  return found;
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

/** Text glyphs used as icons, buttons built by hand with the btn class outside components/ds, and the system's own checkboxes. */
export function tsxViolations(file: string, source: string): Violation[] {
  const found: (Violation & { start: number })[] = [];
  const at = (start: number) => source.slice(0, start).split('\n').length;
  const buttonsAllowed = /(^|\/)components\/ds\//.test(file);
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
  visit(parseAst(source, { lang: 'tsx' } as never));
  return found.sort((a, b) => a.start - b.start).map(({ start: _, ...v }) => v);
}

/** Where the kinds' colours belong: blocks and their edges, KindMark, Meter, Timeline and the calendar's key. */
const KIND_CSS = /(^|\/)components\/ds\/(?:block|parts)\.css$/;
const KIND_COLOUR = /var\(--(?:project|practice|oneoff)(?:-tint|-ink)?\)/;
/** Words a control is held back by while something runs. */
const BUSY = /^(?:busy|pending|saving|working|checking|syncing)$/i;
/** A list's row built by hand, by the classes the screens gave them. */
const ROW = /(^|\s)(?:taskrow|planrow|setrow|nrow|maintrow|inboxrow|taskline|backlogline|trow|schedrow|clrow)(\s|$)/;

/**
 * Each toast action other than Undo, and the lasting way to the same thing: the toast goes, so it can't be the only one.
 * A new one is added here with its path.
 */
export const TOAST_ACTIONS: Record<string, string> = {
  "What's New": "Help › What's New",
  Connect: "Settings' Google Calendar card",
  'Choose a time': "the task's To schedule section",
};

const attr = (node: Node, name: string) => (node.attributes as Node[]).find((a) => a.type === 'JSXAttribute' && (a.name as { name?: string }).name === name);
const names = (node: unknown): string[] =>
  Array.isArray(node) ? node.flatMap(names) : isNode(node) ? [...(node.type === 'Identifier' ? [String(node.name)] : []), ...Object.values(node).flatMap(names)] : [];

/** What a screen builds by hand that a part in components/ds draws, and the kinds' colours and the tint out of place. */
export function partViolations(file: string, source: string): Violation[] {
  if (/(^|\/)(?:components\/(?:ds\/|TaskRow|Pill|Sheet|Menu|Popover|Toast|SearchList)|styles\/tokens)/.test(file) && !file.endsWith('.css')) return [];
  if (file.endsWith('.css')) {
    if (file.endsWith('tokens.css')) return [];
    const text = source.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));
    return text.split('\n').flatMap((line, i) => {
      const out: Violation[] = [];
      const add = (rule: string, found: string) => out.push({ file, line: i + 1, rule, text: found });
      for (const m of line.match(new RegExp(KIND_COLOUR, 'g')) ?? []) if (!KIND_CSS.test(file)) add('kind', m);
      for (const m of line.match(/var\(--accent-tint\)/g) ?? []) add('tint', m);
      for (const m of line.match(/attr\(data-tip\)/g) ?? []) add('tip', m);
      return out;
    });
  }
  const found: (Violation & { start: number })[] = [];
  const add = (node: Node, rule: string, text: string) => found.push({ file, line: source.slice(0, node.start).split('\n').length, rule, text, start: node.start });
  const visit = (node: unknown): void => {
    if (Array.isArray(node)) return node.forEach(visit);
    if (!isNode(node)) return;
    if (node.type === 'JSXElement') {
      const open = node.openingElement as Node;
      const tag = String((open.name as { name?: string }).name ?? '');
      const cls = strings(attr(open, 'className')?.value).join(' ');
      const own = /^[a-z]/.test(tag);
      if (own && attr(open, 'title')) add(node, 'tip', `<${tag} title>`);
      const off = attr(open, 'disabled');
      if (off && names(off.value).some((n) => BUSY.test(n))) add(node, 'busy', `<${tag} disabled={…}>`);
      if (tag === 'label' && attr(open, 'htmlFor')) add(node, 'label', '<label htmlFor>');
      if (tag === 'h1') add(node, 'head', '<h1>');
      if (tag === 'Sheet' && !attr(open, 'title')) add(node, 'sheethead', '<Sheet> with no title');
      if (tag === 'select') add(node, 'select', '<select>');
      if (own && ROW.test(cls)) add(node, 'row', `<${tag} className="${cls.trim()}">`);
      const buttons = (node.children as Node[]).filter((c) => c.type === 'JSXElement' && ((c.openingElement as Node).name as { name?: string }).name === 'Button');
      if (own && /(^|\s)row(\s|$)/.test(cls) && buttons.length > 1) add(node, 'buttonrow', `<${tag} className="${cls.trim()}">`);
      if (tag === 'Button' && (node.children as Node[]).some((c) => /^\s*Yes, /.test(c.type === 'JSXText' ? String(c.value) : c.type === 'JSXExpressionContainer' ? strings(c.expression)[0] ?? '' : ''))) add(node, 'confirm', '<Button>Yes, …');
    }
    // toast.show(…, { action: { label: 'Connect', … } })
    if (node.type === 'Property' && (node.key as { name?: string }).name === 'action' && isNode(node.value) && node.value.type === 'ObjectExpression') {
      const keys = (node.value.properties as Node[]).filter((p) => p.type === 'Property');
      const label = keys.find((p) => (p.key as { name?: string }).name === 'label');
      const words = label && strings(label.value)[0];
      if (words && keys.some((p) => (p.key as { name?: string }).name === 'run') && /\bstay\b/.test(source.slice(node.start, node.start + 400)) && !(words in TOAST_ACTIONS)) add(node, 'toastaction', words);
    }
    for (const [key, value] of Object.entries(node)) if (key !== 'type') visit(value);
  };
  visit(parseAst(source, { lang: 'tsx' } as never));
  return found.sort((a, b) => a.start - b.start).map(({ start: _, ...v }) => v);
}
