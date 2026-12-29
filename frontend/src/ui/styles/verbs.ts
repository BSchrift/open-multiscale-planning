// The glossary's words, as checks over the source: nothing the app shows or says uses a retired verb, and a control's
// screen-reader name starts with the words it shows. docs/design.md#words has the glossary; verbs.test.ts runs the
// checks over the web app, the Mac app's own menus and the iPhone's widgets. Test-only: nothing in the app imports this.

import { parseAst } from 'vite';

export interface Offence {
  file: string;
  line: number;
  rule: 'retired' | 'name';
  text: string;
}

// Each retired word, matched whole with its inflections, and the glossary's word for it now.
const RETIRED: RegExp[] = [
  /\bfinish(?:es|ed|ing)?\b/i, // Mark done, Done
  /\bcompleted\b/i, // Done
  /\balready done\b/i, // Mark done
  /\bmet\b/i, // Mark done, Mark not done, Done
  /\bcancell?ed\b/i, // Dropped
  /\bcancel (?:them|it|…,)/i, // Drop them
  /\bdiscontinu(?:e|es|ed|ing)\b/i, // Drop
  /\barchive(?: it)?\b(?!d)/i, // Drop; the Archived list keeps its name
  /\b(?:take|takes|taking) (?:off|out of)\b/i, // Remove from {place}
  /\btook\b.*\b(?:off|out)\b/i, // Removed {name} from {place}.
  /\bremove from week\b/i, // Remove from this week
  /\bback to to schedule\b/i, // Remove from calendar
  /\bkeep (?:in plan|.+ in the plan)\b/i, // Add to this week
  /\b(?:move|change|done) (?:end )?date\b/i, // Update date, Update end date
  /\bdone moved\b/i, // {Project} ends {date}.
  /\bleave the rest for later\b/i, // Skip for now
  /\bkeep them\b/i, // Cancel
  /\bdelete\/done\b/i, // Delete…
  /\S restored\.$/, // Restored {name}.
  /^Move…$/, // Move to…
  /\bignored\b/i, // Not picked at last planning
  /\berase[sd]?\b/i, // Delete this device's data?, deleted from this device
  /\b(?:took off|came off|freed)\b/i, // Removed, for a block taken off as a consequence
  /^(?:Exit|Got it)$/, // Close; Save and exit stays
  /\bin your Inbox\b/i, // {n} to sort in Inbox
  /^New (?:goal|task|milestone|project|practice)\b/, // Add goal, Add task, …; Goal name and Milestone name
  /^\+ ?[A-Z]/, // Add …
  /^Plan your week\b/, // Start planning, then Keep going
  /\bSchedule (?:the week|one at a time)\b/, // Schedule…
  /\bbehind pace\b/i, // Behind
  /\blate\b/i, // Overdue
  /\b(?:spent|delivered)\b/i, // worked
  /^Logg?(?:ed)? (?:…|\d)/, // Answered {name} with Some, 15m worked.
  /^Save Partly$/, // Save
  /^(?:Show|Hide)\b.*\bdone\b/, // Done, {n}: a fold header
  /\bmissed\b/i, // To answer (F28)
  /^Details$/, // Open (F29)
  /\busual time\b/i, // Set time, a practice's time; planning's "your usual time" is its own
  /\baround (?:a time|\d|…)/i, // Set time, at 7am
  /\busually (?:\d|…)/i, // at 7am
];

/** Words one place keeps though they're retired everywhere else, and why. */
const KEPT: [RegExp, RegExp][] = [
  // Pick's reason for showing a project names the milestone that's new, and adds nothing.
  [/(^|\/)screens\/planning\/pick\/model\.ts$/, /^New milestone$/],
];

// Finish stays only for planning a week or a stretch, where nothing is marked done.
// Your usual time is when you usually plan, offered beside planning's times: not a practice's set time.
const PLANNING_USUAL = /\byour usual time\b/i;
const PLANNING_FINISH = /\bfinish(?:ing)? planning\b|^Ready to finish$|^Finishing pushes these blocks|\bcan still finish short\b|^Started, not finished\.$/i;
const PLANNING = /(^|\/)(?:screens\/(?:planning|plan)|components\/planning)\//;
const FINISH_STEP = /^(?:Continue to )?Finish(?: plan| and plan the week)?$/;
// Words that don't name something done to a record.
const NOT_RECORDS = /^Sign-in didn't finish\. Try again\.$/;
// Keep them answers Pick's question when a task taken out of the week has blocks still to come: the task leaves the
// week and its blocks stay. It isn't Cancel, which is Esc there.
const KEEP_BLOCKS = /(^|\/)screens\/planning\/pick\/UnpickAsk\.tsx$/;

// Words in these attributes are never shown or spoken.
const NOT_WORDS = /^(?:className|class|style|id|key|ref|role|type|href|src|name|htmlFor|data-.+|aria-(?:controls|describedby|labelledby|live|hidden|current|haspopup|expanded|pressed|selected|checked|level))$/;
// Calls whose strings are never shown: logs, timings and lookups.
const NOT_SHOWN = /^(?:console\.\w+|perf\.\w+|.*\.(?:getItem|setItem|removeItem|querySelector|querySelectorAll|closest|addEventListener|removeEventListener|matchMedia|startsWith|endsWith|includes|split|replace|test|match|get|has|delete|set)|require|import)$/;
const SQL = /\b(?:SELECT|FROM|WHERE|INSERT INTO|UPDATE \w+ SET|DELETE FROM)\b/;

// A control someone presses, whose screen-reader name starts with the words it shows (WCAG 2.5.3), so saying them
// presses it.
const CONTROLS = /^(?:button|Button|a|Chip|option|summary)$/;
const CONTROL_ROLES = /^(?:button|link|menuitem|menuitemcheckbox|menuitemradio|tab|switch|checkbox|radio|option)$/;

/** Whether a string reads as words someone sees: it has a capital, or two words. */
const prose = (s: string) => /[A-Z]|\S \S/.test(s);

/** Whether words use a retired verb. */
export function retired(file: string, text: string): boolean {
  if (NOT_RECORDS.test(text) || (PLANNING.test(file) && FINISH_STEP.test(text)) || (KEEP_BLOCKS.test(file) && text === 'Keep them')) return false;
  if (KEPT.some(([where, what]) => where.test(file) && what.test(text))) return false;
  const t = text.replace(PLANNING_FINISH, '').replace(PLANNING_USUAL, '');
  return RETIRED.some((rx) => rx.test(t));
}

type Node = { type: string; start: number; end: number; [key: string]: unknown };
const isNode = (x: unknown): x is Node => typeof x === 'object' && x !== null && typeof (x as Node).type === 'string';
const squash = (s: string) => s.replace(/\s+/g, ' ').trim();
// Words only, for comparing a name with what its control shows.
const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\d]+/gu, ' ').trim();

function calleeName(node: Node): string {
  if (node.type === 'Identifier') return String(node.name);
  if (node.type === 'MemberExpression') return `${calleeName(node.object as Node)}.${(node.property as Node).name ?? ''}`;
  return '';
}

/** The words an element shows: its text, with … for anything worked out when it runs. */
function shown(el: Node): string {
  const parts = (el.children as Node[]).map((child) => {
    if (child.type === 'JSXText') return String(child.value);
    if (child.type === 'JSXElement' || child.type === 'JSXFragment') return shown(child);
    if (child.type === 'JSXExpressionContainer') {
      const e = child.expression as Node;
      if (e.type === 'JSXEmptyExpression') return '';
      if (e.type === 'Literal' && typeof e.value === 'string') return e.value;
      return '…';
    }
    return '';
  });
  return squash(parts.join(''));
}

/** A string or template's words, with … for each value filled in. */
function words(node: Node | undefined): string | null {
  if (!node) return null;
  if (node.type === 'Literal' && typeof node.value === 'string') return node.value;
  if (node.type === 'TemplateLiteral') return (node.quasis as Node[]).map((q) => String((q.value as { cooked?: string }).cooked ?? '')).join('…');
  if (node.type === 'JSXExpressionContainer') return words(node.expression as Node);
  return null;
}

/** Retired verbs in what a TypeScript or TSX file shows or says, and screen-reader names that don't start with what their control shows. */
export function sourceOffences(file: string, source: string): Offence[] {
  const found: (Offence & { start: number })[] = [];
  const at = (start: number) => source.slice(0, start).split('\n').length;
  const check = (text: string, start: number) => {
    const t = squash(text);
    if (t && prose(t) && !SQL.test(t) && retired(file, t)) found.push({ file, line: at(start), rule: 'retired', text: t, start });
  };
  const visit = (node: unknown): void => {
    if (Array.isArray(node)) return node.forEach(visit);
    if (!isNode(node)) return;
    switch (node.type) {
      case 'ImportDeclaration':
      case 'ExportAllDeclaration':
      case 'TSTypeAnnotation':
      case 'TSTypeAliasDeclaration':
      case 'TSInterfaceDeclaration':
      case 'TSLiteralType':
        return;
      case 'JSXAttribute': {
        const name = String((node.name as Node).name ?? '');
        if (NOT_WORDS.test(name)) return;
        break;
      }
      case 'CallExpression':
        if (NOT_SHOWN.test(calleeName(node.callee as Node))) return;
        break;
      case 'NewExpression':
        if (/Error$/.test(calleeName(node.callee as Node))) return;
        break;
      case 'Property':
        if (!node.computed) return visit(node.value);
        break;
      case 'BinaryExpression':
        if (/^[!=]==?$/.test(String(node.operator))) return;
        break;
      case 'SwitchCase':
        return visit(node.consequent);
      case 'JSXElement': {
        const text = shown(node);
        const ownText = (node.children as Node[]).some((c) => c.type === 'JSXText' && String(c.value).trim());
        if (ownText) check(text, node.start);
        const opening = node.openingElement as Node;
        const attr = (n: string) => (opening.attributes as Node[]).find((a) => a.type === 'JSXAttribute' && (a.name as Node).name === n);
        // A row drawn as one control, its parts each in their own element, is named for what it holds, not a label.
        const parts = (node.children as Node[]).filter((c) => c.type === 'JSXElement' && shown(c).trim()).length;
        const control = parts < 2 && (CONTROLS.test(String((opening.name as Node).name ?? '')) || CONTROL_ROLES.test(words(attr('role')?.value as Node) ?? ''));
        const name = control ? words(attr('aria-label')?.value as Node) : null;
        // A + before the words reads as Add: "+ Task" can be named "Add task to …".
        const lead = plain(text.split('…')[0]!);
        if (name != null && lead && !plain(name).startsWith(lead) && !(text.startsWith('+') && plain(name).startsWith(`add ${lead}`))) {
          found.push({ file, line: at(node.start), rule: 'name', text: `${squash(name)} (shows ${text})`, start: node.start });
        }
        break;
      }
      case 'JSXText':
        return;
      case 'Literal':
        if (typeof node.value === 'string') check(node.value, node.start);
        return;
      case 'TemplateLiteral': {
        check(words(node)!, node.start);
        return visit(node.expressions);
      }
    }
    for (const [key, value] of Object.entries(node)) if (key !== 'type') visit(value);
  };
  visit(parseAst(source, { lang: file.endsWith('.tsx') ? 'tsx' : 'ts' } as never));
  return found.sort((a, b) => a.start - b.start).map(({ start: _, ...v }) => v);
}

/** Retired verbs in a Swift file's strings, such as a widget's Text and accessibilityLabel. */
export function swiftOffences(file: string, source: string): Offence[] {
  const found: Offence[] = [];
  source.split('\n').forEach((line, i) => {
    if (/^\s*\/\//.test(line)) return;
    for (const m of line.matchAll(/"((?:[^"\\]|\\.)*)"/g)) {
      const text = squash(m[1]!.replace(/\\\([^)]*\)/g, '…'));
      if (text && prose(text) && retired(file, text)) found.push({ file, line: i + 1, rule: 'retired', text });
    }
  });
  return found;
}
