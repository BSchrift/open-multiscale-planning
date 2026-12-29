// The question every delete asks first: Delete {what}?, what goes with it, then Cancel, which has focus, so Enter
// cancels as Esc does, and Yes, delete. It takes the place of the buttons that asked, or is a sheet of its own for one
// asked from a menu or a row.

import { useEffect, useId, useRef } from 'react';
import type { ReactNode } from 'react';
import { Sheet } from '../Sheet';
import { Button } from './Button';

export function DeleteQuestion(props: {
  /** What it deletes: a name, or a count such as '3 items'. */
  what: string;
  /** What goes with it, such as its blocks. */
  children?: ReactNode;
  sheet?: boolean;
  /** While it saves, or what goes is still being read. */
  busy?: boolean | undefined;
  onYes(): void;
  onCancel(): void;
}) {
  const { what, onCancel } = props;
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const close = useRef(onCancel);
  close.current = onCancel;
  // All of it, not only Cancel, at the larger text sizes.
  useEffect(() => {
    cancel.current?.focus();
    root.current?.scrollIntoView?.({ block: 'nearest' });
  }, []);
  // Heard here before the dialog around it, whose own listener would close that too (useDialogFocus).
  useEffect(() => {
    const element = root.current;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      close.current();
    };
    element?.addEventListener('keydown', onKey);
    return () => element?.removeEventListener('keydown', onKey);
  }, []);
  const question = `Delete ${what}?`;
  const line = props.children ? `${id}line` : undefined;
  const asked = props.sheet ? {} : { role: 'alertdialog', 'aria-labelledby': id, 'aria-describedby': line };
  const body = (
    <div ref={root} className={props.sheet ? 'delq' : 'delq boxed'} {...asked}>
      {!props.sheet && <h2 id={id}>{question}</h2>}
      {line && <div id={line}>{props.children}</div>}
      <div className="delqacts">
        <Button ref={cancel} type="button" onClick={onCancel}>
          Cancel
        </Button>
        <Button variant="destructive" filled type="button" disabled={props.busy} onClick={props.onYes}>
          Yes, delete
        </Button>
      </div>
    </div>
  );
  return props.sheet ? (
    <Sheet label={question} className="delsheet" {...(line ? { describedBy: line } : {})} onClose={onCancel}>
      {body}
    </Sheet>
  ) : (
    body
  );
}
