// Does it fit, as both planning flows pin it (wp-12): one line that leads with how it stands, 'Fits · 9h 50m planned ·
// 88h 10m free', with a bar beside it for the eye. It's a button named by its words in full that opens the whole fit in
// a sheet, which holds the Meter and the figures it's worked out from. A change shows beside it for a moment ('+1h'),
// which screen readers skip: the step that made the change says it.

import { useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Sheet } from '../Sheet';
import { Icon } from '../ds/Icon';
import { Meter } from '../ds/Meter';
import { SheetHead } from '../ds/SheetHead';

export function FitLine(props: {
  text: string;
  said: string;
  over?: boolean;
  /** The meter's fill and whole: planned against what's open, or against your pace; with no whole, no meter. */
  now: number;
  max: number;
  /** The meter's line in full words, in the sheet. */
  meterSaid: string;
  /** Beside the line for a moment, hidden from screen readers. */
  note?: string | null;
  /** The figures under the meter, in the sheet. */
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const close = () => {
    setOpen(false);
    opener.current?.focus();
  };
  return (
    <>
      <button ref={opener} className={`fitline${props.over ? ' isover' : ''}`} type="button" aria-haspopup="dialog" aria-label={props.said} onClick={() => setOpen(true)}>
        {props.over && <Icon name="warning" size={16} className="fwarn" />}
        <span className="fittext">{props.text}</span>
        {props.max > 0 && <span className="fitmeter" aria-hidden="true"><Meter label="Planned" value={props.over ? props.now : Math.min(props.now, props.max)} max={props.over ? props.now : props.max} valueText={props.meterSaid} kind="accent" /></span>}
        {props.note && (
          <span key={props.note} className="fdelta" aria-hidden="true">
            {props.note}
          </span>
        )}
      </button>
      {open && (
        <Sheet label="Does it fit?" onClose={close}>
          <SheetHead title="Does it fit?" onClose={close} />
          {props.max > 0 ? (
            <Meter label="Planned" value={props.now} max={props.over ? props.now : props.max} valueText={props.meterSaid} kind="accent" line={props.text} />
          ) : (
            <p>{props.text}</p>
          )}
          {props.children}
        </Sheet>
      )}
    </>
  );
}
