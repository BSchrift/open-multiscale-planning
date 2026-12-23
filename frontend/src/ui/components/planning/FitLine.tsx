// Does it fit, as both planning flows pin it (PF3): the fit ring, then one line that answers first, 'Fits · 9h 50m
// planned of 98h', with the kinds' bar after it as the breakdown, which waits in the sheet at the accessibility text
// sizes. It's a button, named by its words in full, that opens the whole fit in a sheet. A change shows beside it for a
// moment ('+1h'), which screen readers skip: the step that made the change says it.

import { useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { FitLineWords } from '../../../core/weekNumbers';
import { useLargeText } from '../../app/largeText';
import { Sheet } from '../Sheet';
import { Icon } from '../ds/Icon';
import { FitRing } from '../week/FitRing';

export function FitLine(props: {
  words: FitLineWords;
  /** How full it is, for the ring; none without a pace to fill. `extra` is a change shown before it's made. */
  share?: number | null;
  extra?: number;
  /** The bar beside the line, hidden from screen readers. */
  bar?: ReactNode;
  /** Beside the line for a moment, hidden from screen readers. */
  note?: string | null;
  /** The whole fit, in the sheet. */
  children: ReactNode;
}) {
  const { words } = props;
  const big = useLargeText();
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const close = () => {
    setOpen(false);
    opener.current?.focus();
  };
  return (
    <>
      <button ref={opener} className={`fitline ${words.state}`} type="button" aria-haspopup="dialog" aria-label={`${words.said}. Does it fit?`} onClick={() => setOpen(true)}>
        {props.share != null && <FitRing share={props.share} state={words.state} extra={props.extra} />}
        <span className="fittext">
          {words.state === 'over' && <Icon name="warning" size={16} className="fwarn" />}
          <span className="fitlead">{words.lead}</span> · {words.line}
        </span>
        {!big && props.bar}
        {props.note && (
          <span key={props.note} className="fdelta" aria-hidden="true">
            {props.note}
          </span>
        )}
      </button>
      {open && (
        <Sheet label="Does it fit?" title="Does it fit?" onClose={close}>
          <div className="fitwhole stack8">{props.children}</div>
        </Sheet>
      )}
    </>
  );
}
