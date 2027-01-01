import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { perf } from '../../core/perf';
import { weekPlanId } from '../../core/records';
import type { Writer } from '../../core/records';
import { useDrawn } from './drawn';
import type { Layout } from './registry';
import { PaneShown } from './store';
import { renderApp } from './testing';

// The mark each tab makes once it has drawn with its data, each time it shows: the iPhone's UI tests wait for it before
// they read the tab (MultiscaleUITests.swift onTab), as iOS 26's tree can keep a page it read before it drew.

afterEach(cleanup);

const tab = async (name: string | RegExp) => within(await screen.findByRole('navigation', { name: 'Main' })).findByRole('button', { name });
const pane = (label: string) => document.querySelector<HTMLElement>(`.pane[aria-label='${label}']`);
const holds = (label: string, text: RegExp) => !!pane(label) && within(pane(label)!).queryAllByText(text).length > 0;

const planned = (w: Writer) => w.create('week_plan', { week_start: '2026-11-02', finished_at: '2026-11-02T14:00:00Z' }, weekPlanId('2026-11-02'));
const block = (id: string, title: string, start: string, end: string) => async (w: Writer) => {
  await w.create('task', { kind: 'one_off', title }, `t-${id}`);
  await w.create('time_block', { task_id: `t-${id}`, start, end, tz: 'America/Chicago' }, id);
};
const withBlock = async (w: Writer) => {
  await planned(w);
  await block('b1', 'Write the report', '2026-11-02T21:00:00Z', '2026-11-02T22:00:00Z')(w);
};

/** Each mark of `name`, as whether the screen had drawn at the time. */
function marks(name: string, drawn: () => boolean) {
  const seen: boolean[] = [];
  const mark = performance.mark.bind(performance);
  const spy = vi.spyOn(performance, 'mark').mockImplementation((markName, options) => {
    if (markName === name) seen.push(drawn());
    return mark(markName, options);
  });
  return {
    seen,
    restore() {
      spy.mockRestore();
      performance.clearMarks(name);
    },
  };
}

interface Case {
  mark: string;
  layout: Layout;
  /** The tab's button, and its pane's name. */
  tab: string | RegExp;
  pane: string;
  seed?(w: Writer): Promise<unknown>;
  /** Something only the tab's data draws. */
  drawn(): boolean;
}

const cases: Case[] = [
  // On phone the strip and the day wait for the week's read, after Today's own data.
  { mark: 'today:drawn', layout: 'phone', tab: 'Today', pane: 'Today', seed: withBlock, drawn: () => holds('Today', /Write the report/) },
  { mark: 'today:drawn', layout: 'desktop', tab: 'Today', pane: 'Today', seed: withBlock, drawn: () => holds('Today', /Write the report/) },
  { mark: 'week:drawn', layout: 'desktop', tab: 'Week', pane: 'Week', seed: withBlock, drawn: () => holds('Week', /Write the report/) },
  { mark: 'done:drawn', layout: 'desktop', tab: 'Done', pane: 'Done', drawn: () => !!pane('Done') && !!within(pane('Done')!).queryByRole('heading', { name: 'Monday, Nov 2', level: 1 }) },
  { mark: 'analytics:drawn', layout: 'desktop', tab: 'Analytics', pane: 'Analytics', drawn: () => !!pane('Analytics') && !!within(pane('Analytics')!).queryByRole('heading', { name: 'Reliability' }) },
  {
    mark: 'plan:drawn',
    layout: 'phone',
    tab: 'Plan',
    pane: 'Plan',
    seed: (w) => w.create('objective', { title: 'Learn to bake bread', state: 'active' }, 'g1'),
    drawn: () => !!pane('Plan') && !!within(pane('Plan')!).queryByRole('button', { name: /^Learn to bake bread/ }),
  },
  {
    mark: 'oneoffs:drawn',
    layout: 'phone',
    tab: 'One offs',
    pane: 'One offs',
    seed: (w) => w.create('task', { kind: 'one_off', title: 'Fix the gate', schedule: { type: 'once' } }, 'o1'),
    drawn: () => !!pane('One offs') && !!within(pane('One offs')!).queryByRole('button', { name: 'Fix the gate' }),
  },
  {
    mark: 'inbox:drawn',
    layout: 'phone',
    tab: /^Inbox/,
    pane: 'Inbox',
    seed: (w) => w.create('task', { kind: 'inbox', title: 'Paint the fence' }),
    drawn: () => !!pane('Inbox') && !!within(pane('Inbox')!).queryByRole('button', { name: 'Process 1 item' }),
  },
  // Each row's line, which More reads for it.
  { mark: 'more:drawn', layout: 'phone', tab: 'More', pane: 'More', seed: (w) => w.create('task', { kind: 'one_off', title: 'Buy stamps', done_at: '2026-11-02T14:00:00Z' }), drawn: () => holds('More', /^1 done today$/) },
];

describe('drawn marks', () => {
  it.each(cases)('$layout marks $mark once the tab has drawn with its data, each time it shows', async (c) => {
    const drawn = marks(c.mark, c.drawn);
    try {
      await renderApp({ layout: c.layout, ...(c.seed ? { seed: c.seed } : {}) });
      // Today shows first.
      if (c.pane !== 'Today') await userEvent.click(await tab(c.tab));
      await waitFor(() => expect(drawn.seen.length).toBeGreaterThan(0));
      // Shown again, its pane is drawn afresh.
      await userEvent.click(await tab(c.pane === 'Today' ? 'Plan' : 'Today'));
      const away = drawn.seen.length;
      await userEvent.click(await tab(c.tab));
      await waitFor(() => expect(drawn.seen.length).toBeGreaterThan(away));
      expect(drawn.seen).not.toContain(false);
      // Cleared before each, so the page holds one.
      expect(performance.getEntriesByName(c.mark, 'mark')).toHaveLength(1);
    } finally {
      drawn.restore();
    }
  });

  it('phone marks today:drawn again once Today has drawn a change, as an answer to a notification makes', async () => {
    const drawn = marks('today:drawn', () => holds('Today', /Fold the laundry/));
    try {
      const t = await renderApp({ layout: 'phone', seed: withBlock });
      await waitFor(() => expect(drawn.seen.length).toBeGreaterThan(0));
      const before = drawn.seen.length;
      await act(() => t.write(block('b2', 'Fold the laundry', '2026-11-02T22:00:00Z', '2026-11-02T23:00:00Z')));
      await waitFor(() => expect(drawn.seen.length).toBeGreaterThan(before));
      expect(drawn.seen.slice(before)).not.toContain(false);
    } finally {
      drawn.restore();
    }
  });
});

/** How long each opening of a screen took, as nav KPIs, and nothing else measured. */
const openings = () => performance.getEntriesByType('measure').filter((m) => m.name.startsWith('nav.'));

describe('nav KPIs', () => {
  it.each([
    ...(['Today', 'Week', 'Plan', 'One offs', 'Notes', 'Analytics', 'Done', 'Settings'] as const).map((name) => ['desktop', name] as const),
    ['desktop', /^Inbox/] as const,
    ['phone', 'More'] as const,
  ])('%s measures %s once from its tab press to its content drawn', async (layout, name) => {
    await renderApp({ layout });
    await userEvent.click(await tab(name === 'Plan' ? 'Today' : 'Plan'));
    performance.clearMeasures();
    await userEvent.click(await tab(name));
    const area = name instanceof RegExp ? 'inbox' : name.replace(' ', '').toLowerCase();
    await waitFor(() => expect(openings().map((m) => m.name)).toContain(`nav.${area}`));
    expect(openings().filter((m) => m.name === `nav.${area}`)).toHaveLength(1);
  });

  it('leaves out a press on the tab already open, however long after the screen shows again', async () => {
    const Week = () => {
      useDrawn('nav.week', true);
      return null;
    };
    const page = (shown: boolean) => (
      <PaneShown.Provider value={shown}>
        <Week />
      </PaneShown.Provider>
    );
    const { rerender } = render(page(true));
    performance.clearMeasures();
    perf.start('nav.week');
    rerender(page(false));
    rerender(page(true));
    expect(perf.pending('nav.week')).toBeUndefined();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(openings()).toEqual([]);
  });
});
