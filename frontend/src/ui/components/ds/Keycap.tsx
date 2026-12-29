// A key, drawn as a cap (docs/design.md). On a button, Button draws it from `keys` at the button's end: the cap says
// nothing to a screen reader, and the button carries aria-keyshortcuts. Where the keys are the content, as in Settings'
// capture shortcut and the lists of all keys, `read` has them read out in words: "Option Space".

import { Icon } from './Icon';

/** Each key as aria-keyshortcuts names it: how a cap shows it, and how it's read out. */
const KEYS: Record<string, [shown: string, said: string]> = {
  Meta: ['⌘', 'Command'],
  Alt: ['⌥', 'Option'],
  Shift: ['⇧', 'Shift'],
  Control: ['⌃', 'Control'],
  Escape: ['esc', 'Escape'],
  Enter: ['', 'Return'],
  Space: ['Space', 'Space'],
  ',': [',', 'Comma'],
  ArrowUp: ['↑', 'Up Arrow'],
  ArrowDown: ['↓', 'Down Arrow'],
  ArrowLeft: ['←', 'Left Arrow'],
  ArrowRight: ['→', 'Right Arrow'],
};

/** Keys in aria-keyshortcuts' form, such as Alt+Space, in words: "Option Space". */
export const keysSaid = (keys: string) =>
  keys
    .split('+')
    .map((k) => KEYS[k]?.[1] ?? k)
    .join(' ');

export function Keycap(props: { keys: string; read?: boolean }) {
  const cap = (
    <kbd className="keycap" aria-hidden="true">
      {props.keys.split('+').map((k) => (k === 'Enter' ? <Icon key={k} name="return" size={16} /> : <span key={k}>{KEYS[k]?.[0] ?? k}</span>))}
    </kbd>
  );
  if (!props.read) return cap;
  return (
    <span className="keysaid">
      {cap}
      <span className="sr">{keysSaid(props.keys)}</span>
    </span>
  );
}
