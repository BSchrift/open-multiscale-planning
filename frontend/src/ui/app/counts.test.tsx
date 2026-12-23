// A count beside a way into a list says what the list it opens holds. Each way in is pressed here, on a day where the two
// could differ: blocks answered Done that finish nothing, a milestone reached, a one off ticked with no block, one finished
// and deleted since, and an Inbox item filed away. A new count gets a row in WAYS_IN; its number comes from core/counts.ts.

import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { instantAt } from '../../core/time-testing';
import { outcomeId, weekPlanId } from '../../core/records';
import type { Writer } from '../../core/records';
import { loadWidgetData } from '../../core/widgetSnapshot';
import { renderApp } from './testing';

afterEach(cleanup);

const ZONE = 'America/Chicago';
// Wednesday Nov 4, 9pm: nothing left on the day, so Today's Done line leads on both layouts.
const [TUE, WED] = ['2026-11-03', '2026-11-04'];
const at = (time: string, date = WED) => instantAt(date, time, ZONE);

async function days(w: Writer) {
  await w.create('week_plan', { week_start: '2026-11-02', finished_at: at('08:00', '2026-11-02') }, weekPlanId('2026-11-02'));
  await w.create('project', { title: 'Write the report', state: 'active', start: '2026-10-01', end: '2026-12-31' }, 'p');
  await w.create('practice', { title: 'Piano practice', target_min: 30, per: 'day', state: 'active' }, 'pr');
  // Tuesday has more than Wednesday, so a count read for the wrong day shows.
  for (const [date, ticked] of [[TUE, 3], [WED, 1]] as const) {
    const id = (name: string) => `${name}-${date}`;
    const block = async (name: string, owner: Record<string, string>, from: string, to: string, result: 'done' | 'partly') => {
      await w.create('time_block', { ...owner, start: at(from, date), end: at(to, date), tz: ZONE }, id(name));
      await w.create('block_outcome', { result, answered_at: at(to, date), ...(result === 'partly' ? { remaining_min: 30 } : {}) }, outcomeId(id(name)));
    };
    await block('piano', { practice_id: 'pr' }, '08:30', '09:00', 'done');
    await w.create('task', { kind: 'project', project_id: 'p', title: 'Outline chapter 3', estimate_min: 240 }, id('outline'));
    await block('b-outline', { task_id: id('outline') }, '11:00', '12:00', 'partly');
    await w.create('milestone', { project_id: 'p', title: 'Draft chapters', met_at: at('10:30', date) }, id('m'));
    for (let i = 0; i < ticked; i++) await w.create('task', { kind: 'one_off', title: `Chore ${i}`, done_at: at(`1${i}:10`, date) }, id(`chore${i}`));
    await w.create('task', { kind: 'one_off', title: 'Email the landlord', done_at: at('14:00', date), deleted_at: at('20:00') }, id('landlord'));
    await w.create('task', { kind: 'inbox', title: 'Learn the guitar', done_at: at('15:00', date), became: { type: 'practice', id: 'pr' } }, id('filed'));
  }
}

const open = (layout: 'desktop' | 'phone') => renderApp({ layout, seed: days, zone: ZONE, now: at('21:00') });
const numberIn = (words: string) => Number(/(\d+) done/.exec(words)?.[1]);
const press = async (name: RegExp | string) => {
  const way = await screen.findByRole('button', { name });
  const said = numberIn(way.textContent ?? '');
  await userEvent.click(way);
  return said;
};
const tab = async (name: string) => within(await screen.findByRole('navigation', { name: 'Main' })).getByRole('button', { name });

/** Each way into Done that says a count, and how many the day it opens has. */
const WAYS_IN: { from: string; layout: 'desktop' | 'phone'; rows: number; go(): Promise<number> }[] = [
  { from: "Today's Done line", layout: 'desktop', rows: 3, go: () => press(/ done, .* today$/) },
  { from: "Today's Done line", layout: 'phone', rows: 3, go: () => press(/ done, .* today$/) },
  {
    from: "More's row",
    layout: 'phone',
    rows: 3,
    go: async () => {
      await userEvent.click(await tab('More'));
      await screen.findByText(/ done · /, { selector: '.morerow .small' });
      return press(/^Done/);
    },
  },
  {
    from: "a day's heading in Week",
    layout: 'desktop',
    rows: 5,
    go: async () => {
      await userEvent.click(await tab('Week'));
      return press(/^Tue Nov 3: /);
    },
  },
  {
    from: "a day gone by on the phone's Today",
    layout: 'phone',
    rows: 5,
    go: async () => {
      await userEvent.click(within(await screen.findByRole('group', { name: 'Choose a day' })).getByRole('button', { name: /^Tue,? Nov 3/ }));
      return press(/ done, .* on Tue/);
    },
  },
];

describe('a count says what the list it opens holds', () => {
  it.each(WAYS_IN)('$from, on $layout', async ({ layout, rows, go }) => {
    await open(layout);
    const said = await go();
    const page = await waitFor(() => {
      const el = document.querySelector<HTMLElement>('.pane[aria-hidden="false"] .donepage');
      if (!el?.querySelector('.donelist')) throw new Error('Done has not drawn');
      return within(el);
    });
    expect(within(page.getByRole('region', { name: 'Done' })).getAllByRole('listitem')).toHaveLength(rows);
    expect(said).toBe(rows);
    // Done's own line too.
    expect(numberIn(page.getByRole('region', { name: 'Totals' }).textContent!)).toBe(rows);
  });

  it("the iPhone widgets' line", async () => {
    const t = await open('phone');
    expect((await loadWidgetData(t.db, t.clock)).done).toEqual({ finished: 3, workedMinutes: 90 });
  });
});
