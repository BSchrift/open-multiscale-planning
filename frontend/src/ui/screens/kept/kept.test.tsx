import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { addDays, localToInstant } from '../../../core/dates';
import { EVERY_DAY, LA, NOW, on, times, WEEKS } from '../../../test/kept-world';
import { getRecord, outcomeId, practiceSessionId } from '../../../core/records';
import type { Writer } from '../../../core/records';
import type { Fields, Practice } from '../../../core/types';
import { AREAS } from '../../app/registry';
import type { Layout } from '../../app/registry';
import { renderScreen } from '../../app/testing';
import { moreLine } from '../analytics/moreLine';

beforeAll(() => Promise.all((['analytics', 'plan', 'practice'] as const).map((area) => AREAS[area].Screen.preload?.())));
afterEach(() => {
  cleanup();
  localStorage.clear();
});

const LOGGED = { D: 45, S: 20, K: 0 } as const;

/**
 * A practice there for a long time, and its sessions in the weeks to Nov 9, as test/kept-world writes them: D did it, S
 * some, K skipped, ? no answer. The lowest clock stands for long ago.
 */
async function practice(w: Writer, id: string, fields: Partial<Practice>, weeks: readonly string[]) {
  await w.automatic.create('practice', { title: id, state: 'active', ...fields } as Fields<'practice'>, id);
  for (const [i, days] of weeks.entries()) {
    for (const [d, mark] of [...days].entries()) {
      if (mark === '.') continue;
      const date = addDays(WEEKS.at(-1)!, 7 * (i - weeks.length + 1) + d);
      const block = practiceSessionId(id, date);
      await w.create('time_block', { practice_id: id, start: localToInstant(date, 540, LA), end: localToInstant(date, 585, LA), tz: LA }, block);
      if (mark !== '?') await w.create('block_outcome', { result: mark === 'K' ? 'not' : 'done', logged_min: LOGGED[mark as keyof typeof LOGGED], answered_at: localToInstant(date, 585, LA) }, outcomeId(block));
    }
  }
}
const rep = (week: string) => Array<string>(4).fill(week);
const STRENGTH = (w: Writer) => practice(w, 'Strength', { ...times(3), objective_id: 'fit' }, rep('DDK....'));
const SCALES = (w: Writer) => practice(w, 'Scales', { ...on(1, 3), preferred_times: [540] }, ['.D.K...', '.D.K...', '.D.K...', '.D.D...', '.K.K...', '.D.K...']);
const READ = (w: Writer) => practice(w, 'Read', EVERY_DAY, ['DDDDDDK', 'DDDDDDK', 'DDDDDD?', 'DDDDDDS']);
const MONEY = (w: Writer) => practice(w, 'Money', { title: 'Money review', ...times(1) }, ['D......', '?......', '?......', '?......']);
async function some(w: Writer) {
  await w.create('objective', { title: 'Keep fit', state: 'active' }, 'fit');
  await STRENGTH(w);
  await SCALES(w);
  await READ(w);
  await MONEY(w);
  await practice(w, 'Stretch', EVERY_DAY, rep('D......'));
  await practice(w, 'Swim', { ...on(5), state: 'paused' }, []);
}

const open = (area: 'analytics' | 'plan', seed: (w: Writer) => Promise<unknown>, layout: Layout = 'desktop', now = NOW) => renderScreen(area, { layout, now, zone: LA, seed });
const rows = () => [...document.querySelectorAll<HTMLElement>('.kopen')];
const row = (name: string) => screen.findByRole('button', { name: new RegExp(`^${name}, (Kept|Partly kept|Not kept|Not enough answers|Too early|Too few weeks|Paused)`) });
/** All a row draws, which is beside its button. */
const drawn = async (name: string) => (await row(name)).closest<HTMLElement>('.kdrawn')!;
const read = (t: Awaited<ReturnType<typeof open>>, id: string) => getRecord(t.db, 'practice', id);

describe('Analytics, the Practices card', () => {
  for (const layout of ['desktop', 'phone'] as const) {
    it(`says how many were kept, then each practice, worst first (${layout})`, async () => {
      await open('analytics', some, layout);
      expect(await screen.findByText('You kept 1 of 4 practices over the last four weeks.')).toBeVisible();
      expect(screen.getByText('Oct 19 to Nov 15. Not counted: 1 without enough answers, 1 paused.')).toBeVisible();
      expect(rows().map((r) => r.dataset.kept)).toEqual(['Stretch', 'Scales', 'Strength', 'Money', 'Read', 'Swim']);
      expect(await row('Read')).toHaveAccessibleName('Read, Kept, 24 and a half of 28, 1 not answered, 45 minutes every day, any time');
      expect(await drawn('Strength')).toHaveTextContent('Strength3 times a week, 45m each, any timePartly kept8 of 122 of 32 of 32 of 32 of 30 of 3');
      expect(within(await drawn('Money review')).getAllByText('No answer')).toHaveLength(3);
      expect((await drawn('Swim')).querySelector('.kweeks')).toBeNull();
      // The practices come first, and what was here stays under Time and tasks.
      expect(screen.getAllByRole('heading').map((h) => h.textContent).slice(0, 3)).toEqual(['Analytics', 'Practices', 'Time and tasks']);
    });
  }

  it('says all kept, too early, days away, no answers and none', async () => {
    await open('analytics', async (w) => {
      await practice(w, 'Run', times(1), rep('D......'));
      await practice(w, 'Cook', times(2), rep('D..D...'));
    });
    expect(await screen.findByText('You kept all 2 practices over the last four weeks.')).toBeVisible();
    cleanup();

    await open('analytics', (w) => w.create('practice', { title: 'Run', state: 'active', ...times(1) }, 'Run'));
    expect(await screen.findByText('Too early to say.')).toBeVisible();
    expect(screen.getByText('Oct 19 to Nov 15. A practice needs two full weeks, and three sessions in them.')).toBeVisible();
    expect(await drawn('Run')).toHaveTextContent('New since Nov 18');
    cleanup();

    await open('analytics', async (w) => {
      await practice(w, 'Run', times(3), ['DDD....', '', '', '']);
      await w.create('away_period', { start: '2026-10-26', end: '2026-11-15' });
    });
    expect(await drawn('Run')).toHaveTextContent('Away 3 of the four weeks');
    expect(within(await drawn('Run')).getAllByText('Away')).toHaveLength(3);
    expect(within(await drawn('Run')).getByText('Too few weeks')).toBeVisible();
    cleanup();

    await open('analytics', (w) => practice(w, 'Run', times(3), ['DDD....', 'DDD....', '???....', '']));
    expect(await screen.findByText('Not enough answers to say.')).toBeVisible();
    expect(screen.getByText('Oct 19 to Nov 15. No answers in the weeks of Nov 2 and Nov 9.')).toBeVisible();
    cleanup();

    const t = await open('analytics', async () => undefined);
    expect(await screen.findByText('No practices yet.')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Add practice' }));
    await userEvent.type(screen.getByRole('textbox', { name: 'Name' }), 'Run{Enter}');
    expect(await row('Run')).toBeVisible();
    expect(await t.db.all('SELECT id FROM practice')).toHaveLength(1);
  });

  it('has suggestions under the first two rows alone, and no third while the page stays open', async () => {
    const t = await open('analytics', some);
    await row('Stretch');
    const suggested = () => [...document.querySelectorAll('.krow')].filter((li) => within(li as HTMLElement).queryByRole('button', { name: /^Keep it as it is/ })).map((li) => li.querySelector<HTMLElement>('.kopen')!.dataset.kept);
    expect(suggested()).toEqual(['Stretch', 'Scales']);
    expect(screen.getByText('24 of 28 never had a time. Set one?')).toBeVisible();

    await userEvent.click(screen.getByRole('button', { name: 'Keep it as it is, Stretch' }));
    expect(await screen.findByText('Keeping Stretch as it is.')).toBeVisible();
    expect((await read(t, 'Stretch'))?.kept_as_is_at).toBe(NOW);
    await waitFor(() => expect(suggested()).toEqual(['Scales']));
    // The verdict stays, and so does the row, which has focus.
    expect(await row('Stretch')).toHaveFocus();
    expect(await drawn('Stretch')).toHaveTextContent('Not kept');
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(suggested()).toEqual(['Stretch', 'Scales']));
    expect((await read(t, 'Stretch'))?.kept_as_is_at).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Keep it as it is, Stretch' }));
    await waitFor(() => expect(suggested()).toEqual(['Scales']));
    cleanup();

    // The next has its place once the page is opened again.
    await open('analytics', async (w) => {
      await some(w);
      await w.set('practice', 'Stretch', { kept_as_is_at: NOW });
    });
    await row('Stretch');
    expect(suggested()).toEqual(['Scales', 'Strength']);
  });

  it('a button that says exactly what it does saves it at once, with Undo of all of it', async () => {
    const t = await open('analytics', STRENGTH);
    const before = await read(t, 'Strength');
    await userEvent.click(await screen.findByRole('button', { name: 'Make it twice a week, Strength. You plan 3 a week and do 2.' }));
    expect(await screen.findByText('Saved Strength: 2 times a week, 45m each, any time.')).toBeVisible();
    expect(await read(t, 'Strength')).toMatchObject({ sessions: 2, target_min: 90, was: [{ until: '2026-11-18', sessions: 3 }] });
    await waitFor(() => expect(screen.queryByText(/^You plan 3 a week/)).toBeNull());
    expect(await row('Strength')).toHaveFocus();
    // The weeks before are still judged by 3 a week, and this one by the smaller.
    expect(await drawn('Strength')).toHaveTextContent('Partly kept8 of 12');
    expect(await drawn('Strength')).toHaveTextContent('Changed Nov 18, from 3 times a week');

    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(await screen.findByText('You plan 3 a week and do 2. Set days for it, or make it 2?')).toBeVisible();
    expect(await read(t, 'Strength')).toEqual({ ...before, was: null });
  });

  it('Pause practice pauses at once, and focus follows the row to its new place', async () => {
    const t = await open('analytics', async (w) => {
      await practice(w, 'Cook', { ...times(3), preferred_times: [540] }, ['KKK....', 'KKD....', 'KKK....', 'DKK....']);
      await STRENGTH(w);
    });
    await userEvent.click(await screen.findByRole('button', { name: "Pause practice, Cook. You've done 2 of 12." }));
    expect(await screen.findByText('Paused Cook.')).toBeVisible();
    expect(await read(t, 'Cook')).toMatchObject({ state: 'paused', was: [{ until: '2026-11-18', sessions: 3 }] });
    await waitFor(() => expect(rows().map((r) => r.dataset.kept)).toEqual(['Strength', 'Cook']));
    await waitFor(async () => expect(await row('Cook')).toHaveFocus());
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect(await drawn('Cook')).toHaveTextContent('Not kept'));
    expect(await read(t, 'Cook')).toMatchObject({ state: 'active', was: null });
  });

  it('opens on the week it is given, under the practices', async () => {
    const seen: Element[] = [];
    Element.prototype.scrollIntoView = function () {
      seen.push(this);
    };
    await renderScreen('analytics', { now: NOW, zone: LA, seed: STRENGTH, params: { week: '2026-11-09' } });
    expect(await screen.findByText('Nov 9 to Nov 15')).toBeVisible();
    expect(seen).toEqual([screen.getByRole('heading', { name: 'Time and tasks' })]);
  });
});

describe('a button that ends in …', () => {
  it('opens the popup with the day off and nothing saved, and asks for another before it saves', async () => {
    const t = await open('analytics', SCALES);
    const before = await read(t, 'Scales');
    await userEvent.click(await screen.findByRole('button', { name: "Choose another day…, Scales. You've missed 5 of the last 6 Thursdays." }));
    let popup = await screen.findByRole('dialog', { name: 'Scales' });
    expect(within(popup).getByText('Choose a day instead of Thursday. It was 45m on Tue and Thu, around 9am.')).toBeVisible();
    expect(within(popup).queryByText('Last four weeks')).toBeNull();
    const day = (name: string) => within(popup).getByRole('checkbox', { name });
    expect(day('Monday')).toHaveFocus();
    expect([day('Tuesday'), day('Thursday')].map((d) => (d as HTMLInputElement).checked)).toEqual([true, false]);
    expect(await read(t, 'Scales')).toEqual(before);

    // One press and Save would halve the plan.
    await userEvent.click(within(popup).getByRole('button', { name: 'Save' }));
    expect(within(popup).getByText('Choose a day instead of Thursday.')).toBeVisible();
    expect(day('Monday')).toHaveFocus();
    expect(await read(t, 'Scales')).toEqual(before);

    await userEvent.click(within(popup).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await read(t, 'Scales')).toEqual(before);

    // Esc closes it with only what was filled in, and asks once something was chosen.
    await userEvent.click(await screen.findByRole('button', { name: /^Choose another day/ }));
    popup = await screen.findByRole('dialog', { name: 'Scales' });
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await userEvent.click(await screen.findByRole('button', { name: /^Choose another day/ }));
    popup = await screen.findByRole('dialog', { name: 'Scales' });
    await userEvent.click(day('Friday'));
    await userEvent.keyboard('{Escape}');
    expect(within(popup).getByRole('alert')).toHaveTextContent("Your changes aren't saved.");
    await userEvent.click(within(popup).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    await userEvent.click(await screen.findByRole('button', { name: /^Choose another day/ }));
    popup = await screen.findByRole('dialog', { name: 'Scales' });
    await userEvent.click(day('Friday'));
    await userEvent.click(within(popup).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await read(t, 'Scales')).toMatchObject({ days: [1, 4], was: [{ until: '2026-11-18', days: [1, 3] }] });
    await waitFor(async () => expect(await row('Scales')).toHaveFocus());
    expect(await drawn('Scales')).toHaveTextContent('Changed Nov 18, from Tue and Thu');
  });

  it('sets a time: a count’s days are the ones done most, at the hour they’re done', async () => {
    const t = await open('analytics', async (w) => practice(w, 'Draw', times(3), rep('...D...')));
    await userEvent.click(await screen.findByRole('button', { name: /^Set a time…, Draw/ }));
    const popup = await screen.findByRole('dialog', { name: 'Draw' });
    expect(within(popup).getByText('Choose its days and time. It was 3 times a week, 45m each, any time.')).toBeVisible();
    expect(within(popup).getByRole('checkbox', { name: 'Monday' })).toHaveFocus();
    await userEvent.click(within(popup).getByRole('button', { name: 'Save' }));
    await waitFor(async () => expect(await read(t, 'Draw')).toMatchObject({ per: 'day', days: [0, 1, 3], preferred_times: [540], sessions: null }));
  });

  it('chooses another time with nothing filled in and focus on the time', async () => {
    await open('analytics', (w) => practice(w, 'Stretch', { ...EVERY_DAY, preferred_times: [540] }, rep('D......')));
    await userEvent.click(await screen.findByRole('button', { name: /^Choose another time…, Stretch\. 24 of 28 never got on your calendar\.$/ }));
    const popup = await screen.findByRole('dialog', { name: 'Stretch' });
    expect(within(popup).getByLabelText('Usual time')).toHaveFocus();
    expect(within(popup).getByLabelText('Usual time')).toHaveValue('09:00');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});

describe('Answer 3 sessions', () => {
  it('goes through them from the oldest, and closes after the last', async () => {
    const t = await open('analytics', MONEY);
    await userEvent.click(await screen.findByRole('button', { name: 'Answer 3 sessions, Money review' }));
    for (const day of ['Mon Oct 26', 'Mon Nov 2', 'Mon Nov 9']) {
      const popup = await screen.findByRole('dialog', { name: 'Money review' });
      expect(await within(popup).findByText(new RegExp(`^${day}, 9am`))).toBeVisible();
      expect(within(popup).queryByText('Last four weeks')).toBeNull();
      if (day !== 'Mon Oct 26') expect(within(popup).getByRole('region', { name: 'Time block' })).toHaveFocus();
      await userEvent.click(within(popup).getByRole('button', { name: 'Did it' }));
      await waitFor(() => expect(within(document.body).queryByText(new RegExp(`^${day}, 9am`))).toBeNull());
    }
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await t.db.all("SELECT id FROM block_outcome WHERE result = 'done'")).toHaveLength(4);
    await waitFor(async () => expect(await drawn('Money review')).toHaveTextContent('Kept4 of 4'));
    expect(await row('Money review')).toHaveFocus();
    expect(screen.queryByRole('button', { name: /^Answer/ })).toBeNull();
  });
});

describe("the practice's popup", () => {
  it('has the last weeks by day at its top, with its suggestion, which acts there too', async () => {
    const t = await open('analytics', some);
    await userEvent.click(await row('Strength'));
    const popup = await screen.findByRole('dialog', { name: 'Strength' });
    const record = within(popup).getByRole('region', { name: 'Last four weeks' });
    const table = within(record).getByRole('table');
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Week', 'MMonday', 'TTuesday', 'WWednesday', 'TThursday', 'FFriday', 'SSaturday', 'SSunday', 'Done']);
    const line = (name: string) => within(within(table).getByRole('row', { name: new RegExp(`^${name}`) })).getAllByRole('cell').map((c) => c.textContent);
    expect(line('Oct 19')).toEqual(['Did it', 'Did it', 'Skipped', '', '', '', '', '2 of 3']);
    expect(line('This week')).toEqual(['', '', '', '', '', '', '', '0 of 3']);
    await userEvent.click(within(record).getByRole('button', { name: /^Make it twice a week/ }));
    await waitFor(async () => expect((await read(t, 'Strength'))?.sessions).toBe(2));
    await waitFor(() => expect(within(record).queryByRole('button', { name: /^Make it twice/ })).toBeNull());
    expect(document.activeElement).toHaveTextContent('Partly kept');
    // The fields under it show the new plan, so Save has nothing more to write.
    expect(popup.querySelector('.stepval')).toHaveTextContent('2 times a week');
    await userEvent.click(within(popup).getByRole('button', { name: 'Close' }));
    await waitFor(async () => expect(await row('Strength')).toHaveFocus());
  });

  it('says a day it was never given a time was Unscheduled, in its weeks and their key', async () => {
    await open('analytics', some);
    await userEvent.click(await row('Stretch'));
    const record = within(await screen.findByRole('dialog', { name: 'Stretch' })).getByRole('region', { name: 'Last four weeks' });
    expect(within(within(record).getByRole('row', { name: /^Oct 19/ })).getAllByRole('cell').map((c) => c.textContent)).toEqual(['Did it', ...Array<string>(6).fill('Unscheduled'), '1 of 7']);
    expect([...record.querySelectorAll('.kkey > span')].map((e) => e.textContent)).toEqual(['Did it', 'Unscheduled']);
  });

  it('keeps a schedule edited by hand through Keep it as it is, and lets it go for one a button saves', async () => {
    const t = await open('analytics', STRENGTH);
    for (const [button, count] of [[/^Keep it as it is/, '4 times a week'], [/^Make it twice a week/, '2 times a week']] as const) {
      await userEvent.click(await row('Strength'));
      const popup = await screen.findByRole('dialog', { name: 'Strength' });
      await userEvent.click(within(popup).getByRole('button', { name: 'One more time a week' }));
      await userEvent.click(within(popup).getByRole('button', { name: button }));
      await waitFor(() => expect(within(popup).queryByRole('button', { name: button })).toBeNull());
      expect(popup.querySelector('.stepval')).toHaveTextContent(count);
      await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
      await waitFor(async () => expect(await read(t, 'Strength')).toMatchObject({ sessions: 3, kept_as_is_at: null }));
      await userEvent.click(within(popup).getByRole('button', { name: 'Cancel' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    }
  });

  it('fills in a choice in place, and Pause practice is there once', async () => {
    await open('analytics', async (w) => {
      await STRENGTH(w);
      await practice(w, 'Cook', { ...times(3), preferred_times: [540] }, ['KKK....', 'KKD....', 'KKK....', 'DKK....']);
    });
    await userEvent.click(await row('Cook'));
    let popup = await screen.findByRole('dialog', { name: 'Cook' });
    expect(within(popup).getAllByRole('button', { name: /^Pause practice/ })).toHaveLength(1);
    await userEvent.click(within(popup).getByRole('button', { name: 'Cancel' }));

    await userEvent.click(await row('Strength'));
    popup = await screen.findByRole('dialog', { name: 'Strength' });
    await userEvent.click(within(popup).getByRole('button', { name: /^Set days…/ }));
    expect(within(popup).getByText('Choose its days. It was 3 times a week, 45m each, any time.')).toBeVisible();
    expect(within(popup).queryByText('Last four weeks')).toBeNull();
    expect(within(popup).getByRole('checkbox', { name: 'Monday' })).toHaveFocus();
    expect(within(popup).getByRole('button', { name: 'Set days' })).toHaveAttribute('aria-pressed', 'true');
  });
});

describe('Plan', () => {
  for (const layout of ['desktop', 'phone'] as const) {
    it(`has one line on the practices, which opens Analytics, and each on its goal's card (${layout})`, async () => {
      const t = await open('plan', some, layout);
      await userEvent.click(await screen.findByRole('button', { name: 'Practices 1 not kept, 2 partly kept' }));
      expect(t.nav().route.area).toBe('analytics');
      // Back returns to the tab it was opened from, which here, with a page on its own, is the one the app starts on.
      expect(t.nav().backLabel).toBe('Today');
      expect(screen.getByRole('button', { name: 'Keep fit' })).toBeVisible();
      expect(await screen.findByRole('button', { name: 'Strength, Partly kept, practice' })).toBeVisible();
      const names = within(document.querySelector<HTMLElement>('[data-card="none"], [data-card]:last-of-type')!.parentElement!);
      expect(names.getByRole('button', { name: 'Read, Kept, practice' }).querySelector('.pill')).toBeNull();
      expect(names.getByRole('button', { name: 'Swim, Paused, practice' })).toBeVisible();
      expect(screen.queryByText('1 practice')).toBeNull();
      await userEvent.click(screen.getByRole('button', { name: 'Strength, Partly kept, practice' }));
      expect(within(await screen.findByRole('dialog', { name: 'Strength' })).getByText('Last four weeks')).toBeVisible();
    });
  }

  it('names the one practice with a verdict, says nothing of one too early, and has no line with none on', async () => {
    await open('plan', async (w) => {
      await STRENGTH(w);
      await w.create('practice', { title: 'Run', state: 'active', ...times(1) }, 'Run');
    });
    expect(await screen.findByRole('button', { name: 'Practices Strength partly kept' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Run, practice' })).toBeVisible();
    cleanup();
    await open('plan', (w) => practice(w, 'Swim', { ...on(5), state: 'paused' }, []));
    expect(await screen.findByRole('button', { name: 'Swim, Paused, practice' })).toBeVisible();
    expect(screen.queryByRole('button', { name: /^Practices/ })).toBeNull();
  });
});

describe('More', () => {
  it("starts Analytics' line with how the practices are going, and goes on as far as it fits", async () => {
    const t = await open('analytics', some);
    expect(await moreLine(t.db, t.clock)).toBe('1 not kept, 2 partly kept');
    const one = await open('analytics', async (w) => {
      await STRENGTH(w);
      await w.create('task', { kind: 'one_off', title: 'Paint the fence' }, 't');
      await w.create('time_block', { task_id: 't', start: '2026-11-16T18:00:00Z', end: '2026-11-16T19:00:00Z', tz: LA }, 'b');
    });
    expect(await moreLine(one.db, one.clock)).toBe('Strength partly kept, 0m of 1h so far');
  });
});
