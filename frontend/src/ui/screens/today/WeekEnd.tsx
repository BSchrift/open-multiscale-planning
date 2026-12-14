// Today's week-end line, on Sunday and Monday once the week it's about is planned (weekEndWeek): how many tasks need a
// new time, and the missed blocks to check in on first, since their answers decide what needs a new time. Check in
// opens the check-in; Pick tasks opens that week's planning on Pick tasks, where the work waits under Needs a new time.
// Nothing moves without a tap. × puts it away until the next day, on this device. Desktop draws it in the planning
// row's place. Phone pins it under the strip's day row, where it shows without moving the day, and the day's list sticks
// under it (--week-end); at the accessibility text sizes, where the day is a list, it heads the day instead.

import { useEffect, useId, useLayoutEffect, useRef } from 'react';
import { needNewTime, needWords, weekEndWeek } from '../../../core/planning';
import type { LocalDate } from '../../../core/types';
import { plural } from '../../../core/words';
import { useNav } from '../../app/nav';
import { useApp, useStickyState } from '../../app/store';
import { Button } from '../../components/ds/Button';
import { Icon } from '../../components/ds/Icon';
import type { TodayData } from './data';

/**
 * The week the line is about and how many tasks need a new time for it, unless × put it away today on this device.
 * lineDay: whether today has the line at all, put away or not.
 */
export function useWeekEnd(data: TodayData) {
  const { clock } = useApp();
  const [shut, setShut] = useStickyState<string | null>('today.weekEndDismissed', null);
  const about = weekEndWeek(data.planning, data.away, clock);
  const week = shut === data.date ? null : about;
  return { lineDay: !!about, week, need: week ? needNewTime(week, data.queue, data.picks) : 0, dismiss: () => setShut(data.date) };
}

export function WeekEndLine(props: {
  week: LocalDate;
  need: number;
  checkIn: { count: number; review(): void } | null;
  big?: boolean;
  /** Told what came after the line once × took it away, so focus can move there. */
  onDismiss(after: Element | null): void;
}) {
  const { need, checkIn, big } = props;
  const { layout } = useApp();
  const nav = useNav();
  const titleId = useId();
  const ref = useRef<HTMLElement>(null);
  const pick = useRef<HTMLButtonElement>(null);
  const phone = layout === 'phone';
  const pinned = phone && !big;
  const missed = checkIn?.count ?? 0;
  const blocks = plural(missed, 'missed block');
  const title = need ? needWords(need) : blocks;

  // Once the last missed block is answered, Check in goes, and with it where the check-in would give focus back.
  const hadMissed = useRef(missed > 0);
  useEffect(() => {
    if (hadMissed.current && !missed && (!document.activeElement || document.activeElement === document.body)) pick.current?.focus();
    hadMissed.current = missed > 0;
  }, [missed]);

  // Pinned, what sticks under it and where Today lands the day stop clear of it.
  useLayoutEffect(() => {
    const el = ref.current;
    const pane = el?.closest<HTMLElement>('.pane');
    if (!pinned || !el || !pane) return;
    const measure = () => pane.style.setProperty('--week-end', `${el.offsetHeight}px`);
    measure();
    const sizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    sizes?.observe(el);
    return () => {
      sizes?.disconnect();
      pane.style.removeProperty('--week-end');
    };
  }, [pinned]);

  const size = phone ? 'default' : 'compact';
  const dismiss = () => props.onDismiss(ref.current?.nextElementSibling ?? null);
  const body = (
    <>
      <div className="between">
        <div>
          <div className="strong" id={titleId}>
            {title}
          </div>
          {need > 0 && missed > 0 && !big && <div className="small quiet">{blocks} to check in on</div>}
        </div>
        {phone ? (
          <Button variant="icon" icon="close" label={`Dismiss: ${title}`} type="button" onClick={dismiss} />
        ) : (
          // Bare, as the planning row's bin is.
          <button className="icbtn" type="button" aria-label={`Dismiss: ${title}`} onClick={dismiss}>
            <Icon name="close" />
          </button>
        )}
      </div>
      <div className="wkbtns">
        {checkIn && (
          <Button variant="primary" size={size} type="button" aria-label={`Check in on ${blocks}`} onClick={checkIn.review}>
            Check in
          </Button>
        )}
        <Button
          ref={pick}
          variant={checkIn ? 'secondary' : 'primary'}
          size={size}
          type="button"
          onClick={() => nav.openFlow('planning', { week: props.week, step: 'pick' })}
        >
          Pick tasks
        </Button>
      </div>
    </>
  );
  return phone ? (
    <section ref={ref} className={`wkend${pinned ? ' pinned' : ''}`} aria-labelledby={titleId}>
      <div className="card stack8">{body}</div>
    </section>
  ) : (
    <section ref={ref} className="card stack8 planrow wkend" aria-labelledby={titleId}>
      {body}
    </section>
  );
}
