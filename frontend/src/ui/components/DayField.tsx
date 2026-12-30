// A day chosen from the platform's own calendar and shown in words, such as Tomorrow or Wed Dec 2, as Capture's days are.
// On desktop it's a button that opens the calendar, so a day can't be typed. On phone the date input itself lies over the
// words, so a tap opens the system's picker, and VoiceOver reads the input, day and all.

import { useEffect, useId, useRef } from 'react';
import type { ReactNode, Ref } from 'react';
import { isDay } from '../../core/dates';
import type { LocalDate } from '../../core/types';
import { useApp } from '../app/store';
import { dayWord } from './blocks/describe';
import { Icon } from './ds/Icon';
import './pickfield.css';

export function DayField(props: {
  label: string;
  /** As an <input type="date"> value: '' while none is chosen. */
  value: string;
  today: LocalDate;
  /** As the phone's picker turns, or once the calendar gives a day. */
  onChange(value: string): void;
  /** Once it's settled: a day picked in desktop's calendar, or the phone's as its picker is left. */
  onSettle?: ((value: string) => void) | undefined;
  /** On desktop, once a day is picked, with it in words, "Day, Tomorrow", for focus to go on from the button, which Enter
   *  would open again. */
  onPick?: ((said: string) => void) | undefined;
  min?: LocalDate | undefined;
  /** What takes focus: the button, or on phone the input. */
  fieldRef?: Ref<HTMLElement> | undefined;
  describedBy?: string | undefined;
  invalid?: boolean | undefined;
  /** Its Clear button, at the end of its line. */
  children?: ReactNode;
}) {
  const { label, value, onSettle } = props;
  const phone = useApp().layout === 'phone';
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const words = isDay(value) ? dayWord(value, props.today) : 'Choose a day';
  const said = { 'aria-describedby': props.describedBy || undefined, 'aria-invalid': props.invalid || undefined };
  const inside = (
    <>
      <span className={isDay(value) ? 'pickvalue' : 'pickvalue none'}>{words}</span>
      <Icon name="calendar" size={16} />
    </>
  );
  // The calendar's day follows its arrows, each an input event, and the browser's own change says when one is picked. React's
  // onChange tells of the first alone, and goes first: it listens at the app's root, and this at the document.
  const picked = useRef<(value: string) => void>(undefined);
  picked.current = (value) => {
    if (phone) return;
    onSettle?.(value);
    if (isDay(value)) props.onPick?.(`${label}, ${dayWord(value, props.today)}`);
  };
  useEffect(() => {
    const onPicked = (event: Event) => event.target === input.current && picked.current?.(input.current!.value);
    document.addEventListener('change', onPicked);
    return () => document.removeEventListener('change', onPicked);
  }, []);
  const open = () => {
    try {
      input.current!.showPicker();
    } catch {
      // From before showPicker, a press opens it.
      input.current!.click();
    }
  };
  return (
    <div className="stack8 whenfield">
      {phone ? (
        <label className="small quiet" htmlFor={id}>
          {label}
        </label>
      ) : (
        <span className="small quiet">{label}</span>
      )}
      <div className={props.children ? 'whenline' : undefined}>
        <div className="daybox">
          {phone ? (
            <span className="field pickfield" aria-hidden="true">
              {inside}
            </span>
          ) : (
            <button ref={props.fieldRef as Ref<HTMLButtonElement>} type="button" className="field pickfield" aria-label={`${label}, ${words}`} {...said} onClick={open}>
              {inside}
            </button>
          )}
          <input
            ref={(el) => {
              input.current = el;
              const field = props.fieldRef;
              if (!phone || !field) return;
              if (typeof field === 'function') field(el);
              else field.current = el;
            }}
            type="date"
            min={props.min}
            value={value}
            onChange={(e) => props.onChange(e.target.value)}
            {...(phone ? { id, ...said, onBlur: (e) => onSettle?.(e.target.value) } : { tabIndex: -1, 'aria-hidden': true, 'aria-label': label })}
          />
        </div>
        {props.children}
      </div>
    </div>
  );
}
