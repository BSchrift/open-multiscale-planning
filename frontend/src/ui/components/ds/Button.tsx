// The app's one button (docs/design.md): primary (the one filled button in a view), secondary (outlined at 3:1),
// quiet (text, for a press that changes the view or opens a field), destructive (outlined in --danger, or filled when
// it's the confirming choice), icon (an outlined icon-only action, such as one that adds), chrome (page chrome: the
// menu, arrows, zoom, More, a sheet's close; no outline) and link (an underlined action inside a sentence). 44px tall,
// or 36px compact on desktop. It renders the btn classes the stylesheets already know, and keeps a plain <button>'s
// behaviour: no type unless given, so one in a form still submits it.
//
// Disabled and busy are aria-disabled, never the disabled attribute, so the button stays in the Tab order and says why
// it can't be pressed; a press then does nothing. Busy keeps the label and the look and adds a spinner and aria-busy;
// the change is said by the caller through a polite status, never by changing the label.

import type { ComponentPropsWithRef, MouseEvent, ReactNode } from 'react';
import { Icon } from './Icon';
import type { IconName } from './Icon';

const VARIANT = {
  primary: 'btn pri',
  secondary: 'btn',
  quiet: 'btn plain',
  destructive: 'btn danger',
  icon: 'btn btn-icon',
  chrome: 'btn btn-icon chrome',
  link: 'link',
} as const;

/** A key that presses a button, drawn as a keycap at the end of it: Return as its icon, esc as text. */
export type Key = 'return' | 'esc';
const KEY_NAME: Record<Key, string> = { return: 'Enter', esc: 'Escape' };

type Props = ComponentPropsWithRef<'button'> & {
  variant?: keyof typeof VARIANT;
  /** Filled: the confirming choice of a destructive pair. */
  filled?: boolean;
  /** Compact is desktop only; on phone every button is 44pt. */
  size?: 'default' | 'compact';
  icon?: IconName;
  iconEnd?: IconName;
  /** The name read out, in full. Required when the button is only an icon. */
  label?: string;
  /** Quiet, holding tag pills, as the tag filter's is when on: outlined, to show they're chosen. The look only. */
  pills?: boolean;
  /** Working: a spinner beside the label, aria-busy, and a second press ignored. */
  busy?: boolean;
  /** The key that presses it, drawn inside its end in its own ink (pc-20 A1) and named by aria-keyshortcuts. */
  keys?: Key;
};

export function Button(props: Props) {
  const { variant = 'secondary', filled, size = 'default', icon, iconEnd, label, pills, busy, keys, disabled, onClick, className, children, ...rest } = props;
  const base = filled ? VARIANT[variant].replace('btn', 'btn pri') : VARIANT[variant];
  const cls = `${base}${size === 'compact' && variant !== 'link' ? ' sm' : ''}${pills ? ' pills' : ''}${className ? ` ${className}` : ''}`;
  const off = !!disabled || !!busy;
  const press = (event: MouseEvent<HTMLButtonElement>) => {
    // Stopped here rather than by the disabled attribute, so it stays focusable; preventDefault also stops a submit.
    if (off) return event.preventDefault();
    onClick?.(event);
  };
  const only = variant === 'icon' || variant === 'chrome';
  return (
    <button
      aria-label={label}
      aria-keyshortcuts={keys ? KEY_NAME[keys] : undefined}
      {...rest}
      className={cls}
      // A caller's own aria-disabled stands, for a control that says why when pressed at a limit.
      aria-disabled={off ? true : rest['aria-disabled']}
      aria-busy={busy || undefined}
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
