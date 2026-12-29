// The sections every popup is made of, in one order: its state under the name, Dropped with its day or Paused; what
// waits for a time, or its block, with what can be done; then When, Where, Tags, Description and Attachments. Each of
// those is a row that says what it holds, whole and wrapping, and opens in place under itself, so the popup fits in view
// and any part is one press away. Description and Attachments start open when they hold something to read.

import { useEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Icon } from '../../components/ds/Icon';

/** Which sections are open, by label. */
export function useSections(first: readonly string[] = []) {
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set(first));
  const set = (label: string, on: boolean) =>
    setOpen((was) => {
      const next = new Set(was);
      if (on) next.add(label);
      else next.delete(label);
      return next;
    });
  return { of: (label: string) => ({ label, open: open.has(label), onToggle: () => set(label, !open.has(label)) }), set };
}

export function PopupSection(props: {
  label: string;
  open: boolean;
  onToggle(): void;
  /** What it holds, as the row shows it. */
  value: ReactNode;
  /** The value in words, when what's shown isn't text. */
  said?: string;
  /** Nothing yet, so the value is muted. */
  empty?: boolean;
  children: ReactNode;
}) {
  const { label, open, value } = props;
  const id = useId();
  const section = useRef<HTMLDivElement>(null);
  // Opened by a press, what it holds comes into view: its row at the top where it's taller than the room.
  const was = useRef(open);
  useEffect(() => {
    const el = section.current;
    // What scrolls: the body, or at the accessibility sizes the whole popup. By hand, as scrollIntoView would move the
    // sheet under its clipped edge too.
    const room = el?.closest<HTMLElement>(el.closest('.big') ? '.taskpopform' : '.taskpopbody');
    if (open && !was.current && el && room) {
      const [part, view] = [el.getBoundingClientRect(), room.getBoundingClientRect()];
      if (part.height > view.height || part.top < view.top) room.scrollTop += part.top - view.top;
      else if (part.bottom > view.bottom) room.scrollTop += part.bottom - view.bottom;
    }
    was.current = open;
  }, [open]);
  return (
    <div ref={section} className="popsec" data-section={label}>
      <button
        type="button"
        className={`popsecrow${props.empty ? ' empty' : ''}`}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-label={`${label}, ${props.said ?? (typeof value === 'string' ? value : '')}`}
        onClick={props.onToggle}
      >
        {/* The space keeps the two words apart in what's read as shown (WCAG 2.5.3 Label in Name). */}
        <span className="popseclabel">{label}</span>{' '}
        {/* Open, its fields say it. */}
        <span className="popsecvalue">{!open && value}</span>
        <Icon name={open ? 'chevron-up' : 'chevron-down'} size={16} />
      </button>
      {open && (
        <div id={id} className="popsecbody">
          {props.children}
        </div>
      )}
    </div>
  );
}
