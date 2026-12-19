// The design system's rules, as checks over the source: stylesheets take every raw value from tokens.css, a tag's
// colour is read only by the pill's own stylesheet, long words break without breaking anywhere or hyphenating, sticky
// and fixed surfaces are opaque, a control is never hidden until hovered, and a layer's slide is multiplied by
// --motion-distance; components draw icons with the SVG set and buttons with the shared Button (no hand-built btn or
// link), a field's error has an id for its field to name, a destructive Yes is never filled in the accent, and nothing but
// the layer stack sets inert or aria-modal. docs/design.md explains the rules; designRules.test.ts runs them over the app.
// Test-only: nothing in the app imports this.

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
/** Where a string may break anywhere: addresses and pasted strings, which have no word breaks of their own. */
const WRAP_ANYWHERE = /(^|\/)components\/attachments\/attachments\.css$/;
/** A description or its links, which hold pasted addresses. */
const PASTED = /\.(notes|notesarea|nownotes|nowlinks)\b/;
/** See-through on purpose, as the layer under a sheet or the veil over a cleared Inbox is. */
const SEE_THROUGH = /^\.(scrim|pxwrap|capoverlay|overlay|clearveil)$/;
/** The derived colours and words that let what's under show through. */
const TRANSLUCENT = /var\(--(hairline|wash|pressed|danger-tint|warn-tint|ok-tint|placing-tint|scrim)\)|\btransparent\b|color-mix\(|rgba?\(/;
/** The keyframes that move a layer in or out: Sheet, popover, Menu, toast, the corner card and pill, the placing tray. */
const LAYER_MOTION = /^(sheet|taskpop|missed|srin|menu|popover|toast|prompt|tray)[\w-]*$/;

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

/** Each declaration outside tokens.css that takes a raw value instead of a token, or breaks a rule of its rule's. */
export function cssViolations(file: string, css: string): Violation[] {
  if (file.endsWith('tokens.css')) return [];
  // Blank out comments, keeping their newlines, so line numbers stay true.
  const text = css.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));
  const found: Violation[] = [...ruleViolations(file, text)];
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

/** Rules about a whole rule: its selector with its declarations, and the keyframes a layer moves by. */
function ruleViolations(file: string, text: string): Violation[] {
  const found: Violation[] = [];
  const line = (at: number) => text.slice(0, at).split('\n').length;
  for (const m of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selector = m[1]!.trim().replace(/\s+/g, ' ');
    const body = m[2]!;
    const at = line(m.index + m[0].indexOf('{'));
    // Words break where they must, without breaking anywhere, which also shrinks a flex item's least width to a letter.
    if (/overflow-wrap:\s*anywhere/.test(body) && !WRAP_ANYWHERE.test(file) && !PASTED.test(selector)) found.push({ file, line: at, rule: 'wrap', text: `${selector} { overflow-wrap: anywhere }` });
    if (/hyphens:\s*auto/.test(body)) found.push({ file, line: at, rule: 'wrap', text: `${selector} { hyphens: auto }` });
    // Sticky and fixed surfaces that hold content are opaque, so what scrolls under them never shows through.
    const pinned = /position:\s*(sticky|fixed)/.test(body);
    const bg = /(?:^|;|\s)background(?:-color)?:\s*([^;]+)/.exec(body)?.[1];
    const seeThrough = selector.split(',').every((one) => SEE_THROUGH.test(one.trim().split(/[\s>+~]+/).pop()!.replace(/:.*$/, '')));
    if (pinned && bg && TRANSLUCENT.test(bg) && !seeThrough) found.push({ file, line: at, rule: 'opaque', text: `${selector} { background: ${bg.trim()} }` });
    // A control is there at rest or not at all: never hidden until the pointer finds it.
    if (/:not\(:hover\)/.test(selector) && /(?:^|;|\s)opacity:\s*0\s*(;|$)/.test(body)) found.push({ file, line: at, rule: 'hover', text: `${selector} { opacity: 0 }` });
  }
  // A layer's slide in or out goes by --motion-distance, which reduced motion sets to 0.
  for (const m of text.matchAll(/@keyframes\s+([\w-]+)\s*\{((?:[^{}]*\{[^{}]*\})*)[^{}]*\}/g)) {
    if (!LAYER_MOTION.test(m[1]!)) continue;
    for (const t of m[2]!.matchAll(/transform:\s*([^;}]+)/g)) {
      if (/translate/.test(t[1]!) && !/var\(--motion-distance\)/.test(t[1]!) && !/translate[XY]?\(0\)/.test(t[1]!)) {
        found.push({ file, line: line(m.index + (t.index ?? 0)), rule: 'distance', text: `@keyframes ${m[1]} { transform: ${t[1]!.trim()} }` });
      }
    }
  }
  return found;
}

const GLYPHS = /[›‹▾▸✓×✕•★–⋯⠿−↵↩↻]/g;
/** A plus or minus as an element's whole text, typed as the icon, not a sign on a number. */
const SIGN = /^\s*[+-]\s*$/;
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

/** Text glyphs used as icons, and buttons built by hand with the btn class outside components/ds. */
export function tsxViolations(file: string, source: string): Violation[] {
  const found: (Violation & { start: number })[] = [];
  const at = (start: number) => source.slice(0, start).split('\n').length;
  const buttonsAllowed = /(^|\/)components\/ds\//.test(file);
  const visit = (node: unknown): void => {
    if (Array.isArray(node)) return node.forEach(visit);
    if (!isNode(node)) return;
    if (node.type === 'JSXElement' || node.type === 'JSXFragment') {
      const shown = (node.children as Node[]).filter((c) => c.type !== 'JSXText' || String(c.value).trim());
      for (const child of node.children as Node[]) {
        const texts = child.type === 'JSXText' ? [String(child.value)] : child.type === 'JSXExpressionContainer' ? strings(child.expression) : [];
        for (const glyph of texts.join('').match(GLYPHS) ?? []) found.push({ file, line: at(child.start), rule: 'glyph', text: glyph, start: child.start });
        if (texts.some((t) => PLUS.test(t) || (shown.length === 1 && SIGN.test(t)))) found.push({ file, line: at(child.start), rule: 'glyph', text: '+', start: child.start });
      }
    }
    if (node.type === 'JSXOpeningElement' && !buttonsAllowed && (node.name as Node & { name?: string }).name === 'button') {
      const cls = (node.attributes as Node[]).find((a) => a.type === 'JSXAttribute' && (a.name as { name?: string }).name === 'className');
      // A text action is the shared Button, quiet or compact secondary by its job; a link is only ever inside a sentence.
      if (cls && strings(cls.value).some((s) => /(^|\s)(btn|link)(\s|$)/.test(s))) {
        const end = (cls as { end?: number }).end ?? cls.start;
        found.push({ file, line: at(node.start), rule: 'button', text: `<button ${source.slice(cls.start, end)}`, start: node.start });
      }
    }
    if (node.type === 'JSXOpeningElement') {
      const attrs = node.attributes as Node[];
      const named = (name: string) => attrs.find((a) => a.type === 'JSXAttribute' && (a.name as { name?: string }).name === name);
      // VoiceOver doesn't keep to aria-modal; the layer stack (layers.ts) makes what's behind inert instead.
      const modal = named('aria-modal');
      if (modal) found.push({ file, line: at(node.start), rule: 'layer', text: 'aria-modal', start: node.start });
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
  // Inert is the layer stack's to set: one set elsewhere outlives the layer it was for, or lifts another's.
  if (!/(^|\/)components\/layers\.ts$/.test(file)) {
    for (const m of source.matchAll(/setAttribute\(\s*['"]inert['"]/g)) found.push({ file, line: at(m.index), rule: 'layer', text: "setAttribute('inert')", start: m.index });
  }
  // A destructive question's Yes is destructive filled, never the accent (cf-confirm-part).
  for (const m of source.matchAll(/<Button\b([^>]*)>\s*Yes, (delete|drop)/g)) {
    if (/variant="primary"/.test(m[1]!) && !/variant="destructive"/.test(m[1]!)) found.push({ file, line: at(m.index), rule: 'confirm', text: `Yes, ${m[2]} in the accent`, start: m.index });
  }
  return found.sort((a, b) => a.start - b.start).map(({ start: _, ...v }) => v);
}
