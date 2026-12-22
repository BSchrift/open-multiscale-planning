// The app's one button (docs/design.md): primary (the one filled button in a view), secondary (outlined at 3:1),
// quiet (a faint wash capsule), destructive (outlined, or filled when it's the confirming choice), icon-only (a tonal
// circle, or `outlined` where it adds or changes something) and link (an underlined action inside a line of text). 44px
// tall, or 36px compact on desktop. It renders the btn classes the stylesheets already know, and keeps a plain
// <button>'s behaviour: no type unless given, so one in a form still submits it.

import type { ComponentPropsWithRef, MouseEvent } from 'react';
import { Icon } from './Icon';
import type { IconName } from './Icon';
import { Keycap } from './Keycap';
import { useTooltip } from './Tooltip';

const VARIANT = { primary: 'btn pri', secondary: 'btn', quiet: 'btn plain', destructive: 'btn danger', icon: 'btn btn-icon', link: 'link' } as const;

type Props = ComponentPropsWithRef<'button'> & {
  variant?: keyof typeof VARIANT;
  /** Filled: the confirming choice of a destructive pair. */
  filled?: boolean;
  /** An icon button that adds or changes something keeps its 3:1 outline: a flow's Add, a stepper's minus and plus. */
  outlined?: boolean;
  /** Compact is desktop only; on phone every button is 44pt. */
  size?: 'default' | 'compact';
  icon?: IconName;
  iconEnd?: IconName;
  /** The name read out, in full. Required when the button is only an icon, whose tooltip shows it. */
  label?: string;
  /** The key that presses it, as aria-keyshortcuts names it: Enter, Escape. Its cap is drawn at the button's end. */
  keys?: string;
  /**
   * Working on what it was pressed for: it keeps its words, its look and focus, shows a spinner, and ignores presses.
   * Never disabled, which would drop focus to the page.
   */
  busy?: boolean;
  /** What it's doing, said once, politely, as it turns busy: "Signing in." */
  busySaid?: string;
  /** Quiet, holding tag pills, as the tag filter's is when on: outlined, to show they're chosen. The look only. */
  pills?: boolean;
};

export function Button(props: Props) {
  const { variant = 'secondary', filled, outlined, size = 'default', icon, iconEnd, label, keys, busy, busySaid, pills, className, children, ...rest } = props;
  const base = filled ? VARIANT[variant].replace('btn', 'btn pri') : VARIANT[variant];
  const cls = `${base}${outlined ? ' outlined' : ''}${size === 'compact' && variant !== 'link' ? ' sm' : ''}${pills ? ' pills' : ''}${className ? ` ${className}` : ''}`;
  // Only an icon: its name is nowhere on screen but here.
  const { on, tip } = useTooltip(variant === 'icon' ? (label ?? rest['aria-label']) : undefined);
  // The caller's own handlers run too, before the tooltip's.
  const handlers = Object.fromEntries(
    Object.entries(on as Record<string, (event: unknown) => void>).map(([name, run]) => {
      const own = rest[name as 'onFocus'] as ((event: unknown) => void) | undefined;
      return [name, own ? (event: unknown) => (own(event), run(event)) : run];
    }),
  );
  // A press while busy does nothing, and doesn't submit the form it's in.
  const held = busy ? { 'aria-busy': true, 'aria-disabled': true, onClick: (event: MouseEvent) => event.preventDefault() } : {};
  return (
    <>
      <button aria-label={label} aria-keyshortcuts={keys} {...rest} {...handlers} {...held} className={cls}>
        {busy ? <span className="spinner" aria-hidden="true" /> : icon && <Icon name={icon} />}
        {children}
        {iconEnd && <Icon name={iconEnd} size={16} />}
        {keys && <Keycap keys={keys} />}
      </button>
      {tip}
      {busySaid && (
        // On the page before it turns busy, empty, so the words put in it are said.
        <span className="sr" role="status">
          {busy ? busySaid : ''}
        </span>
      )}
    </>
  );
}
