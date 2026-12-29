// The app's one button (docs/design.md): primary (the one filled button in a view), secondary (outlined at 3:1),
// quiet (text, for a press that changes the view or opens a field), destructive (outlined in --danger, or filled when
// it's the confirming choice), icon (an icon alone with no outline: ×, ⋯, the arrows, zoom) and link (an underlined
// action inside a sentence). An icon alone that adds or changes something, such as a flow's Add or a Stepper's plus,
// is a secondary button given an icon, a label and no words: square, and it keeps the outline. 44px tall, or 36px
// compact on desktop, and always 44px in a bar that holds a primary. It renders the btn classes the stylesheets already
// know, and keeps a plain <button>'s behaviour: no type unless given, so one in a form still submits it.
//
// Disabled and busy are aria-disabled, never the disabled attribute, so the button stays in the Tab order and says why
// it can't be pressed; a press then does nothing. Busy keeps the label and the look and adds a spinner and aria-busy;
// the change is said by the caller through a polite status, never by changing the label.

import { useEffect, useState } from 'react';
import type { ComponentPropsWithRef, MouseEvent, ReactNode } from 'react';
import { Icon } from './Icon';
import type { IconName } from './Icon';

const VARIANT = {
  primary: 'btn pri',
  secondary: 'btn',
  quiet: 'btn plain',
  destructive: 'btn danger',
  icon: 'btn btn-icon bare',
  link: 'link',
} as const;

/** A key that presses a button, drawn as a keycap at the end of it: Return as its icon, esc as text. */
export type Key = 'return' | 'esc';
const KEY_NAME: Record<Key, string> = { return: 'Enter', esc: 'Escape' };
/** How long a save takes before its button shows it's busy. */
const SLOW_MS = 200;
/** The last button pressed, which is the one a save in hand belongs to. */
let lastPressed: object | null = null;

type Props = ComponentPropsWithRef<'button'> & {
  variant?: keyof typeof VARIANT;
  /** Filled: the confirming choice of a destructive pair. */
  filled?: boolean;
  /** Compact is desktop only; on phone every button is 44pt. */
  size?: 'default' | 'compact';
  icon?: IconName;
  iconEnd?: IconName;
  /** The name read out, in full. Required when the button is only an icon, whose tooltip it also is. */
  label?: string;
  /** Quiet, holding tag pills, as the tag filter's is when on: outlined, to show they're chosen. The look only. */
  pills?: boolean;
  /** Working: a spinner beside the label, aria-busy, and a second press ignored. */
  busy?: boolean;
  /**
   * The change it belongs to is being saved, by it or by another button beside it: presses are ignored, and once the save
   * has taken a moment the one that was pressed shows it's busy and the rest that they're off, so a quick one never flickers.
   */
  pending?: boolean;
  /** The key that presses it, drawn inside its end in its own ink (pc-20 A1) and named by aria-keyshortcuts. */
  keys?: Key;
};

export function Button(props: Props) {
  const { variant = 'secondary', filled, size = 'default', icon, iconEnd, label, pills, busy: working, pending, keys, disabled, onClick, className, children, ...rest } = props;
  const base = filled ? VARIANT[variant].replace('btn', 'btn pri') : VARIANT[variant];
  const only = variant === 'icon' || (!!icon && children == null);
  const cls = `${base}${only && variant !== 'icon' ? ' btn-icon' : ''}${size === 'compact' && variant !== 'link' ? ' sm' : ''}${pills ? ' pills' : ''}${className ? ` ${className}` : ''}`;
  const [late, setLate] = useState<'pressed' | 'beside' | null>(null);
  const [me] = useState(() => ({}));
  useEffect(() => {
    if (!pending) return setLate(null);
    const timer = setTimeout(() => setLate(lastPressed === me ? 'pressed' : 'beside'), SLOW_MS);
    return () => clearTimeout(timer);
  }, [pending, me]);
  const busy = !!working || (!!pending && late === 'pressed');
  // Off from the first moment of a save, to a screen reader too, but drawn so only once it's slow, so a quick one never
  // flickers.
  const off = !!disabled || busy || !!pending;
  const press = (event: MouseEvent<HTMLButtonElement>) => {
    // Stopped here rather than by the disabled attribute, so it stays focusable; preventDefault also stops a submit.
    if (off) return event.preventDefault();
    lastPressed = me;
    onClick?.(event);
  };
  return (
    <button
      aria-label={label}
      aria-keyshortcuts={keys ? KEY_NAME[keys] : undefined}
      data-tip={only ? label : undefined}
      {...rest}
      className={cls}
      // A caller's own aria-disabled stands, for a control that says why when pressed at a limit.
      aria-disabled={off ? true : rest['aria-disabled']}
      aria-busy={busy || undefined}
      data-saving={(pending && !late && !disabled) || undefined}
      onClick={press}
    >
      {busy && <Spinner />}
      {icon && <Icon name={icon} size={only ? 20 : 'text'} />}
      {children}
      {iconEnd && <Icon name={iconEnd} size="text" />}
      {keys && <Keycap k={keys} />}
    </button>
  );
}

/**
 * Work under way: a ring turning in the colour of the text around it, so inside a button its arc is the button's own
 * ink over a faint track of the same. Hidden from screen readers; the caller says what's happening in words.
 */
export function Spinner() {
  return <span className="spinner" aria-hidden="true" />;
}

/** The Return key, as key lists name it; keyFace draws it as its icon. */
export const RETURN = '↩';

/** A key's face on a keycap: a trailing Return as its icon after any modifiers, the rest as text. */
export function keyFace(k: string): ReactNode {
  if (!k.endsWith(RETURN)) return k;
  return (
    <>
      {k.slice(0, -RETURN.length)}
      <Icon name="return" size="text" />
    </>
  );
}

/** A key, as a keycap: Return drawn as its icon, esc as text. Hidden from screen readers, which hear aria-keyshortcuts. */
export function Keycap(props: { k: Key }) {
  return (
    <kbd className="keycap" aria-hidden="true">
      {props.k === 'return' ? <Icon name="return" size="text" /> : 'esc'}
    </kbd>
  );
}

const KEY_WORDS: Record<string, string> = { '⌃': 'Control', '⌥': 'Option', '⇧': 'Shift', '⌘': 'Command', [RETURN]: 'Return', ',': 'Comma', esc: 'Escape', '←': 'Left arrow', '→': 'Right arrow', '↑': 'Up arrow', '↓': 'Down arrow' };

/** Keys in words, as a screen reader should say them: 'Shift Command Space' for ⇧⌘Space. */
export function keysSaid(keys: string): string {
  return (keys.match(/[⌃⌥⇧⌘↩←→↑↓]|[^⌃⌥⇧⌘↩←→↑↓+]+/g) ?? []).map((k) => KEY_WORDS[k.trim()] ?? k.trim()).filter(Boolean).join(' ');
}

/** Keys that are what the line is about, not a mark on a button: shown as their glyphs, and read out in words. */
export function Keys(props: { keys: string; cap?: boolean }) {
  const shown = keysSaid(props.keys) === props.keys ? props.keys : (
    <>
      <span aria-hidden="true">{keyFace(props.keys)}</span>
      <span className="sr">{keysSaid(props.keys)}</span>
    </>
  );
  return props.cap ? <kbd className="keycap">{shown}</kbd> : <span className="strong">{shown}</span>;
}
