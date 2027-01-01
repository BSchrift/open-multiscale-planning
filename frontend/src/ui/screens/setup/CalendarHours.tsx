// First run's second page: what's already spoken for in a week, so Does it fit? is right from the first task picked. Google
// Calendar, for somebody signed in, and Unavailable hours. Both stay in Settings.

import { useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { thisWeek } from '../../../core/dates';
import { CALENDAR_ID, getRecord } from '../../../core/records';
import { isSignedIn, syncStatus } from '../../../core/sync';
import type { Layout } from '../../app/registry';
import { useApp, useQuery, useStickyState } from '../../app/store';
import { Pill } from '../../components/Pill';
import { Button } from '../../components/ds/Button';
import { UnavailableList } from '../settings/Availability';
import { useCalendarCall } from '../settings/useCalendarCall';

export function CalendarHours(props: { layout: Layout; heading: RefObject<HTMLHeadingElement | null>; /** Not there where there's no page before it. */ onBack?: (() => void) | undefined; /** Before connecting, which in a browser leaves the app. */ onConnect?: (() => void) | undefined; onDone(): void }) {
  const { layout } = props;
  const phone = layout === 'phone';
  const { sync, clock } = useApp();
  // Asked here once, Today's own Connect card waits until next week, as its Skip for now does.
  const [, setSkippedCalendar] = useStickyState<string | null>('today.skippedCalendar', null);
  const { busy, call } = useCalendarCall();
  const [later, setLater] = useState(false);
  const hours = useRef<HTMLHeadingElement>(null);
  const data = useQuery(async (sql) => ({ status: await syncStatus(sql), calendar: await getRecord(sql, 'calendar', CALENDAR_ID) }), []).data;
  // Its heading takes focus as the page comes, as each of setup's does.
  const here = !!data;
  const { heading } = props;
  useEffect(() => {
    if (here) heading.current?.focus();
  }, [here, heading]);
  if (!data) return null;
  // Connect needs a sign-in; once connected, here or on another device, it says so.
  const ask = !!sync && isSignedIn(data.status) && !data.calendar?.connected && !later;
  return (
    <div className="stack calhours">
      <h1 ref={heading} tabIndex={-1}>
        Calendar and hours
      </h1>
      {!!sync && data.calendar?.connected && (
        <section className="stack8" data-tour="hours-calendar" data-tour-kind="connected" aria-labelledby="ch-cal">
          <h2 id="ch-cal">Google Calendar</h2>
          <div>
            <Pill tone="green">Connected</Pill>
          </div>
        </section>
      )}
      {ask && (
        <section className="stack8" data-tour="hours-calendar" aria-labelledby="ch-cal">
          <h2 id="ch-cal">Google Calendar</h2>
          <div className="card stack8">
            <p>Connect it to plan around your events and see your blocks in Google.</p>
            <div className="row">
              <Button
                type="button"
                disabled={busy}
                onClick={() => {
                  props.onConnect?.();
                  if (sync) void call(sync.connectCalendar);
                }}
              >
                Connect
              </Button>
              {/* "Skip for now", as Today's Connect card says it. Its section goes, so focus moves to the next one. */}
              <Button
                variant="quiet"
                type="button"
                onClick={() => {
                  setLater(true);
                  setSkippedCalendar(thisWeek(clock));
                  requestAnimationFrame(() => hours.current?.focus());
                }}
              >
                Skip for now
              </Button>
            </div>
          </div>
        </section>
      )}
      <section className="stack8" data-tour="hours-free" aria-labelledby="ch-hours">
        <h2 ref={hours} id="ch-hours" tabIndex={-1}>
          Unavailable hours
        </h2>
        <div className="card stack8">
          <UnavailableList />
        </div>
      </section>
      <div className="row">
        {props.onBack && (
          <Button className={phone ? 'grow' : undefined} type="button" onClick={props.onBack}>
            Back
          </Button>
        )}
        <Button className={phone ? 'grow' : undefined} variant="primary" type="button" data-tour-to="mind" onClick={props.onDone}>
          Continue
        </Button>
      </div>
    </div>
  );
}
