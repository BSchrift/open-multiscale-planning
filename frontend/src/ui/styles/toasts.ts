// The toasts' words, as checks over the source (docs/design.md#toasts): each is one sentence that starts with a past-tense
// verb and names the thing, or one Couldn't sentence. toasts.test.ts runs them over the app. Test-only: nothing in the app
// imports this.

import { parseAst } from 'vite';

export interface ToastOffence {
  file: string;
  line: number;
  text: string;
}

/** What a toast says was done, first. A step taken back says so with Undid or Redid and the step's own words. */
const VERBS =
  /^(Added|Answered|Brought back|Changed|Connected|Deleted|Dismissed|Dropped|Extended|Freed|Installed|Kept|Left|Made|Marked|Merged|Moved|Paused|Placed|Planned|Put|Raised|Removed|Renamed|Reset|Restored|Resumed|Scheduled|Shifted|Skipped|Snoozed|Split|Started|Stopped|Swapped|Turned (on|off)|Updated)\b/;
const STEP = /^(Undid|Redid): /;
/** Saved only with where: Saved to {place}., with the name on Notes and shares, and planning's own, which keeps Save and exit's verb. */
const SAVED = /^Saved (your planning|(.+ )?to .+)\.$/;

/** What's wrong with a toast's words, or null. … stands for anything worked out as it runs. */
export function toastFault(text: string): string | null {
  if (text === '…' || text === '') return null;
  if (/try again/i.test(text)) return 'Try again';
  // A name can hold anything, so only the sentence's own words are read: an end of sentence with more after it.
  if (/[.!?]\s+\S/.test(text.replace(STEP, ''))) return 'a second sentence';
  if (!/\.$/.test(text) && !/…$/.test(text)) return 'no full stop';
  if (/^Couldn't \S/.test(text) || STEP.test(text) || SAVED.test(text)) return null;
  // Its verb worked out as it runs, as …ed {name}. is, is the caller's to test.
  if (/^…/.test(text)) return null;
  return VERBS.test(text) ? null : 'no past-tense verb first';
}

type Node = { type: string; start: number; [key: string]: unknown };
const isNode = (x: unknown): x is Node => typeof x === 'object' && x !== null && typeof (x as Node).type === 'string';

/** What each const is set to, for the ones a file declares once. */
type Consts = Map<string, unknown>;

/** Every message an expression can come to, with … for what's filled in as it runs. */
function messages(node: unknown, consts: Consts): string[] {
  if (!isNode(node)) return ['…'];
  switch (node.type) {
    case 'Identifier':
      return consts.get(String(node.name)) ? messages(consts.get(String(node.name)), new Map()) : ['…'];
    case 'Literal':
      return [typeof node.value === 'string' ? node.value : '…'];
    case 'TemplateLiteral': {
      const quasis = (node.quasis as Node[]).map((q) => String((q.value as { cooked?: string }).cooked ?? ''));
      const parts = (node.expressions as unknown[]).map((e) => (isNode(e) && e.type === 'ConditionalExpression' ? messages(e, consts) : ['…']));
      return parts.reduce<string[]>((all, options, i) => all.flatMap((text) => options.map((o) => text + o + quasis[i + 1]!)), [quasis[0]!]);
    }
    case 'ConditionalExpression':
      return [...messages(node.consequent, consts), ...messages(node.alternate, consts)];
    case 'LogicalExpression':
      return [...(node.operator === '&&' ? [] : messages(node.left, consts)), ...messages(node.right, consts)];
    case 'ArrowFunctionExpression':
      return node.expression ? messages(node.body, consts) : ['…'];
    case 'CallExpression':
      // Several joined into one sentence: each is checked as its own.
      return nameOf(node.callee) === 'oneSentence' ? (node.arguments as unknown[]).flatMap((a) => messages(a, consts)) : ['…'];
    case 'ParenthesizedExpression':
    case 'TSAsExpression':
    case 'TSNonNullExpression':
      return messages(node.expression, consts);
    default:
      return ['…'];
  }
}

/** The argument each call that shows a toast says its message in. */
const SHOWS = new Map([['toast.show', 0], ['withUndo', 1], ['undoable', 1], ['notify', 0], ['act', 1], ['commit', 2]]);
/** The property of its argument's object each of these says its message in. */
const SHOWS_IN = new Map<string, [argument: number, property: string]>([['apply', [1, 'message']], ['run', [0, 'text']]]);

const nameOf = (callee: unknown): string => {
  if (!isNode(callee)) return '';
  if (callee.type === 'Identifier') return String(callee.name);
  if (callee.type === 'MemberExpression') return `${nameOf(callee.object)}.${(callee.property as { name?: string }).name ?? ''}`;
  return '';
};

/** Every toast a file shows, from the calls that show one. */
export function toastsIn(source: string, lang: 'ts' | 'tsx' = 'tsx'): { line: number; text: string }[] {
  const found: { line: number; text: string }[] = [];
  const program = parseAst(source, { lang } as never);
  const consts: Consts = new Map();
  const declared = (node: unknown): void => {
    if (Array.isArray(node)) return node.forEach(declared);
    if (!isNode(node)) return;
    const name = node.type === 'VariableDeclarator' && isNode(node.id) && node.id.type === 'Identifier' ? String(node.id.name) : '';
    if (name) consts.set(name, consts.has(name) ? null : node.init);
    for (const [key, value] of Object.entries(node)) if (key !== 'type') declared(value);
  };
  declared(program);
  const visit = (node: unknown): void => {
    if (Array.isArray(node)) return node.forEach(visit);
    if (!isNode(node)) return;
    if (node.type === 'CallExpression') {
      const at = SHOWS.get(nameOf(node.callee));
      const message = at === undefined ? undefined : (node.arguments as unknown[])[at];
      const [arg, property] = SHOWS_IN.get(nameOf(node.callee)) ?? [];
      const object = arg === undefined ? undefined : (node.arguments as unknown[])[arg];
      const held = isNode(object) && object.type === 'ObjectExpression' ? (object.properties as Node[]).find((p) => isNode(p.key) && p.key.name === property)?.value : undefined;
      if (held) for (const text of messages(held, consts)) found.push({ line: source.slice(0, node.start).split('\n').length, text });
      if (message) for (const text of messages(message, consts)) found.push({ line: source.slice(0, node.start).split('\n').length, text });
    }
    for (const [key, value] of Object.entries(node)) if (key !== 'type') visit(value);
  };
  visit(program);
  return found;
}

export const toastOffences = (file: string, source: string): ToastOffence[] =>
  toastsIn(source, file.endsWith('.tsx') ? 'tsx' : 'ts').flatMap(({ line, text }) => {
    const fault = toastFault(text);
    return fault ? [{ file, line, text: `${fault}: ${text}` }] : [];
  });
