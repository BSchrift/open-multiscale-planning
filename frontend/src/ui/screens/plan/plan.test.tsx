import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getRecord, getSettings, outcomeId, transact, updateSettings, weekPlanId } from '../../../core/records';
import type { Writer } from '../../../core/records';
import { renderApp, renderScreen, typeTime } from '../../app/testing';
import type { Harness } from '../../app/testing';
import { EST_STEPS } from '../../components/EstimateSlider';
import { goToStep, readFlow, writeFlow } from './flowState';
import type { StepKey } from './flowState';
import { moreLine } from './moreLine';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

// The harness clock is Monday Nov 2, 2026, 2pm in Chicago. Calendar quarters: this stretch is Oct 1 to Dec 31, the
// next Jan 1 to Mar 31. seed has planned this stretch; unplanned never has.
async function seed(w: Writer) {
  await unplanned(w);
  await updateSettings(w, { plan_stretch: { last_planned: '2026-10-01' } });
}

async function unplanned(w: Writer) {
  await w.create('objective', { title: 'Learn to bake bread', state: 'active' }, 'g1');
  await w.create('objective', { title: 'Run a 10k', state: 'active' }, 'g2');
  await w.create('objective', { title: 'Paint the house', state: 'active' }, 'g3');
  await w.create('project', { objective_id: 'g1', title: 'Bake a sourdough loaf', state: 'active', start: '2026-10-01', end: '2027-06-30' }, 'p1');
  await w.create('milestone', { project_id: 'p1', title: 'Make a starter', due: '2026-10-25' }, 'm1');
  await w.create('milestone', { project_id: 'p1', title: 'First loaf', due: '2027-01-20' }, 'm2');
  await w.create('milestone', { project_id: 'p1', title: 'Share a loaf', due: '2027-05-01' }, 'm3');
  const task = (id: string, project_id: string, milestone_id: string | null, title: string, estimate_min: number) =>
    w.create('task', { kind: 'project', project_id, milestone_id, title, estimate_min }, id);
  await task('t1', 'p1', 'm1', 'Feed the starter', 60);
  await task('t2', 'p1', 'm2', 'Shape the dough', 120);
  await task('t3', 'p1', 'm3', 'Invite friends', 60);
  await w.create('project', { objective_id: 'g2', title: 'Train for the race', state: 'active', start: '2026-09-01', end: '2026-10-20' }, 'p2');
  await task('t4', 'p2', null, 'Run three times a week', 180);
  await w.create('project', { objective_id: 'g2', title: 'Fix the bike', state: 'paused', start: '2026-09-01', end: '2027-06-30' }, 'p3');
  await w.create('task', { kind: 'one_off', title: 'Clean the windows', schedule: { type: 'once', from: '2027-01-10' }, next_due: '2027-01-10' }, 'o1');
  await w.create('task', { kind: 'one_off', title: 'Fix the gate', schedule: { type: 'once' } }, 'o2');
  await w.create('practice', { title: 'Stretch', target_min: 15, per: 'day', state: 'active', preferred_times: [420] }, 'pr1');
  // Two hours on the project last week, its first block: a pace of 2h a week, over that one week.
  await w.create('time_block', { task_id: 't1', start: '2026-10-27T15:00:00.000Z', end: '2026-10-27T17:00:00.000Z', tz: 'America/Chicago' }, 'b1');
  await w.create('block_outcome', { result: 'done', answered_at: '2026-10-27T17:00:00.000Z' }, outcomeId('b1'));
}

const record = <T extends 'task' | 'milestone' | 'project' | 'practice'>(t: Harness, type: T, id: string) => getRecord(t.db, type, id);
/** One arrow key on a slider, as a browser sends it: an input and a change event, a step on from where the thumb is. */
const press = (slider: HTMLElement) => {
  fireEvent.input(slider, { target: { value: String(Number((slider as HTMLInputElement).value) + 1) } });
  fireEvent.change(slider);
};

const page = (layout: 'desktop' | 'phone', options: Parameters<typeof renderScreen>[1] = {}) =>
  renderScreen('plan', { layout, seed, ...options });

// Each step as a released app numbers it, so the key and the number agree, as the flow writes them.
const OLD: Record<StepKey, number> = { start: 0, goals: 0, practices: 1, projects: 2, inbox: 2, finish: 4 };

async function flow(layout: 'desktop' | 'phone', step: StepKey = 'goals', options: Parameters<typeof renderScreen>[1] = {}) {
  writeFlow({ begun: true, step: OLD[step], stepKey: step });
  const close = vi.fn();
  const t = await renderScreen('plan', { layout, seed, presentation: 'flow', close, ...options });
  return { t, close };
}

async function withInbox(w: Writer) {
  await seed(w);
  await w.create('task', { kind: 'inbox', title: 'Book flights to Osaka', estimate_min: 60 }, 'i1');
  await w.create('task', { kind: 'inbox', title: 'Call the tiler' }, 'i2');
}

const next = (layout: 'desktop' | 'phone', name = 'Continue') =>
  layout === 'phone' ? within(document.querySelector('.flowbot') as HTMLElement).getByRole('button', { name }) : screen.getByRole('button', { name });
const nextAsync = (layout: 'desktop' | 'phone', name: string) => waitFor(() => next(layout, name));
/** A step's tab, whatever done mark or count it carries. */
const tab = (name: string) =>
  within(screen.getByRole('tablist', { name: 'Planning steps' })).getByRole('tab', { name: new RegExp(`^(\\d\\. )?${name}(,|$)`) });
const fitBar = () => screen.getByRole('region', { name: 'Does it fit?' });
/** Each project milestone's name in the Projects step's plan lines, in the order they're listed. */
const planLine = () =>
  [...screen.getByRole('region', { name: 'Projects in this plan' }).querySelectorAll('[aria-pressed]')].map((b) => b.textContent?.trim());
const undoButton = (text: string) => screen.getByRole('button', { name: `Undo: ${text}` });
const finishButton = (layout: 'desktop' | 'phone') =>
  layout === 'phone' ? within(document.querySelector('.flowdock:not(.plundo)') as HTMLElement).getByRole('button', { name: 'Finish' }) : screen.getByRole('button', { name: 'Finish' });

describe('Plan page', () => {
  // A one off in this stretch, so One offs has a row.
  const withOneOff = async (w: Writer) => {
    await seed(w);
    await w.create('task', { kind: 'one_off', title: 'Renew the passport', schedule: { type: 'once', from: '2026-11-20' }, next_due: '2026-11-20' }, 'o3');
  };
  const stretchCard = () => screen.getByRole('region', { name: 'This stretch' });
  const more = () => screen.getByRole('button', { name: 'More for Plan' });

  describe.each(['desktop', 'phone'] as const)('on %s', (layout) => {
    it('opens on the stretch card, then every project in its plan on one timeline, what needs you first', async () => {
      const t = await page(layout, { seed: withOneOff });
      expect(await screen.findByRole('heading', { level: 1, name: 'Plan' })).toBeVisible();
      const card = await screen.findByRole('region', { name: 'This stretch' });
      // Every section is a card titled at Heading, the range and cadence its one Meta line.
      expect(within(card).getByRole('heading', { level: 2, name: 'This stretch' })).toBeVisible();
      expect(card).toHaveTextContent('Oct 1 to Dec 31 · Calendar quarters');
      // The range sits in the head, under the title, so cards side by side line up whatever button a head has.
      expect(card.querySelector('.cardhead')).toHaveTextContent('Oct 1 to Dec 31 · Calendar quarters');
      expect(card).toHaveTextContent('Week 5 of 14 · 0 of 2 milestones done 2 overdue');
      // The count is the one mark for overdue: the danger pill with the warning icon.
      expect(within(card).getByText('2 overdue').closest('.pill')!.querySelector('.ico')).toHaveAttribute('data-icon', 'warning');
      expect(card).toHaveTextContent('Next planning Thu Dec 24');
      expect(within(card).queryByRole('button')).toBeNull();
      expect(screen.queryByText('Plan the next stretch.')).toBeNull();

      const projects = screen.getByRole('region', { name: 'Projects in this stretch' });
      const rows = within(projects).getAllByRole('button', { name: /^[^,]+, \d+ tasks?\. / });
      expect(rows.map((r) => r.getAttribute('aria-label'))).toEqual([
        'Bake a sourdough loaf, 3 tasks. Overdue. Make a starter, due Sun Oct 25. Runs past Dec 31',
        'Train for the race, 1 task. Past end date. Ended Tue Oct 20 · 3h left',
      ]);
      expect(rows[0]).toHaveTextContent('3 tasks');
      expect(within(projects).getByRole('heading', { level: 2, name: 'Projects' })).not.toHaveClass('sttitle');
      // Each project's own row carries its KindMark; the task count is Meta, not a link's colour.
      expect(rows[0]!.querySelector('.kindmark.k-project')).not.toBeNull();
      expect(rows[0]!.querySelector('.sttasks .ico')).toHaveAttribute('data-icon', layout === 'phone' ? 'chevron-right' : 'chevron-down');
      // The timeline says nothing to a screen reader: each row's name has its words.
      expect(projects.querySelector('.sttrack')).toHaveAttribute('aria-hidden', 'true');
      expect(projects.querySelector('.timekey')).toHaveAttribute('aria-hidden', 'true');
      expect(projects.querySelector('.sttoday')).not.toBeNull();
      // Each row's span and next date in words, for the largest text, which drops the shared axis.
      const spans = [...projects.querySelectorAll('.stspanline')];
      expect(spans).toHaveLength(2);
      expect(spans[0]).toHaveAttribute('aria-hidden', 'true');
      // The next date is the project's, past this stretch's end too.
      expect(spans.map((s) => s.textContent)).toEqual(['Oct 1 to Jun 30 · Next Wed Jan 20', 'Sep 1 to Oct 20']);
      // One key for every timeline, directly under the rows, naming only the marks drawn, Overdue never Late.
      const key = projects.querySelector('.timekey')!;
      expect([...key.children].map((s) => s.textContent)).toEqual(['Overdue', 'Project end', 'Today']);
      expect(key.compareDocumentPosition(within(projects).getByRole('button', { name: '1 more project in Goals' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      await userEvent.click(within(projects).getByRole('button', { name: '1 more project in Goals' }));
      expect(t.nav().route.area).toBe('goals');
    });

    it('a one off opens its popup and a practice opens the practice', async () => {
      const t = await page(layout, { seed: withOneOff });
      const oneOffs = await screen.findByRole('region', { name: 'One offs' });
      // One offs are work, so their rows take the dotted edge; a practice's own row its KindMark. No dots.
      expect(within(oneOffs).getByRole('heading', { level: 2, name: 'One offs' })).toBeVisible();
      expect(within(oneOffs).getByRole('button', { name: /^Renew the passport/ })).toHaveClass('k-oneoff');
      expect(screen.getByRole('region', { name: 'Practices' }).querySelector('.kindmark.k-practice')).not.toBeNull();
      expect(document.querySelector('.stdot')).toBeNull();
      // Each opens a popup, not a page, so neither has a chevron.
      expect(within(oneOffs).queryAllByRole('button').flatMap((b) => [...b.querySelectorAll('.ico')])).toEqual([]);
      expect(within(screen.getByRole('region', { name: 'Practices' })).getAllByRole('button').flatMap((b) => [...b.querySelectorAll('.ico')])).toEqual([]);
      await userEvent.click(within(oneOffs).getByRole('button', { name: /^Renew the passport/ }));
      expect(t.nav().overlay).toEqual({ area: 'task', params: { task: 'o3' } });
      act(() => t.nav().closeOverlay());
      await userEvent.click(within(screen.getByRole('region', { name: 'Practices' })).getByRole('button', { name: /^Stretch/ }));
      expect(t.nav().overlay).toEqual({ area: 'practice', params: { practice: 'pr1' } });
    });

    it('keeps Change planning cadence and Plan the next stretch early in More for Plan', async () => {
      const t = await page(layout);
      await userEvent.click(await screen.findByRole('button', { name: 'More for Plan' }));
      const menu = screen.getByRole('menu', { name: 'More for Plan' });
      expect(within(menu).getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Change planning cadence', 'Plan the next stretch early']);
      await userEvent.keyboard('{Escape}');
      expect(more()).toHaveFocus();
      await userEvent.click(more());
      await userEvent.click(screen.getByRole('menuitem', { name: 'Plan the next stretch early' }));
      expect(t.nav().flow?.area).toBe('plan');
    });

    it('changes the planning cadence in a sheet from More for Plan, from when this plan ends', async () => {
      const t = await page(layout);
      await userEvent.click(await screen.findByRole('button', { name: 'More for Plan' }));
      await userEvent.click(screen.getByRole('menuitem', { name: 'Change planning cadence' }));
      const before = await getSettings(t.db);
      // A sheet over Plan, built from the app's own controls: a switch, segmented choices and a slider.
      const editor = screen.getByRole('dialog', { name: 'Planning cadence' });
      expect(within(stretchCard()).queryByRole('dialog')).toBeNull();
      expect(within(editor).getByRole('switch', { name: 'Plan on a cadence' })).toHaveAttribute('aria-checked', 'true');
      expect(within(editor).queryByRole('combobox')).toBeNull();
      expect(within(editor).queryByRole('checkbox')).toBeNull();
      const when = within(editor).getByRole('radiogroup', { name: 'When should it start?' });
      expect(within(when).getByRole('radio', { name: 'When this plan ends' })).toHaveAttribute('aria-checked', 'true');
      await userEvent.click(within(within(editor).getByRole('radiogroup', { name: 'How often' })).getByRole('radio', { name: 'Every few weeks or months' }));
      fireEvent.change(within(editor).getByRole('slider', { name: 'Every' }), { target: { value: '6' } });
      await userEvent.click(within(within(editor).getByRole('radiogroup', { name: 'Weeks or months' })).getByRole('radio', { name: 'weeks' }));
      // One row reads Every 6 weeks.
      expect(editor.querySelector('.cadevery')).toHaveTextContent('Every 6weeksmonths');
      expect(within(editor).getByText('Next stretch: Jan 1 to Feb 11')).toBeVisible();
      await userEvent.click(within(editor).getByRole('button', { name: 'Save' }));
      expect(await screen.findByText('Changed planning cadence.')).toBeVisible();
      expect(screen.queryByRole('dialog', { name: 'Planning cadence' })).toBeNull();
      expect(more()).toHaveFocus();
      await waitFor(() => expect(stretchCard()).toHaveTextContent(/ · Every 6 weeks/));
      const settings = await getSettings(t.db);
      expect(settings.plan_cadence).toEqual({ every: 6, unit: 'weeks', anchor: '2027-01-01' });
      expect(settings.plan_stretch.one_offs).toEqual([{ start: '2026-10-01', end: '2026-12-31' }]);
      expect(stretchCard()).toHaveTextContent('Next planning Thu Dec 24');
      // Undo puts the cadence and this stretch back as they were, as Cmd+Z does once the toast has gone.
      expect(t.history.next().undo).toBe('Change planning cadence');
      expect((await t.history.undo()).kind).toBe('done');
      await waitFor(() => expect(stretchCard()).toHaveTextContent(/ · Calendar quarters/));
      const back = await getSettings(t.db);
      expect(back.plan_cadence).toEqual(before.plan_cadence);
      expect(back.plan_stretch).toEqual(before.plan_stretch);
    });

    it('a saved cadence has Undo, which puts the last one back', async () => {
      const t = await page(layout, { params: { cadence: 'edit' } });
      const before = await getSettings(t.db);
      const editor = await screen.findByRole('dialog', { name: 'Planning cadence' });
      await userEvent.click(within(editor).getByRole('radio', { name: 'Every few weeks or months' }));
      await userEvent.click(within(editor).getByRole('button', { name: 'Save' }));
      await userEvent.click(await screen.findByRole('button', { name: 'Undo' }));
      await waitFor(() => expect(stretchCard()).toHaveTextContent(/ · Calendar quarters/));
      const after = await getSettings(t.db);
      expect([after.plan_cadence, after.plan_stretch]).toEqual([before.plan_cadence, before.plan_stretch]);
    });

    it('turning the planning cadence off says so, with Undo', async () => {
      const t = await page(layout, { params: { cadence: 'edit' } });
      const editor = await screen.findByRole('dialog', { name: 'Planning cadence' });
      await userEvent.click(within(editor).getByRole('switch', { name: 'Plan on a cadence' }));
      expect(within(editor).getByText('No cadence after Thu Dec 31.')).toBeVisible();
      // A change not saved keeps the sheet open, saying so.
      await userEvent.keyboard('{Escape}');
      expect(within(editor).getByRole('alert')).toHaveTextContent("Your changes aren't saved.");
      await userEvent.click(within(editor).getByRole('button', { name: 'Save' }));
      expect(await screen.findByText('Changed planning cadence.')).toBeVisible();
      expect((await getSettings(t.db)).plan_cadence).toBeNull();
      // This stretch runs to its end date.
      await waitFor(() => expect(stretchCard()).not.toHaveTextContent('Calendar quarters'));
      expect(stretchCard()).toHaveTextContent('Oct 1 to Dec 31');
      expect(stretchCard()).toHaveTextContent('Ends Thu Dec 31');
      await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
      await waitFor(() => expect(stretchCard()).toHaveTextContent(/ · Calendar quarters/));
    });

    it('ends this plan now and starts again, straight into planning', async () => {
      const t = await page(layout, { params: { cadence: 'edit' } });
      await userEvent.click(await screen.findByRole('radio', { name: 'Now' }));
      expect(screen.getByText('New stretch: Nov 3 to Dec 31')).toBeVisible();
      await userEvent.click(screen.getByRole('button', { name: 'End this plan and start again' }));
      await waitFor(async () => expect((await getSettings(t.db)).plan_cadence?.anchor).toBe('2026-11-03'));
      expect(t.nav().flow?.area).toBe('plan');
    });

    it('with no cadence and no stretch, says so, with no explanation, and Plan your first stretch sets one', async () => {
      const t = await page(layout, { seed: async (w) => (await unplanned(w), updateSettings(w, { plan_cadence: null })) });
      const card = await screen.findByRole('region', { name: 'No stretch yet' });
      expect(within(card).getByRole('heading', { level: 2, name: 'No stretch yet' })).toBeVisible();
      expect(within(card).queryByRole('button', { name: 'About stretches' })).toBeNull();
      expect(within(card).queryByText(/time between planning ahead/)).toBeNull();
      await userEvent.click(within(card).getByRole('button', { name: 'Plan your first stretch' }));
      await waitFor(async () => expect((await getSettings(t.db)).plan_cadence).toEqual({ every: 1, unit: 'quarters', anchor: '2026-11-03' }));
      expect(t.nav().flow?.area).toBe('plan');
    });

    it('with no cadence and no stretch, plans without one from More for Plan', async () => {
      const t = await page(layout, { seed: async (w) => (await unplanned(w), updateSettings(w, { plan_cadence: null })) });
      await userEvent.click(await screen.findByRole('button', { name: 'More for Plan' }));
      expect(screen.getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Plan without a cadence']);
      await userEvent.click(screen.getByRole('menuitem', { name: 'Plan without a cadence' }));
      expect(t.nav().flow?.area).toBe('plan');
      expect((await getSettings(t.db)).plan_cadence).toBeNull();
    });

    it('in the week before the stretch ends, says how it went and offers Plan the next stretch', async () => {
      const t = await page(layout, { now: '2026-12-26T18:00:00Z' });
      const card = await screen.findByRole('region', { name: 'This stretch' });
      expect(card).toHaveTextContent('Week 13 of 14 · 0 of 2 milestones done, 2 open');
      expect(card).toHaveTextContent('Ends Thu Dec 31');
      await userEvent.click(more());
      expect(screen.getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Change planning cadence']);
      await userEvent.keyboard('{Escape}');
      await userEvent.click(within(card).getByRole('button', { name: 'Plan the next stretch' }));
      expect(t.nav().flow?.area).toBe('plan');
    });

    it('offers Keep planning the stretch once planning is under way', async () => {
      writeFlow({ begun: true, step: 2 });
      await page(layout);
      expect(await within(await screen.findByRole('region', { name: 'This stretch' })).findByRole('button', { name: 'Keep planning the stretch' })).toBeVisible();
    });

    it('never planned, asks at once for a first plan of this stretch from today', async () => {
      const t = await page(layout, { seed: unplanned });
      const card = await screen.findByRole('region', { name: 'This stretch' });
      expect(within(card).getByRole('heading', { level: 2, name: 'This stretch' })).toBeVisible();
      expect(card).toHaveTextContent('Nov 2 to Dec 31');
      // Weeks and the axis count from the range shown, and there's no next planning until a first plan is made.
      expect(card).toHaveTextContent('Week 1 of 9');
      expect(card).toHaveTextContent('Not planned yet');
      expect(card).not.toHaveTextContent('Next planning');
      expect(screen.getByRole('region', { name: 'Projects in this stretch' }).querySelector('.staxis')).not.toHaveTextContent('Oct');
      await userEvent.click(within(card).getByRole('button', { name: 'Plan your first stretch' }));
      expect(t.nav().flow?.area).toBe('plan');
    });

    it("names a first stretch's own month over its axis only where the next month leaves it room", async () => {
      await page(layout, { seed: unplanned, now: '2026-11-28T20:00:00Z' });
      const axis = (await screen.findByRole('region', { name: 'Projects in this stretch' })).querySelector('.staxis')!;
      expect([...axis.querySelectorAll('span')].map((s) => s.textContent)).toEqual(['Dec']);
    });

    it('before the first stretch starts, shows it with Plan your first stretch', async () => {
      await page(layout, { seed: async (w) => (await unplanned(w), updateSettings(w, { plan_cadence: { every: 1, unit: 'quarters', anchor: '2026-11-03' } })) });
      const card = await screen.findByRole('region', { name: 'Next stretch' });
      expect(within(card).getByRole('heading', { level: 2, name: 'Next stretch' })).toBeVisible();
      expect(card).toHaveTextContent('Nov 3 to Dec 31 · Calendar quarters');
      expect(card).toHaveTextContent('Starts Tue Nov 3');
      expect(within(card).getByRole('button', { name: 'Plan your first stretch' })).toBeVisible();
    });

    it('with the next stretch planned, draws it as a second band on the projects timeline and has nothing to plan', async () => {
      await page(layout, { seed: async (w) => (await seed(w), updateSettings(w, { plan_stretch: { last_planned: '2027-01-01' } })) });
      const projects = await screen.findByRole('region', { name: 'Projects in this stretch' });
      // No list of its own: the axis runs on to Mar 31, the next stretch a band named on it.
      expect(screen.queryByRole('region', { name: 'Next stretch, Jan 1 to Mar 31' })).toBeNull();
      expect(projects.querySelector('.staxis')).toHaveTextContent('Next stretch');
      expect(projects.querySelector('.staxis')).toHaveTextContent('Mar');
      expect(projects.querySelectorAll('.sttrack .stnextband').length).toBeGreaterThan(0);
      // The row's name says what the band draws.
      expect(within(projects).getByRole('button', { name: /^Bake a sourdough loaf, .* Next stretch: First loaf$/ })).toBeVisible();
      expect(within(stretchCard()).queryByRole('button')).toBeNull();
      await userEvent.click(more());
      expect(screen.getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Change planning cadence']);
    });

    it("names the next stretch's milestones soonest first, whatever order they were added in", async () => {
      await page(layout, {
        seed: async (w) => {
          await seed(w);
          await w.create('milestone', { project_id: 'p1', title: 'Second loaf', due: '2027-01-08', stretch: '2027-01-01' }, 'm9');
          await updateSettings(w, { plan_stretch: { last_planned: '2027-01-01' } });
        },
      });
      expect(await screen.findByRole('button', { name: /^Bake a sourdough loaf, .* Next stretch: Second loaf, First loaf$/ })).toBeVisible();
    });

    it('with no stretch now and the next one planned, its projects take the timeline on their own', async () => {
      await page(layout, {
        seed: async (w) => (await seed(w), updateSettings(w, { plan_cadence: null, plan_stretch: { last_planned: '2027-01-01', one_offs: [{ start: '2027-01-01', end: '2027-03-31' }] } })),
      });
      const projects = await screen.findByRole('region', { name: 'Projects in the next stretch' });
      expect(within(projects).getByRole('button', { name: /^Bake a sourdough loaf, / })).toBeVisible();
      expect(projects.querySelectorAll('.sttrack .gdia').length).toBeGreaterThan(0);
      expect(projects.querySelector('.staxis')).toHaveTextContent('Jan');
      expect(projects.querySelectorAll('.stnextband')).toHaveLength(0);
    });

    it('with no set cadence, a stretch set by hand ends on its date, and its last week offers the next', async () => {
      const pinned = async (w: Writer) => (await seed(w), updateSettings(w, { plan_cadence: null, plan_stretch: { last_planned: '2026-10-01', one_offs: [{ start: '2026-10-01', end: '2026-12-31' }] } }));
      await page(layout, { seed: pinned });
      const card = await screen.findByRole('region', { name: 'This stretch' });
      expect(card).toHaveTextContent('Ends Thu Dec 31');
      expect(within(card).queryByRole('button')).toBeNull();
      cleanup();
      const t = await page(layout, { seed: pinned, now: '2026-12-26T18:00:00Z' });
      await userEvent.click(await within(await screen.findByRole('region', { name: 'This stretch' })).findByRole('button', { name: 'Plan the next stretch' }));
      expect(t.nav().flow?.area).toBe('plan');
    });

    it('with no set cadence and the last stretch over, says so and offers the next', async () => {
      await page(layout, {
        seed: async (w) => (await seed(w), updateSettings(w, { plan_cadence: null, plan_stretch: { last_planned: '2026-07-01', one_offs: [{ start: '2026-07-01', end: '2026-09-30' }] } })),
      });
      const card = await screen.findByRole('region', { name: 'No stretch now' });
      expect(within(card).getByRole('button', { name: 'Plan the next stretch' })).toBeVisible();
      expect(within(card).queryByRole('button', { name: 'Plan your first stretch' })).toBeNull();
    });
  });

  it('on phone, a project row opens its page on Plan, starting with its tasks', async () => {
    const t = await page('phone');
    await userEvent.click(await screen.findByRole('button', { name: /^Bake a sourdough loaf, 3 tasks\. Overdue/ }));
    expect(t.nav().route).toMatchObject({ area: 'plan', params: { project: 'p1' } });
    // On Plan's own stack, over the Plan page, which Back returns to.
    expect(t.nav().stacks.plan?.map((r) => r.params)).toEqual([{}, { project: 'p1' }]);
    cleanup();
    await page('phone', { params: { project: 'p1' } });
    expect(await screen.findByRole('heading', { level: 1, name: 'Bake a sourdough loaf' })).toBeVisible();
    expect(screen.getAllByRole('heading', { level: 2 })[0]).toHaveAccessibleName(/^Milestone: Make a starter/);
  });

  it('on desktop, a project row opens the project in place, starting with its tasks', async () => {
    await page('desktop');
    const row = await screen.findByRole('button', { name: /^Bake a sourdough loaf, 3 tasks\. Overdue/ });
    expect(row).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(row);
    expect(row).toHaveAttribute('aria-expanded', 'true');
    expect(await screen.findByRole('heading', { level: 2, name: /^Milestone: Make a starter/ })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Feed the starter, 1h' })).toBeVisible();
    // Its own timeline, over all its dates, as on its page.
    expect(screen.getByRole('img', { name: /Whole project, .* Milestone Share a loaf, due Sat May 1\./ })).toBeVisible();
    await userEvent.click(row);
    expect(screen.queryByRole('heading', { level: 2, name: /^Milestone: Make a starter/ })).toBeNull();
  });

});

describe('This week on Plan', () => {
  // Monday Nov 2, 2pm: a planned week with a milestone due Friday. Sourdough aims at 4h: 2h done this morning, an hour
  // missed at 11, and an hour ahead on Wednesday. Stretch got its 15 minutes at 7.
  const week = async (w: Writer) => {
    await seed(w);
    await w.set('project', 'p1', { weekly_aim: 240 });
    await w.create('milestone', { project_id: 'p1', title: 'Bake a test loaf', due: '2026-11-06' }, 'm4');
    await w.create('week_plan', { week_start: '2026-11-02', finished_at: '2026-11-01T20:00:00Z' }, weekPlanId('2026-11-02'));
    const block = (id: string, task_id: string, start: string, end: string) => w.create('time_block', { task_id, start, end, tz: 'America/Chicago' }, id);
    await block('b2', 't1', '2026-11-02T15:00:00.000Z', '2026-11-02T17:00:00.000Z');
    await w.create('block_outcome', { result: 'done', answered_at: '2026-11-02T17:00:00.000Z' }, outcomeId('b2'));
    await block('b3', 't2', '2026-11-02T17:00:00.000Z', '2026-11-02T18:00:00.000Z');
    await block('b4', 't1', '2026-11-04T15:00:00.000Z', '2026-11-04T16:00:00.000Z');
    await w.create('time_block', { practice_id: 'pr1', start: '2026-11-02T13:00:00.000Z', end: '2026-11-02T13:15:00.000Z', tz: 'America/Chicago' }, 'pb1');
    await w.create('block_outcome', { result: 'done', answered_at: '2026-11-02T13:15:00.000Z' }, outcomeId('pb1'));
  };
  const quiet = async (w: Writer) => {
    await seed(w);
    await w.create('milestone', { project_id: 'p1', title: 'Bake a test loaf', due: '2026-11-06' }, 'm4');
    await w.create('milestone', { project_id: 'p1', title: 'Slice it', due: '2026-11-08' }, 'm5');
  };

  describe.each(['desktop', 'phone'] as const)('on %s', (layout) => {
    it("shows the week's column across the timeline, each aim's time this week and each practice's", async () => {
      await page(layout, { seed: week });
      const projects = await screen.findByRole('region', { name: 'Projects in this stretch' });
      expect(within(projects).getByRole('button', { name: /^Bake a sourdough loaf, / })).toHaveAccessibleName(
        'Bake a sourdough loaf, 3 tasks. Overdue. Make a starter, due Sun Oct 25. 2h of 4h this week · 1h more planned. Runs past Dec 31',
      );
      expect(projects).toHaveTextContent('2h of 4h this week · 1h more planned');
      // A project with no aim has no week line.
      expect(within(projects).getByRole('button', { name: /^Train for the race, / }).getAttribute('aria-label')).not.toMatch(/this week/);
      expect(projects.querySelector('.staxis')).toHaveTextContent('This week');
      expect(projects.querySelectorAll('.sttrack .stweek')).toHaveLength(2);
      expect(within(screen.getByRole('region', { name: 'Practices' })).getByRole('button', { name: /^Stretch, / })).toHaveAccessibleName(
        'Stretch, 15m every day, around 7am · 15m of 1h 45m this week',
      );
    });
  });

  it('on phone, a This week row says the week, what is due and what was missed, and opens Today with To schedule', async () => {
    const t = await page('phone', { seed: week });
    const row = await screen.findByRole('button', { name: /^This week, / });
    expect(row).toHaveAccessibleName('This week, Nov 2 to 8, Planned. Due: Bake a test loaf, Fri Nov 6. 1 block to answer. Today, with To schedule');
    expect(row).toHaveTextContent('Nov 2 to 8 · Planned');
    expect(row).toHaveTextContent('Due: Bake a test loaf, Fri Nov 6');
    expect(row).toHaveTextContent('1 block to answer');
    // Under the stretch card, before the projects.
    const card = screen.getByRole('region', { name: 'This stretch' });
    expect(card.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(row.compareDocumentPosition(screen.getByRole('region', { name: 'Projects in this stretch' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await userEvent.click(row);
    expect(t.nav().route).toMatchObject({ area: 'today', params: { open: 'to-schedule' } });
  });

  it('on phone, with nothing missed the row opens Today, and says what is due or that nothing is', async () => {
    const t = await page('phone', { seed: quiet });
    const row = await screen.findByRole('button', { name: /^This week, / });
    expect(row).toHaveAccessibleName('This week, Nov 2 to 8, Not planned. Due: Bake a test loaf, Fri Nov 6, and 1 more. Today');
    await userEvent.click(row);
    expect(t.nav().route).toMatchObject({ area: 'today', params: {} });
    cleanup();
    await page('phone');
    expect(await screen.findByRole('button', { name: /^This week, / })).toHaveAccessibleName('This week, Nov 2 to 8, Not planned. Nothing due. Today');
  });

  it('on desktop, This week is a card beside the stretch, with Open Week and the missed count as its own link', async () => {
    const t = await page('desktop', { seed: week });
    const card = await screen.findByRole('region', { name: 'This week' });
    expect(within(card).getByRole('heading', { level: 2, name: 'This week' })).toBeVisible();
    expect(card.querySelector('.cardhead')).toHaveTextContent('Nov 2 to 8 · Planned');
    expect(card).toHaveTextContent('Due: Bake a test loaf, Fri Nov 6');
    expect(screen.getByRole('region', { name: 'This stretch' }).parentElement).toBe(card.parentElement);
    // The aim's meter: done, then planned, against the aim's tick. Its words are the row's.
    const meter = screen.getByRole('button', { name: /^Bake a sourdough loaf, / }).querySelector('.staim')!;
    expect(meter).toHaveAttribute('aria-hidden', 'true');
    expect(meter.querySelector('.stdone')).not.toBeNull();
    expect(meter.querySelector('.stplanned')).not.toBeNull();
    expect(meter.querySelector('.stmtick')).not.toBeNull();
    await userEvent.click(within(card).getByRole('button', { name: '1 block to answer' }));
    expect(t.nav().route).toMatchObject({ area: 'today', params: { open: 'to-schedule' } });
  });

  it("on desktop, Plan is wide, and each aim's week is a This week column after the timeline", async () => {
    await page('desktop', { seed: week });
    const projects = await screen.findByRole('region', { name: 'Projects in this stretch' });
    expect(projects.closest('.planpage')).toHaveClass('wide');
    const head = [...projects.querySelector('.sthead')!.children];
    // This week heads the shaded column once; the aims column is Aim this week.
    expect(head.map((c) => c.textContent)).toEqual(['Projects', expect.stringContaining('Oct'), 'Aim this week']);
    // Name, timeline, then the week: the aim's meter and its words.
    const cells = [...within(projects).getByRole('button', { name: /^Bake a sourdough loaf, / }).children];
    expect(cells).toHaveLength(3);
    expect(cells[1]).toHaveClass('sttime');
    expect(cells[2]!.querySelector('.staim')).not.toBeNull();
    expect(cells[2]).toHaveTextContent('2h of 4h this week · 1h more planned');
    // A project with no aim leaves its week empty.
    const none = [...within(projects).getByRole('button', { name: /^Train for the race, / }).children];
    expect(none).toHaveLength(3);
    expect(none[2]).toBeEmptyDOMElement();
  });

  it('on desktop, with no aims there is no This week column', async () => {
    await page('desktop');
    const projects = await screen.findByRole('region', { name: 'Projects in this stretch' });
    expect(projects.querySelector('.sthead')!.children).toHaveLength(2);
    expect([...within(projects).getByRole('button', { name: /^Train for the race, / }).children]).toHaveLength(2);
  });

  it('on desktop, Open Week opens Week', async () => {
    const t = await page('desktop', { seed: week });
    await userEvent.click(within(await screen.findByRole('region', { name: 'This week' })).getByRole('button', { name: 'Open Week' }));
    expect(t.nav().route.area).toBe('week');
  });
});

describe('the More line', () => {
  it('says what planning needs next', async () => {
    const t = await renderScreen('settings', { seed });
    expect(await moreLine(t.db, t.clock)).toBe('Next planning: Dec 24');
    t.clock.set('2026-12-26T18:00:00Z');
    expect(await moreLine(t.db, t.clock)).toBe('Time to plan the next stretch');
    writeFlow({ begun: true });
    expect(await moreLine(t.db, t.clock)).toBe('Planning under way');
    writeFlow({ begun: false });
    await transact(t.db, t.clock, (w) => updateSettings(w, { plan_cadence: null }));
    expect(await moreLine(t.db, t.clock)).toBe('Set your planning cadence');
  });

  it('asks for a first plan when never planned', async () => {
    const t = await renderScreen('settings', { seed: unplanned });
    expect(await moreLine(t.db, t.clock)).toBe('Time to plan your first stretch');
  });
});

describe('A first plan', () => {
  describe.each(['desktop', 'phone'] as const)('on %s', (layout) => {
    it('is for this stretch from today, with what was already in it, and only Finish saves its dates', async () => {
      const { t, close } = await flow(layout, 'goals', {
        seed: async (w) => (await unplanned(w), w.set('milestone', 'm3', { due: null, stretch: '2026-10-01' })),
      });
      expect(await screen.findByRole('heading', { level: 1, name: 'Plan your first stretch' })).toBeInTheDocument();
      // A first plan has no stretch behind it to look back on.
      expect(screen.getByRole('heading', { name: 'Step 1 of 5, Goals. Are these still your goals?' })).toBeVisible();
      expect(screen.queryByText(/milestones due in this time/)).toBeNull();
      expect(await screen.findByText('Your first stretch: Nov 2 to Dec 31')).toBeVisible();
      expect(readFlow().begunOn).toBe('2026-11-02');
      await userEvent.click(tab('Projects'));
      expect(await screen.findByRole('button', { name: 'Remove milestone Share a loaf from this plan' })).toBeVisible();
      // Opening it writes nothing, so a device behind on sync can't undo a plan finished on another.
      expect((await getSettings(t.db)).plan_stretch).toEqual({});
      expect((await record(t, 'milestone', 'm3'))?.stretch).toBe('2026-10-01');

      await userEvent.click(tab('Finish'));
      await userEvent.click(finishButton(layout));
      await waitFor(() => expect(close).toHaveBeenCalled());
      expect((await getSettings(t.db)).plan_stretch).toMatchObject({ last_planned: '2026-11-02', one_offs: [{ start: '2026-11-02', end: '2026-12-31' }] });
      expect((await record(t, 'milestone', 'm3'))?.stretch).toBe('2026-11-02');
    });

    it('continued on a later day, still starts the day planning began', async () => {
      writeFlow({ begunOn: '2026-10-30' });
      await flow(layout, 'goals', { seed: unplanned });
      expect(await screen.findByText('Your first stretch: Oct 30 to Dec 31')).toBeVisible();
      cleanup();
      // Begun on the stretch's own first day, it's that whole stretch.
      writeFlow({ begunOn: '2026-10-01' });
      await flow(layout, 'goals', { seed: unplanned });
      expect(await screen.findByText('Your first stretch: Oct 1 to Dec 31')).toBeVisible();
    });

    it('started late, is short, and planning the one after waits until the next day', async () => {
      const { t, close } = await flow(layout, 'finish', { seed: unplanned, now: '2026-12-26T18:00:00Z' });
      expect(await screen.findByRole('heading', { name: 'Step 5 of 5, Finish. Ready for Dec 26 to Dec 31' })).toBeVisible();
      expect(screen.getByText('Next planning: Dec 27.')).toBeVisible();
      await userEvent.click(finishButton(layout));
      await waitFor(() => expect(close).toHaveBeenCalled());
      expect(await moreLine(t.db, t.clock)).toBe('Next planning: Dec 27');
    });

    it('changes its dates with the same control, keeping today in it, and saves them with what was in this stretch', async () => {
      const { t } = await flow(layout, 'goals', {
        seed: async (w) => (await unplanned(w), w.set('milestone', 'm3', { due: null, stretch: '2026-10-01' })),
      });
      await userEvent.click(await screen.findByRole('button', { name: 'Change' }));
      fireEvent.change(screen.getByLabelText('Starts'), { target: { value: '2026-11-10' } });
      if (layout === 'phone') {
        // Its sheet keeps dates typed but not set.
        await userEvent.keyboard('{Escape}');
        expect(screen.getByRole('alert')).toHaveTextContent("These dates aren't set yet. Set them, or Cancel to drop them.");
        await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
        expect(screen.queryByLabelText('Starts')).toBeNull();
        await userEvent.click(screen.getByRole('button', { name: 'Change' }));
        fireEvent.change(screen.getByLabelText('Starts'), { target: { value: '2026-11-10' } });
      }
      await userEvent.click(screen.getByRole('button', { name: 'Set dates' }));
      expect(screen.getByRole('alert')).toHaveTextContent('Start today or earlier.');
      fireEvent.change(screen.getByLabelText('Starts'), { target: { value: '2026-11-02' } });
      fireEvent.change(screen.getByLabelText('Ends'), { target: { value: '2027-03-31' } });
      await userEvent.click(screen.getByRole('button', { name: 'Set dates' }));
      expect(await screen.findByText('Your first stretch: Nov 2 to Mar 31')).toBeVisible();
      expect((await getSettings(t.db)).plan_stretch.one_offs).toEqual([{ start: '2026-11-02', end: '2027-03-31' }]);
      expect((await record(t, 'milestone', 'm3'))?.stretch).toBe('2026-11-02');
    });

    it('plans milestones and pace against it, then saves like any other', async () => {
      const { t, close } = await flow(layout, 'projects', { seed: unplanned });
      expect(await screen.findByRole('heading', { name: 'Step 3 of 5, Projects. What will you reach by Dec 31?' })).toBeVisible();
      // Nothing planned yet: 0h on an empty track, with no status line, and only the pace outline in the key.
      expect(fitBar()).toHaveTextContent(/^Does it fit\? 9 weeks Planned 0h Your pace 17h Your pace$/);
      await userEvent.click(screen.getByRole('button', { name: 'Add milestone Share a loaf to this plan' }));
      expect(await screen.findByText('Added Share a loaf to this plan, by Thu Dec 31.', { selector: ':not(.sr)' })).toBeVisible();
      expect(await record(t, 'milestone', 'm3')).toMatchObject({ due: null, stretch: '2026-11-02' });
      await userEvent.click(tab('Finish'));
      expect(await screen.findByRole('heading', { name: 'Step 5 of 5, Finish. Ready for Nov 2 to Dec 31' })).toBeVisible();
      expect(screen.getByText('Next planning: Dec 24.')).toBeVisible();
      await userEvent.click(finishButton(layout));
      await waitFor(() => expect(close).toHaveBeenCalled());
      expect((await getSettings(t.db)).plan_stretch).toMatchObject({ last_planned: '2026-11-02', one_offs: [{ start: '2026-11-02', end: '2026-12-31' }] });
      expect(await screen.findByText('Planned Nov 2 to Dec 31.')).toBeVisible();
    });

    it("takes a first plan back with its toast's Undo, storing no stretch planned rather than none at all", async () => {
      const { t, close } = await flow(layout, 'projects', { seed: unplanned });
      expect(await screen.findByRole('heading', { name: 'Step 3 of 5, Projects. What will you reach by Dec 31?' })).toBeVisible();
      await userEvent.click(tab('Finish'));
      expect(await screen.findByRole('heading', { name: 'Step 5 of 5, Finish. Ready for Nov 2 to Dec 31' })).toBeVisible();
      await userEvent.click(finishButton(layout));
      await waitFor(() => expect(close).toHaveBeenCalled());
      await userEvent.click(await screen.findByRole('button', { name: 'Undo' }));
      // Stored as an empty stretch, as an older app reads it, not as null.
      await waitFor(async () => expect((await getRecord(t.db, 'settings', 'settings'))?.plan_stretch).toEqual({}));
    });
  });
});

describe('Planning ahead', () => {
  describe.each(['desktop', 'phone'] as const)('on %s', (layout) => {
    it('has five steps, Goals to Finish, each heading saying where it is and each Continue what it means', async () => {
      await flow(layout);
      const steps = await screen.findByRole('tablist', { name: 'Planning steps' });
      const names = within(steps)
        .getAllByRole('tab')
        .map((b) => b.getAttribute('aria-label'));
      expect(names).toEqual(
        layout === 'phone'
          ? ['Goals', 'Practices', 'Projects, 2 overdue', 'Inbox', 'Finish']
          : ['1. Goals', '2. Practices', '3. Projects, 2 overdue', '4. Inbox', '5. Finish'],
      );
      expect(within(steps).getByRole('tab', { name: /Goals/ })).toHaveAttribute('aria-selected', 'true');
      const walk = [
        ['Step 1 of 5, Goals. Are these still your goals?', 'Goals look right'],
        ['Step 2 of 5, Practices. Your practices', 'Practices look right'],
        ['Step 3 of 5, Projects. What will you reach by Mar 31?', 'Continue with 1 milestone'],
        ['Step 4 of 5, Inbox. Give each item a home', 'Continue to Finish'],
      ];
      for (const [heading, label] of walk) {
        await waitFor(() => expect(screen.getByRole('heading', { name: heading })).toHaveFocus());
        await userEvent.click(next(layout, label));
      }
      await waitFor(() => expect(screen.getByRole('heading', { name: 'Step 5 of 5, Finish. Ready for Jan 1 to Mar 31' })).toHaveFocus());
      expect(next(layout, 'Finish and plan the week')).toBeVisible();
      expect(within(steps).getByRole('tab', { name: layout === 'phone' ? 'Projects, done, 2 overdue' : '3. Projects, done, 2 overdue' })).toBeVisible();
      expect(screen.queryByRole('button', { name: 'Edit goals' })).toBeNull();
    });

    it('marks stretch:drawn once it has drawn, each time it opens, for XCUITest to wait on', async () => {
      const mark = performance.mark.bind(performance);
      const drawnAtMark: boolean[] = [];
      const spy = vi.spyOn(performance, 'mark').mockImplementation((name, options) => {
        if (name === 'stretch:drawn') drawnAtMark.push(!!screen.queryByRole('button', { name: 'Save and exit' }));
        return mark(name, options);
      });
      try {
        for (const opened of [1, 2]) {
          await flow(layout);
          await waitFor(() => expect(drawnAtMark).toHaveLength(opened));
          cleanup();
        }
        expect(drawnAtMark).toEqual([true, true]);
        // Cleared before each, so a session that plans often holds one.
        expect(performance.getEntriesByName('stretch:drawn', 'mark')).toHaveLength(1);
      } finally {
        spy.mockRestore();
        performance.clearMarks('stretch:drawn');
      }
    });

    it('marks a step done only once you continue from it, not when you open it', async () => {
      await flow(layout);
      const steps = await screen.findByRole('tablist', { name: 'Planning steps' });
      await userEvent.click(tab('Practices'));
      await userEvent.click(tab('Goals'));
      expect(within(steps).getByRole('tab', { name: /Practices/ })).not.toHaveAccessibleName(/done/);
      await userEvent.click(next(layout, 'Goals look right'));
      expect(within(steps).getByRole('tab', { name: /Goals/ })).toHaveAccessibleName(/^(1\. )?Goals, done$/);
      expect(within(steps).getByRole('tab', { name: /Practices/ })).not.toHaveAccessibleName(/done/);
      expect(readFlow()).toMatchObject({ stepKey: 'practices', step: 1, done: ['goals'] });
    });

    it('puts each goal on a card with what it got this stretch, and a summary of how the stretch is going', async () => {
      await flow(layout, 'goals', { seed: async (w) => (await seed(w), updateSettings(w, { plan_stretch: { last_planned: '2026-10-01', last_note: 'Bake on Sundays' } })) });
      expect(await screen.findByText('Last time you wrote: Bake on Sundays')).toBeVisible();
      expect(await screen.findByText('0 of 1 milestones due in this time were done.')).toBeVisible();
      expect(screen.getByText('2h a week of project time marked done, last week.')).toBeVisible();
      const bread = screen.getByRole('region', { name: 'Learn to bake bread' });
      // The goal is the card's heading, under the step's; its projects are buttons beneath it.
      expect(within(bread).getByRole('heading', { level: 3, name: 'Learn to bake bread' })).toBeVisible();
      expect(within(bread).getByText('2h this stretch')).toBeVisible();
      expect(within(bread).getByRole('button', { name: 'Open project Bake a sourdough loaf' })).toBeVisible();
      // The project's own Overdue pill says it: no line of its own.
      expect(within(bread).queryByText('1 project late')).toBeNull();
      expect(within(bread).getByRole('button', { name: 'Add project to Learn to bake bread' })).toBeVisible();
      expect(within(bread).getByRole('button', { name: 'Add practice to Learn to bake bread' })).toBeVisible();
      expect(within(screen.getByRole('region', { name: 'Paint the house' })).getByText('No practices or projects')).toBeVisible();
      const loose = screen.getByRole('region', { name: 'No goal' });
      expect(within(loose).getByText('Stretch')).toBeVisible();
      expect(next(layout, 'Goals look right')).toBeVisible();
    });

    it('shows each project under a goal as a block with its status, which opens a preview over the step', async () => {
      const { close } = await flow(layout);
      const run = await screen.findByRole('region', { name: 'Run a 10k' });
      // Phone's narrower block has the Goals page's shorter words.
      expect(within(run).getByRole('button', { name: 'Open project Train for the race' })).toHaveAccessibleDescription(
        layout === 'phone' ? 'Past end date Ended 13 days ago, 3h left' : 'Past end date Should have ended 13 days ago; 3h left',
      );
      expect(within(run).getByRole('button', { name: 'Open project Fix the bike' })).toHaveAccessibleDescription(/^Paused/);
      expect(screen.queryByText(/^Projects:/)).toBeNull();

      const block = within(screen.getByRole('region', { name: 'Learn to bake bread' })).getByRole('button', { name: 'Open project Bake a sourdough loaf' });
      await userEvent.click(block);
      const sheet = screen.getByRole('dialog', { name: 'Bake a sourdough loaf' });
      expect(within(sheet).getByRole('heading', { name: 'Bake a sourdough loaf' })).toBeVisible();
      expect(within(sheet).getByText('Goal: Learn to bake bread. Runs Oct 1 to Jun 30.')).toBeVisible();
      // The project's pill, then the same pill on its overdue milestone's timeline row.
      expect(within(sheet).getAllByText('Overdue', { selector: '.pill' })).toHaveLength(2);
      expect(within(sheet).getByText('Make a starter, due Sun Oct 25')).toBeVisible();
      expect(block).toHaveAccessibleDescription('Overdue Make a starter, due Sun Oct 25');
      // The project page's own timeline: progress, then each milestone.
      expect(within(sheet).getByRole('img', { name: /Whole project, .* done, .* left\. Milestone Make a starter, Overdue, due Sun Oct 25\./ })).toBeVisible();

      // Closing comes back to the same block, on the same step, with nothing left.
      await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }));
      expect(screen.queryByRole('dialog')).toBeNull();
      await waitFor(() => expect(block).toHaveFocus());
      await userEvent.keyboard('{Enter}');
      expect(screen.getByRole('dialog', { name: 'Bake a sourdough loaf' })).toBeVisible();
      await userEvent.keyboard('{Escape}');
      expect(screen.queryByRole('dialog')).toBeNull();
      await waitFor(() => expect(block).toHaveFocus());
      expect(screen.getByRole('heading', { name: 'Step 1 of 5, Goals. Are these still your goals?' })).toBeVisible();
      expect(readFlow()).toMatchObject({ stepKey: 'goals' });
      expect(close).not.toHaveBeenCalled();
    });

    it('opens the whole project from its preview, saving planning first, so Continue planning comes back to Goals', async () => {
      writeFlow({ begun: true });
      goToStep('goals');
      const t = await renderApp({ layout, seed, initial: { area: 'plan', params: {} } });
      await userEvent.click(await screen.findByRole('button', { name: 'Keep planning the stretch' }));
      await userEvent.click(await screen.findByRole('button', { name: 'Open project Bake a sourdough loaf' }));
      // Four minutes in planning, which leaving for the project counts, as Save and exit does.
      t.clock.set('2026-11-02T20:04:00.000Z');
      const sheet = screen.getByRole('dialog', { name: 'Bake a sourdough loaf' });
      const open = within(sheet).getByRole('button', { name: 'Open project in Goals' });
      expect(open).toHaveAccessibleDescription('Opening the project saves planning first, as Save and exit does.');
      await userEvent.click(open);
      expect(await screen.findByRole('heading', { level: 1, name: 'Bake a sourdough loaf' })).toBeVisible();
      expect(screen.queryByRole('tablist', { name: 'Planning steps' })).toBeNull();
      expect(await screen.findByText('Saved your planning.')).toBeVisible();
      await waitFor(async () => expect((await getSettings(t.db)).stretch_planning).toMatchObject({ start: '2027-01-01', min: 4 }));

      // Plan is a tab on both, and it's kept as it was left.
      await userEvent.click(within(screen.getByRole('navigation', { name: 'Main' })).getByRole('button', { name: 'Plan' }));
      await userEvent.click(await screen.findByRole('button', { name: 'Keep planning the stretch' }));
      expect(await screen.findByText('Welcome back. You were on Goals.', { selector: ':not(.sr)' })).toBeVisible();
      expect(screen.getByRole('heading', { name: 'Step 1 of 5, Goals. Are these still your goals?' })).toBeVisible();
    });

    it.each([
      ['none was due yet', 'm1', '2026-12-20', 'No milestones were due in this time, but 1 was done early.'],
      ['some were due', 'm2', '2027-01-20', '0 of 1 milestones due in this time were done, and 1 more was done early.'],
    ])('counts a milestone met before its date when %s', async (_, id, due, line) => {
      await flow(layout, 'goals', { seed: async (w) => (await seed(w), w.set('milestone', id, { due, met_at: '2026-10-30T15:00:00.000Z' })) });
      expect(await screen.findByText(line)).toBeVisible();
    });

    it('adds and renames goals, puts one off until after this plan and archives another, each with Undo', async () => {
      const { t } = await flow(layout);
      await userEvent.click(await screen.findByRole('button', { name: 'Add goal' }));
      await userEvent.type(screen.getByRole('textbox', { name: 'Goal name' }), 'Bake for friends{Enter}');
      expect(await screen.findByRole('region', { name: 'Bake for friends' })).toBeVisible();
      expect(undoButton('Added goal Bake for friends.')).toBeVisible();

      await userEvent.click(screen.getByRole('button', { name: 'Rename Learn to bake bread' }));
      const name = screen.getByRole('textbox', { name: /^Goal name, / });
      await userEvent.clear(name);
      await userEvent.type(name, 'Bake good bread{Enter}');
      expect(await screen.findByRole('region', { name: 'Bake good bread' })).toBeVisible();
      await userEvent.click(undoButton('Renamed Learn to bake bread to Bake good bread.'));
      expect(await screen.findByRole('region', { name: 'Learn to bake bread' })).toBeVisible();

      // Only a goal with nothing active under it can wait or go, as on the Goals page.
      expect(screen.queryByRole('button', { name: 'More for Learn to bake bread: Not now, Drop' })).toBeNull();
      await userEvent.click(screen.getByRole('button', { name: 'More for Paint the house: Not now, Drop' }));
      await userEvent.click(within(screen.getByRole('dialog', { name: 'Paint the house' })).getByRole('button', { name: 'Not now, ask again Apr 1' }));
      await waitFor(async () => expect(await getRecord(t.db, 'objective', 'g3')).toMatchObject({ state: 'not_now', not_now_until: '2027-04-01' }));
      expect(screen.queryByRole('region', { name: 'Paint the house' })).toBeNull();
      await userEvent.click(screen.getByRole('button', { name: 'Not now (1)' }));
      await userEvent.click(screen.getByRole('button', { name: 'Restore Paint the house' }));
      expect(await screen.findByRole('region', { name: 'Paint the house' })).toBeVisible();
      expect((await getRecord(t.db, 'objective', 'g3'))?.state).toBe('active');

      await userEvent.click(screen.getByRole('button', { name: 'More for Paint the house: Not now, Drop' }));
      await userEvent.click(within(screen.getByRole('dialog', { name: 'Paint the house' })).getByRole('button', { name: 'Drop' }));
      await waitFor(async () => expect((await getRecord(t.db, 'objective', 'g3'))?.state).toBe('archived'));
      await userEvent.click(undoButton('Dropped Paint the house.'));
      await waitFor(async () => expect((await getRecord(t.db, 'objective', 'g3'))?.state).toBe('active'));
    });

    it('asks what are your goals with none yet, with the field open, and Continue goes on without', async () => {
      const { t } = await flow(layout, 'goals', {
        seed: async (w) => {
          await updateSettings(w, { plan_stretch: { last_planned: '2026-10-01' } });
          await w.create('practice', { title: 'Stretch', target_min: 15, per: 'day', state: 'active' }, 'pr1');
        },
      });
      expect(await screen.findByRole('heading', { name: 'Step 1 of 5, Goals. What are your goals?' })).toBeVisible();
      expect(screen.getByText(/^A goal is something you want for years/)).toBeVisible();
      await userEvent.type(screen.getByRole('textbox', { name: 'Goal name' }), 'Keep fit');
      await userEvent.click(screen.getByRole('button', { name: 'Add goal' }));
      expect(await screen.findByRole('region', { name: 'Keep fit' })).toBeVisible();
      // Linking the loose practice is one change, with Undo.
      await userEvent.click(screen.getByRole('button', { name: 'Give it a goal: Stretch' }));
      await userEvent.click(within(screen.getByRole('dialog', { name: 'Goal for Stretch' })).getByRole('button', { name: 'Keep fit' }));
      await waitFor(async () => expect((await record(t, 'practice', 'pr1'))?.objective_id).toBeTruthy());
      expect(undoButton('Stretch now under Keep fit.')).toBeVisible();
      // Its row has gone, and focus with it, so focus moves on to + New goal.
      await waitFor(() => expect(screen.getByRole('button', { name: 'Add goal' })).toHaveFocus());
      cleanup();
      await flow(layout, 'goals', { seed: (w) => updateSettings(w, { plan_stretch: { last_planned: '2026-10-01' } }) });
      expect(await screen.findByRole('textbox', { name: 'Goal name' })).toBeVisible();
      expect(next(layout, 'Continue without goals')).toBeVisible();
    });

    it('adds a project under a goal from its card, ending with the stretch being planned, with Undo', async () => {
      const { t } = await flow(layout);
      await userEvent.click(await screen.findByRole('button', { name: 'Add project to Run a 10k' }));
      const form = screen.getByRole('form', { name: 'Add project' });
      expect(within(form).getByLabelText('Ends')).toHaveValue('2027-03-31');
      await userEvent.type(within(form).getByRole('textbox', { name: 'Name' }), 'Run a trail');
      await userEvent.click(within(form).getByRole('button', { name: 'Add project' }));
      const undo = await screen.findByRole('button', { name: 'Undo: Added project Run a trail, Nov 2 to Mar 31.' });
      const rows = await t.db.all<{ id: string }>("SELECT id FROM records WHERE type = 'project' AND json_extract(data, '$.title') = 'Run a trail'");
      expect(await record(t, 'project', rows[0]!.id)).toMatchObject({ objective_id: 'g2', end: '2027-03-31' });
      await userEvent.click(undo);
      await waitFor(async () => expect((await record(t, 'project', rows[0]!.id))?.deleted_at).toBeTruthy());
    });

    it('keeps a note on Finish and sets the next stretch dates from the top', async () => {
      const { t } = await flow(layout, 'finish');
      expect(await screen.findByText('Next stretch: Jan 1 to Mar 31')).toBeVisible();
      await userEvent.type(screen.getByRole('textbox', { name: 'Anything to do differently this stretch? (optional)' }), 'Fewer projects');
      await userEvent.click(screen.getByRole('button', { name: 'Change' }));
      fireEvent.change(screen.getByLabelText('Ends'), { target: { value: '2027-02-15' } });
      await userEvent.click(screen.getByRole('button', { name: 'Set dates' }));
      expect(await screen.findByText('Next stretch: Jan 1 to Feb 15')).toBeVisible();
      expect((await getSettings(t.db)).plan_stretch.one_offs).toEqual([{ start: '2027-01-01', end: '2027-02-15' }]);
      await userEvent.click(tab('Goals'));
      await userEvent.click(tab('Finish'));
      expect(await screen.findByRole('textbox', { name: 'Anything to do differently this stretch? (optional)' })).toHaveValue('Fewer projects');
    });

    it('shows each practice as a summary, and Edit opens its fields in place until Save or Cancel', async () => {
      const { t } = await flow(layout, 'practices');
      expect(await screen.findByRole('heading', { name: 'Step 2 of 5, Practices. Your practices' })).toBeVisible();
      expect(screen.getByText('Stretch')).toBeVisible();
      expect(screen.getByText('15m every day, around 7am')).toBeVisible();
      expect(screen.getByText('No goal')).toBeVisible();
      expect(screen.queryByRole('textbox', { name: 'Name' })).toBeNull();

      await userEvent.click(screen.getByRole('button', { name: 'Edit Stretch' }));
      const editor = screen.getByRole('group', { name: 'Edit Stretch' });
      expect(editor).toHaveFocus();
      const name = within(editor).getByRole('textbox', { name: 'Name' });
      await userEvent.clear(name);
      await userEvent.type(name, 'Stretch and breathe');
      await userEvent.selectOptions(within(editor).getByRole('combobox', { name: 'Goal for Stretch' }), 'Run a 10k');
      // Pause acts at once; the fields wait for Save.
      await userEvent.click(within(editor).getByRole('button', { name: 'Pause' }));
      await waitFor(async () => expect((await record(t, 'practice', 'pr1'))?.state).toBe('paused'));
      expect(await record(t, 'practice', 'pr1')).toMatchObject({ title: 'Stretch' });
      expect((await record(t, 'practice', 'pr1'))?.objective_id ?? null).toBeNull();
      await userEvent.click(within(editor).getByRole('button', { name: 'Save' }));

      expect(await screen.findByText('Changed Stretch and breathe.', { selector: ':not(.sr)' })).toBeVisible();
      expect(await record(t, 'practice', 'pr1')).toMatchObject({ title: 'Stretch and breathe', objective_id: 'g2' });
      expect(screen.queryByRole('textbox', { name: 'Name' })).toBeNull();
      expect(screen.getByText('Stretch and breathe')).toBeVisible();
      expect(screen.getByText('Goal: Run a 10k')).toBeVisible();
      expect(screen.getByText('Paused')).toBeVisible();
      await waitFor(() => expect(screen.getByRole('button', { name: 'Edit Stretch and breathe' })).toHaveFocus());

      // Esc closes it with nothing changed; with changes it stays open and says so, and Cancel drops them.
      await userEvent.click(screen.getByRole('button', { name: 'Edit Stretch and breathe' }));
      await userEvent.keyboard('{Escape}');
      expect(screen.queryByRole('group', { name: 'Edit Stretch and breathe' })).toBeNull();
      expect(screen.getByRole('button', { name: 'Edit Stretch and breathe' })).toHaveFocus();
      await userEvent.click(screen.getByRole('button', { name: 'Edit Stretch and breathe' }));
      await userEvent.type(screen.getByRole('textbox', { name: 'Name' }), ' slowly{Escape}');
      expect(screen.getByRole('alert')).toHaveTextContent("Your changes aren't saved.");
      expect(screen.getByRole('button', { name: 'Save' })).toHaveFocus();
      await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(screen.queryByRole('group', { name: 'Edit Stretch and breathe' })).toBeNull();
      await waitFor(() => expect(screen.getByRole('button', { name: 'Edit Stretch and breathe' })).toHaveFocus());
      expect((await record(t, 'practice', 'pr1'))?.title).toBe('Stretch and breathe');

      // The save has its Undo with the rest of planning's changes.
      await userEvent.click(undoButton('Changed Stretch and breathe.'));
      await waitFor(async () => expect((await record(t, 'practice', 'pr1'))?.title).toBe('Stretch'));
      expect((await record(t, 'practice', 'pr1'))?.objective_id ?? null).toBeNull();
    });

    it('with one practice open and changed, Edit on another keeps it open and says so', async () => {
      await flow(layout, 'practices', {
        seed: async (w) => {
          await seed(w);
          await w.create('practice', { title: 'Read', target_min: 20, per: 'day', state: 'active' }, 'pr2');
        },
      });
      await userEvent.click(await screen.findByRole('button', { name: 'Edit Stretch' }));
      await userEvent.type(screen.getByRole('textbox', { name: 'Name' }), ' daily');
      await userEvent.click(screen.getByRole('button', { name: 'Edit Read' }));
      expect(screen.getByRole('group', { name: 'Edit Stretch' })).toBeVisible();
      expect(screen.getByRole('alert')).toHaveTextContent("Your changes aren't saved.");
      await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      await userEvent.click(screen.getByRole('button', { name: 'Edit Read' }));
      expect(screen.getByRole('group', { name: 'Edit Read' })).toHaveFocus();
    });

    it('makes a new goal beside a practice’s goal and links it in one write, with Undo', async () => {
      const { t } = await flow(layout, 'practices');
      await userEvent.click(await screen.findByRole('button', { name: 'Edit Stretch' }));
      const editor = screen.getByRole('group', { name: 'Edit Stretch' });
      await userEvent.click(within(editor).getByRole('button', { name: 'Add goal for Stretch' }));
      await userEvent.type(within(editor).getByRole('textbox', { name: 'Goal name' }), 'Keep fit{Enter}');
      expect(await screen.findByText('Added goal Keep fit and linked Stretch.', { selector: ':not(.sr)' })).toBeVisible();
      const goal = (await record(t, 'practice', 'pr1'))?.objective_id;
      expect(await getRecord(t.db, 'objective', goal!)).toMatchObject({ title: 'Keep fit', state: 'active' });
      expect(within(editor).getByRole('combobox', { name: 'Goal for Stretch' })).toHaveValue(goal);
      await userEvent.click(undoButton('Added goal Keep fit and linked Stretch.'));
      await waitFor(async () => expect((await record(t, 'practice', 'pr1'))?.objective_id).toBeNull());
      expect((await getRecord(t.db, 'objective', goal!))?.deleted_at).toBeTruthy();
    });

    it('a new schedule shows in its summary on Save, and Cancel drops it', async () => {
      const { t } = await flow(layout, 'practices');
      await userEvent.click(await screen.findByRole('button', { name: 'Edit Stretch' }));
      let editor = screen.getByRole('group', { name: 'Edit Stretch' });
      await userEvent.click(within(editor).getByRole('button', { name: 'Weekdays' }));
      fireEvent.change(within(editor).getByLabelText('Usual time'), { target: { value: '18:30' } });
      await userEvent.click(within(editor).getByRole('button', { name: 'Save' }));
      expect(await screen.findByText('15m every weekday, around 6:30pm', { selector: ':not(.sr)' })).toBeVisible();
      expect(await record(t, 'practice', 'pr1')).toMatchObject({ days: [0, 1, 2, 3, 4], preferred_times: [1110] });

      await userEvent.click(screen.getByRole('button', { name: 'Edit Stretch' }));
      editor = screen.getByRole('group', { name: 'Edit Stretch' });
      await userEvent.click(within(editor).getByRole('button', { name: 'Weekends' }));
      await userEvent.click(within(editor).getByRole('button', { name: 'Cancel' }));
      expect(screen.getByText('15m every weekday, around 6:30pm', { selector: ':not(.sr)' })).toBeVisible();
      expect((await record(t, 'practice', 'pr1'))?.days).toEqual([0, 1, 2, 3, 4]);
    });

    it('dropping a practice in its editor takes it off the list, with focus on Add practice', async () => {
      const { t } = await flow(layout, 'practices');
      await userEvent.click(await screen.findByRole('button', { name: 'Edit Stretch' }));
      await userEvent.click(screen.getByRole('button', { name: 'Drop practice' }));
      await waitFor(async () => expect((await record(t, 'practice', 'pr1'))?.state).toBe('ended'));
      expect(await screen.findByText('No practices yet.')).toBeVisible();
      expect(screen.getByRole('button', { name: 'Add practice' })).toHaveFocus();
    });

    it('Add practice closes the form and shows the new practice as a summary, with focus on its Edit', async () => {
      await flow(layout, 'practices');
      const add = await screen.findByRole('button', { name: 'Add practice' });
      await userEvent.click(add);
      expect(screen.getByRole('form', { name: 'Add practice' })).toBeVisible();
      await userEvent.keyboard('{Escape}');
      expect(screen.queryByRole('form', { name: 'Add practice' })).toBeNull();
      expect(add).toHaveFocus();

      await userEvent.click(add);
      const form = screen.getByRole('form', { name: 'Add practice' });
      await userEvent.type(within(form).getByRole('textbox', { name: 'Name' }), 'Read about baking');
      await userEvent.click(within(form).getByRole('button', { name: 'Add practice' }));
      await waitFor(() => expect(screen.queryByRole('form', { name: 'Add practice' })).toBeNull());
      expect(await screen.findByText('Read about baking')).toBeVisible();
      expect(screen.getByText('30m every day, around 7am')).toBeVisible();
      expect(screen.queryByRole('textbox', { name: 'Name' })).toBeNull();
      await waitFor(() => expect(screen.getByRole('button', { name: 'Edit Read about baking' })).toHaveFocus());
      expect(undoButton('Added practice Read about baking. Placed 6 sessions at their set times.')).toBeVisible();
    });

    it('shows every project on one timeline, with what is overdue first', async () => {
      await flow(layout, 'projects');
      expect(await screen.findByRole('heading', { name: 'Step 3 of 5, Projects. What will you reach by Mar 31?' })).toBeVisible();
      expect(fitBar()).toHaveTextContent('Does it fit? 13 weeks Fits, with about 24h to spare. Planned 2h Your pace 26h');
      const overdue = screen.getByRole('region', { name: 'Overdue (2)' });
      expect(within(overdue).getByRole('heading', { name: 'Overdue (2)' })).toBeVisible();
      expect(within(overdue).getByText('Ended Tue Oct 20 · 3h left')).toBeVisible();
      expect(within(overdue).getByText('Past end date', { selector: '.pill' })).toBeVisible();
      expect(within(overdue).getByText('Bake a sourdough loaf · Due Sun Oct 25')).toBeVisible();
      expect(within(overdue).getByText('Overdue', { selector: '.pill' })).toBeVisible();
      expect(screen.queryByRole('region', { name: 'Needs a call' })).toBeNull();
      const projects = screen.getByRole('region', { name: 'Projects in this plan' });
      expect(within(projects).getByRole('button', { name: 'Bake a sourdough loaf: Pause, Mark done, Drop' })).toBeVisible();
      expect(within(projects).queryByRole('button', { name: 'Train for the race: Pause, Mark done, Drop' })).toBeNull();
      expect(within(projects).getByRole('button', { name: 'Remove milestone First loaf from this plan' })).toHaveAttribute('aria-pressed', 'true');
      expect(within(projects).getByRole('button', { name: 'Add milestone Share a loaf to this plan' })).toHaveAttribute('aria-pressed', 'false');
      expect(within(projects).getByRole('button', { name: 'Milestone: First loaf, Wed Jan 20, in this plan. Update date' })).toBeVisible();
      expect(within(projects).getByRole('button', { name: 'Paused or starting later (1)' })).toHaveAttribute('aria-expanded', 'false');
      // The key names only the marks the rows draw: here Overdue is hollow, since Make a starter isn't in this plan.
      const key = projects.querySelector('.timekey')!;
      expect([...key.children].map((s) => s.textContent)).toEqual(['In this plan', 'Not in this plan', 'Overdue', 'Project end', 'Today']);
      expect([...key.querySelectorAll('.msdia')].map((d) => d.className.replace('msdia', '').trim())).toEqual(['on', '', 'late', 'done']);
      expect(within(projects).getByRole('button', { name: 'Goal for Bake a sourdough loaf: Learn to bake bread. Change' })).toBeVisible();
      expect(next(layout, 'Continue with 1 milestone')).toBeVisible();
      const oneOffs = screen.getByRole('region', { name: 'One offs in this plan' });
      expect(within(oneOffs).getByRole('button', { name: 'One off: Clean the windows, Jan 10. Update date' })).toBeVisible();
      expect(within(oneOffs).getByRole('button', { name: 'No date yet (1)' })).toBeVisible();
    });

    it("changes a project's goal from the timeline, or makes a new goal for it, each with Undo", async () => {
      const { t } = await flow(layout, 'projects');
      await userEvent.click(await screen.findByRole('button', { name: 'Goal for Bake a sourdough loaf: Learn to bake bread. Change' }));
      let picker = screen.getByRole('dialog', { name: 'Goal for Bake a sourdough loaf' });
      expect(within(picker).getByRole('button', { name: 'Learn to bake bread' })).toHaveAttribute('aria-pressed', 'true');
      await userEvent.click(within(picker).getByRole('button', { name: 'No goal' }));
      await waitFor(async () => expect((await record(t, 'project', 'p1'))?.objective_id).toBeNull());
      expect(await screen.findByRole('button', { name: 'Goal for Bake a sourdough loaf: No goal. Change' })).toBeVisible();
      await userEvent.click(undoButton('Bake a sourdough loaf has no goal now.'));
      await waitFor(async () => expect((await record(t, 'project', 'p1'))?.objective_id).toBe('g1'));

      await userEvent.click(await screen.findByRole('button', { name: 'Goal for Bake a sourdough loaf: Learn to bake bread. Change' }));
      picker = screen.getByRole('dialog', { name: 'Goal for Bake a sourdough loaf' });
      await userEvent.click(within(picker).getByRole('button', { name: 'Add goal' }));
      await userEvent.type(within(picker).getByRole('textbox', { name: 'Goal name' }), 'Feed friends');
      await userEvent.click(within(picker).getByRole('button', { name: 'Add and link' }));
      expect(await screen.findByRole('button', { name: 'Goal for Bake a sourdough loaf: Feed friends. Change' })).toBeVisible();
      await userEvent.click(undoButton('Added goal Feed friends and linked Bake a sourdough loaf.'));
      await waitFor(async () => expect((await record(t, 'project', 'p1'))?.objective_id).toBe('g1'));
    });

    it('adds a project at the end of the list, ending with the stretch being planned', async () => {
      const { t } = await flow(layout, 'projects');
      await userEvent.click(await screen.findByRole('button', { name: 'Add project' }));
      const form = screen.getByRole('form', { name: 'Add project' });
      expect(within(form).getByLabelText('Ends')).toHaveValue('2027-03-31');
      await userEvent.type(within(form).getByRole('textbox', { name: 'Name' }), 'Bake rye');
      await userEvent.click(within(form).getByRole('button', { name: 'Add project' }));
      expect(await screen.findByRole('button', { name: 'Bake rye: Pause, Mark done, Drop' })).toBeVisible();
      expect(screen.getByRole('button', { name: 'Goal for Bake rye: No goal. Change' })).toBeVisible();
      expect(undoButton('Added project Bake rye, Nov 2 to Mar 31.')).toBeVisible();
      const rows = await t.db.all<{ id: string }>("SELECT id FROM records WHERE type = 'project' AND json_extract(data, '$.title') = 'Bake rye'");
      expect(await record(t, 'project', rows[0]!.id)).toMatchObject({ start: '2026-11-02', end: '2027-03-31', objective_id: null });
    });

    it("a one off's name opens the task's popup, dated or not", async () => {
      await flow(layout, 'projects');
      const oneOffs = await screen.findByRole('region', { name: 'One offs in this plan' });
      await userEvent.click(within(oneOffs).getByRole('button', { name: 'Clean the windows' }));
      const popup = await screen.findByRole('dialog', { name: 'Clean the windows' });
      expect(within(popup).getByRole('button', { name: 'Delete task' })).toBeVisible();
      await userEvent.click(within(popup).getByRole('button', { name: 'Cancel' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      await userEvent.click(within(oneOffs).getByRole('button', { name: 'No date yet (1)' }));
      await userEvent.click(within(oneOffs).getByRole('button', { name: 'Fix the gate' }));
      expect(within(await screen.findByRole('dialog', { name: 'Fix the gate' })).getByRole('button', { name: 'Delete task' })).toBeVisible();
    });

    it("changes a one off's date in place, refusing an end before its start, with Undo", async () => {
      const { t } = await flow(layout, 'projects');
      const oneOffs = await screen.findByRole('region', { name: 'One offs in this plan' });
      const date = within(oneOffs).getByRole('button', { name: 'Update date for Clean the windows, Jan 10' });
      await userEvent.click(date);
      expect(screen.getByLabelText('Date')).toHaveValue('2027-01-10');
      await userEvent.keyboard('{Escape}');
      expect(screen.queryByRole('form', { name: 'Dates for Clean the windows' })).toBeNull();
      await waitFor(() => expect(date).toHaveFocus());

      await userEvent.click(date);
      const form = screen.getByRole('form', { name: 'Dates for Clean the windows' });
      fireEvent.change(within(form).getByLabelText('Date'), { target: { value: '2027-01-12' } });
      await userEvent.click(within(form).getByRole('button', { name: 'Add end date' }));
      fireEvent.change(within(form).getByLabelText('End date'), { target: { value: '2027-01-11' } });
      await userEvent.click(within(form).getByRole('button', { name: 'Set date' }));
      expect(within(form).getByRole('alert')).toHaveTextContent('The end date is before the start date.');
      fireEvent.change(within(form).getByLabelText('End date'), { target: { value: '2027-01-14' } });
      await userEvent.click(within(form).getByRole('button', { name: 'Set date' }));
      expect(await screen.findByText('Moved Clean the windows to Jan 12 to Jan 14.', { selector: ':not(.sr)' })).toBeVisible();
      expect((await record(t, 'task', 'o1'))?.schedule).toEqual({ type: 'once', from: '2027-01-12', to: '2027-01-14' });
      await userEvent.click(undoButton('Moved Clean the windows to Jan 12 to Jan 14.'));
      await waitFor(async () => expect((await record(t, 'task', 'o1'))?.schedule).toMatchObject({ type: 'once', from: '2027-01-10' }));
    });

    it('a one off given its first date leaves focus on the next with no date, then on the One offs heading', async () => {
      await flow(layout, 'projects', {
        seed: async (w) => {
          await seed(w);
          await w.create('task', { kind: 'one_off', title: 'Tidy the shed', schedule: { type: 'once' } }, 'o3');
        },
      });
      const oneOffs = await screen.findByRole('region', { name: 'One offs in this plan' });
      await userEvent.click(within(oneOffs).getByRole('button', { name: 'No date yet (2)' }));
      const date = async (title: string, day: string) => {
        await userEvent.click(within(oneOffs).getByRole('button', { name: `Add date for ${title}` }));
        fireEvent.change(screen.getByLabelText('Date'), { target: { value: day } });
        await userEvent.click(screen.getByRole('button', { name: 'Set date' }));
        await waitFor(() => expect(within(oneOffs).queryByRole('button', { name: `Add date for ${title}` })).toBeNull());
      };
      // The row that had focus goes each time: focus moves to the next with no date, then, with none left, to the list.
      await date('Fix the gate', '2027-02-01');
      await waitFor(() => expect(within(oneOffs).getByRole('button', { name: 'Add date for Tidy the shed' })).toHaveFocus());
      await date('Tidy the shed', '2027-02-02');
      await waitFor(() => expect(within(oneOffs).getByRole('heading', { name: 'One offs' })).toHaveFocus());
    });

    it('adds and takes out milestones by name, each with Undo, newest first', async () => {
      const { t } = await flow(layout, 'projects');
      await userEvent.click(await screen.findByRole('button', { name: 'Add milestone Share a loaf to this plan' }));
      expect(await screen.findByText('Added Share a loaf to this plan, by Wed Mar 31.', { selector: ':not(.sr)' })).toBeVisible();
      expect(await record(t, 'milestone', 'm3')).toMatchObject({ due: null, stretch: '2027-01-01' });
      expect(next(layout, 'Continue with 2 milestones')).toBeVisible();

      await userEvent.click(screen.getByRole('button', { name: 'Remove milestone First loaf from this plan' }));
      expect(await screen.findByText('Removed First loaf from this plan and cleared its date.', { selector: ':not(.sr)' })).toBeVisible();
      expect(await record(t, 'milestone', 'm2')).toMatchObject({ due: null, stretch: null });

      await userEvent.click(undoButton('Removed First loaf from this plan and cleared its date.'));
      await waitFor(async () => expect((await record(t, 'milestone', 'm2'))?.due).toBe('2027-01-20'));
      await userEvent.click(await screen.findByRole('button', { name: 'Undo: Added Share a loaf to this plan, by Wed Mar 31.' }));
      await waitFor(async () => expect(await record(t, 'milestone', 'm3')).toMatchObject({ due: '2027-05-01', stretch: null }));
      expect(screen.queryByRole('button', { name: /^Undo/ })).toBeNull();
    });

    it('types a date, refusing a past one, and keeps Done last', async () => {
      const { t } = await flow(layout, 'projects');
      await userEvent.click(await screen.findByRole('button', { name: 'Update date: First loaf, Wed Jan 20' }));
      let form = screen.getByRole('form', { name: 'Date for First loaf' });
      // A date typed but not set stays on Esc, and Cancel drops it.
      fireEvent.change(within(form).getByLabelText('Date for First loaf'), { target: { value: '2027-02-01' } });
      within(form).getByLabelText('Date for First loaf').focus();
      await userEvent.keyboard('{Escape}');
      expect(within(form).getByRole('alert')).toHaveTextContent("This date isn't set yet.");
      await userEvent.click(within(form).getByRole('button', { name: 'Cancel' }));
      expect(screen.queryByRole('form', { name: 'Date for First loaf' })).toBeNull();
      expect((await record(t, 'milestone', 'm2'))?.due).toBe('2027-01-20');
      await userEvent.click(screen.getByRole('button', { name: 'Update date: First loaf, Wed Jan 20' }));
      form = screen.getByRole('form', { name: 'Date for First loaf' });
      fireEvent.change(within(form).getByLabelText('Date for First loaf'), { target: { value: '2026-10-01' } });
      await userEvent.click(within(form).getByRole('button', { name: 'Set date' }));
      expect(within(form).getByRole('alert')).toHaveTextContent('Pick today or a later date.');
      fireEvent.change(within(form).getByLabelText('Date for First loaf'), { target: { value: '2027-03-10' } });
      await userEvent.click(within(form).getByRole('button', { name: 'Set date' }));
      expect(await screen.findByText('First loaf, Wed Mar 10.', { selector: ':not(.sr)' })).toBeVisible();
      expect((await record(t, 'milestone', 'm2'))?.due).toBe('2027-03-10');

      await userEvent.click(screen.getByRole('button', { name: 'Project end, not in this plan. Update end date' }));
      const done = screen.getByRole('form', { name: 'Project end' });
      fireEvent.change(within(done).getByLabelText('Project end'), { target: { value: '2027-04-01' } });
      await userEvent.click(within(done).getByRole('button', { name: 'Set date' }));
      expect(within(done).getByRole('alert')).toHaveTextContent('Project end stays last. Pick May 1 or later.');
      fireEvent.change(within(done).getByLabelText('Project end'), { target: { value: '2027-07-15' } });
      await userEvent.click(within(done).getByRole('button', { name: 'Set date' }));
      expect(await screen.findByText('Bake a sourdough loaf ends Jul 15.', { selector: ':not(.sr)' })).toBeVisible();
      expect((await record(t, 'project', 'p1'))?.end).toBe('2027-07-15');
    });

    it('keeps each milestone in its place as it goes in and out of the plan, and moves it only for a date you change', async () => {
      const { t } = await flow(layout, 'projects');
      await screen.findByRole('heading', { name: 'Step 3 of 5, Projects. What will you reach by Mar 31?' });
      const order = ['Make a starter', 'First loaf', 'Share a loaf', 'Project end'];
      expect(planLine()).toEqual(order);
      // Out of the plan, First loaf's date is cleared, so by date it would sort after Share a loaf.
      await userEvent.click(screen.getByRole('button', { name: 'Remove milestone First loaf from this plan' }));
      await screen.findByRole('button', { name: 'Add milestone First loaf to this plan' });
      expect(planLine()).toEqual(order);
      // In the plan by Mar 31, Share a loaf would sort before First loaf.
      await userEvent.click(screen.getByRole('button', { name: 'Add milestone Share a loaf to this plan' }));
      await screen.findByRole('button', { name: 'Remove milestone Share a loaf from this plan' });
      expect(planLine()).toEqual(order);
      // Undo puts each back as it was, in the same place.
      await userEvent.click(undoButton('Added Share a loaf to this plan, by Wed Mar 31.'));
      await waitFor(async () => expect((await record(t, 'milestone', 'm3'))?.due).toBe('2027-05-01'));
      expect(planLine()).toEqual(order);
      await userEvent.click(undoButton('Removed First loaf from this plan and cleared its date.'));
      await waitFor(async () => expect((await record(t, 'milestone', 'm2'))?.due).toBe('2027-01-20'));
      expect(planLine()).toEqual(order);

      // A date you type moves it, and Undo moves it back.
      await userEvent.click(screen.getByRole('button', { name: 'Update date: Share a loaf, Sat May 1' }));
      const form = screen.getByRole('form', { name: 'Date for Share a loaf' });
      fireEvent.change(within(form).getByLabelText('Date for Share a loaf'), { target: { value: '2027-01-05' } });
      await userEvent.click(within(form).getByRole('button', { name: 'Set date' }));
      expect(await screen.findByText('Added Share a loaf to this plan, Tue Jan 5.', { selector: ':not(.sr)' })).toBeVisible();
      expect(planLine()).toEqual(['Make a starter', 'Share a loaf', 'First loaf', 'Project end']);
      await userEvent.click(undoButton('Added Share a loaf to this plan, Tue Jan 5.'));
      await waitFor(() => expect(planLine()).toEqual(order));

      // One that arrives from another device joins at its date's place.
      await t.write((w) => w.create('milestone', { project_id: 'p1', title: 'Proof the dough', due: '2027-02-10' }, 'm5'));
      await waitFor(() => expect(planLine()).toEqual(['Make a starter', 'First loaf', 'Proof the dough', 'Share a loaf', 'Project end']));
    });

    it('adds a milestone by name, in the plan by its end', async () => {
      const { t } = await flow(layout, 'projects');
      await userEvent.click(await screen.findByRole('button', { name: 'Add milestone to Bake a sourdough loaf' }));
      await userEvent.type(screen.getByRole('textbox', { name: 'Milestone name' }), 'Bake for friends{Enter}');
      expect(await screen.findByText('Added Bake for friends to this plan, by Wed Mar 31.', { selector: ':not(.sr)' })).toBeVisible();
      const rows = await t.db.all<{ id: string }>("SELECT id FROM milestone WHERE title = 'Bake for friends'");
      expect(await record(t, 'milestone', rows[0]!.id)).toMatchObject({ stretch: '2027-01-01', added_on: '2026-11-02' });
      await userEvent.click(undoButton('Added Bake for friends to this plan, by Wed Mar 31.'));
      await waitFor(async () => expect((await record(t, 'milestone', rows[0]!.id))?.deleted_at).toBeTruthy());
    });

    it('answers an overdue milestone: Mark done, Update date with a date in this stretch, or Drop, each with Undo', async () => {
      const { t } = await flow(layout, 'projects');
      const overdue = await screen.findByRole('region', { name: 'Overdue (2)' });
      expect(within(overdue).queryByRole('button', { name: /^Bring in/ })).toBeNull();

      await userEvent.click(within(overdue).getByRole('button', { name: 'Mark done: Make a starter' }));
      await waitFor(async () => expect((await record(t, 'milestone', 'm1'))?.met_at).toBeTruthy());
      expect((await record(t, 'task', 't1'))?.done_at).toBeTruthy();
      expect(await screen.findByRole('region', { name: 'Overdue (1)' })).toBeVisible();
      await userEvent.click(undoButton('Marked Make a starter done.'));
      await waitFor(async () => expect((await record(t, 'milestone', 'm1'))?.met_at).toBeNull());
      expect((await record(t, 'task', 't1'))?.done_at).toBeNull();

      await userEvent.click(await screen.findByRole('button', { name: 'Update date: Make a starter' }));
      const form = screen.getByRole('form', { name: 'Date for Make a starter' });
      const field = within(form).getByLabelText('Date for Make a starter');
      expect(field).toHaveValue('2027-03-31');
      fireEvent.change(field, { target: { value: '2027-04-10' } });
      await userEvent.click(within(form).getByRole('button', { name: 'Set date' }));
      expect(within(form).getByRole('alert')).toHaveTextContent('Pick a date from Jan 1 to Mar 31.');
      fireEvent.change(field, { target: { value: '2027-02-14' } });
      await userEvent.click(within(form).getByRole('button', { name: 'Set date' }));
      await waitFor(async () => expect(await record(t, 'milestone', 'm1')).toMatchObject({ due: '2027-02-14' }));
      expect(screen.getByRole('button', { name: 'Remove milestone Make a starter from this plan' })).toHaveAttribute('aria-pressed', 'true');
      await userEvent.click(undoButton('Kept Make a starter in this plan, Sun Feb 14.'));
      await waitFor(async () => expect((await record(t, 'milestone', 'm1'))?.due).toBe('2026-10-25'));

      await userEvent.click(await screen.findByRole('button', { name: 'Drop Make a starter' }));
      expect(await screen.findByText('Dropped Make a starter.', { selector: ':not(.sr)' })).toBeVisible();
      expect((await record(t, 'task', 't1'))?.milestone_id).toBe('m2');
      await userEvent.click(undoButton('Dropped Make a starter.'));
      await waitFor(async () => expect((await record(t, 'task', 't1'))?.milestone_id).toBe('m1'));
    });

    it('extends a project past its end to the end of this plan, with Undo', async () => {
      const { t } = await flow(layout, 'projects');
      const overdue = await screen.findByRole('region', { name: 'Overdue (2)' });
      const extend = within(overdue).getByRole('button', { name: 'Extend to Mar 31: Train for the race' });
      expect(extend).toHaveTextContent(/^Extend to Mar 31$/);
      await userEvent.click(extend);
      expect(await screen.findByText('Extended Train for the race to Mar 31.', { selector: ':not(.sr)' })).toBeVisible();
      expect((await record(t, 'project', 'p2'))?.end).toBe('2027-03-31');
      const left = await screen.findByRole('region', { name: 'Overdue (1)' });
      expect(within(left).queryByText('Train for the race')).toBeNull();
      // Its row went with the button pressed, so focus lands on the next one's first answer.
      await waitFor(() => expect(within(left).getByRole('button', { name: 'Mark done: Make a starter' })).toHaveFocus());
      await userEvent.click(undoButton('Extended Train for the race to Mar 31.'));
      await waitFor(async () => expect((await record(t, 'project', 'p2'))?.end).toBe('2026-10-20'));
      expect(await screen.findByRole('region', { name: 'Overdue (2)' })).toBeVisible();
    });

    it('lands focus on the next answer as each overdue row goes, then on the project once none are left', async () => {
      await flow(layout, 'projects');
      const overdue = await screen.findByRole('region', { name: 'Overdue (2)' });
      await userEvent.click(within(overdue).getByRole('button', { name: 'Drop Make a starter' }));
      // The one before it, when it was the last.
      const left = await screen.findByRole('region', { name: 'Overdue (1)' });
      await waitFor(() => expect(within(left).getByRole('button', { name: 'Extend to Mar 31: Train for the race' })).toHaveFocus());
      await userEvent.click(within(left).getByRole('button', { name: 'Extend to Mar 31: Train for the race' }));
      await waitFor(() => expect(screen.queryByRole('region', { name: /^Overdue/ })).toBeNull());
      // With Overdue gone, on the project it extended, now with the others.
      const projects = screen.getByRole('region', { name: 'Projects in this plan' });
      await waitFor(() => expect(within(projects).getByRole('button', { name: 'Train for the race: Pause, Mark done, Drop' })).toHaveFocus());
    });

    it('says what to change when a milestone dated past the end of this plan stops Extend', async () => {
      // Only edits on two devices that crossed in sync can leave a milestone dated past its project's end.
      const { t } = await flow(layout, 'projects', { seed: async (w) => (await seed(w), w.create('milestone', { project_id: 'p2', title: 'Race day', due: '2027-05-01' }, 'm9')) });
      const overdue = await screen.findByRole('region', { name: 'Overdue (2)' });
      await userEvent.click(within(overdue).getByRole('button', { name: 'Extend to Mar 31: Train for the race' }));
      expect(await screen.findByText("Couldn't extend Train for the race to Mar 31: a milestone is due May 1.")).toBeVisible();
      expect((await record(t, 'project', 'p2'))?.end).toBe('2026-10-20');
    });

    it('answers a project past its end, marked as a project: Drop project, and Mark project done after asking where its task goes', async () => {
      const { t } = await flow(layout, 'projects');
      const overdue = await screen.findByRole('region', { name: 'Overdue (2)' });
      // Dropping a project is red; marking it done and dropping a milestone aren't.
      const finish = within(overdue).getByRole('button', { name: 'Mark project done: Train for the race' });
      expect(finish).toHaveTextContent(/^Mark project done$/);
      expect(finish).not.toHaveClass('danger');
      expect(within(overdue).getByRole('button', { name: 'Drop project: Train for the race' })).toHaveClass('danger');
      expect(within(overdue).getByText('Train for the race').parentElement!.querySelector('.kindmark')).toHaveAttribute('aria-hidden', 'true');
      expect(within(overdue).getByText('Make a starter').parentElement!.querySelector('.kindmark')).toBeNull();
      expect(within(overdue).getByRole('button', { name: 'Drop Make a starter' })).not.toHaveClass('danger');
      await userEvent.click(finish);
      expect((await record(t, 'project', 'p2'))?.state).toBe('active');
      // Its open task has no place yet, so Yes asks where it goes, and Drop task drops it as before.
      const dialog = screen.getByRole('dialog', { name: 'Mark Train for the race done?' });
      expect(within(dialog).getByRole('button', { name: 'Yes, mark done' })).toHaveClass('pri');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Yes, mark done' }));
      expect(within(dialog).getByRole('heading', { name: 'Where does this task go?' })).toHaveFocus();
      await userEvent.click(within(dialog).getByRole('button', { name: 'Drop task' }));
      const said = 'Marked Train for the race done and dropped 1 task.';
      expect(await screen.findByText(said, { selector: ':not(.sr)' })).toBeVisible();
      expect(await record(t, 'project', 'p2')).toMatchObject({ state: 'finished' });
      expect((await record(t, 'task', 't4'))?.cancelled_at).toBeTruthy();
      await userEvent.click(undoButton(said));
      await waitFor(async () => expect((await record(t, 'project', 'p2'))?.state).toBe('active'));
      expect((await record(t, 'task', 't4'))?.cancelled_at).toBeNull();
    });

    it('Mark done and Drop on a project with open tasks open the close dialog, and Cancel or Esc go back to what asked', async () => {
      await flow(layout, 'projects');
      const opener = await screen.findByRole('button', { name: 'Bake a sourdough loaf: Pause, Mark done, Drop' });
      await userEvent.click(opener);
      within(screen.getByRole('dialog', { name: 'Bake a sourdough loaf' })).getByRole('button', { name: 'Mark done' }).focus();
      await userEvent.keyboard('{Enter}');
      // The dialog takes the menu's place.
      expect(screen.queryByRole('dialog', { name: 'Bake a sourdough loaf' })).toBeNull();
      const dialog = screen.getByRole('dialog', { name: 'Mark Bake a sourdough loaf done?' });
      expect(within(dialog).getByRole('heading', { name: 'Mark Bake a sourdough loaf done?' })).toHaveFocus();
      expect(within(dialog).getByRole('button', { name: 'All 3 tasks, Choose' })).toBeVisible();
      await userEvent.keyboard('{Escape}');
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(opener).toHaveFocus();
      await userEvent.click(opener);
      await userEvent.click(within(screen.getByRole('dialog', { name: 'Bake a sourdough loaf' })).getByRole('button', { name: 'Drop' }));
      await userEvent.click(within(screen.getByRole('dialog', { name: 'Drop Bake a sourdough loaf?' })).getByRole('button', { name: 'Cancel' }));
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(opener).toHaveFocus();

      const overdue = screen.getByRole('region', { name: 'Overdue (2)' });
      await userEvent.click(within(overdue).getByRole('button', { name: 'Mark project done: Train for the race' }));
      await userEvent.click(within(screen.getByRole('dialog', { name: 'Mark Train for the race done?' })).getByRole('button', { name: 'Cancel' }));
      expect(within(overdue).getByRole('button', { name: 'Mark project done: Train for the race' })).toHaveFocus();
    });

    it('Mark done on a project with no open tasks asks in place, with focus in the question, and Esc goes back to the button', async () => {
      await flow(layout, 'projects', { seed: async (w) => (await seed(w), w.set('task', 't4', { done_at: '2026-10-30T15:00:00Z' })) });
      const overdue = await screen.findByRole('region', { name: 'Overdue (2)' });
      await userEvent.click(within(overdue).getByRole('button', { name: 'Mark project done: Train for the race' }));
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(within(within(overdue).getByRole('alert')).getByRole('button', { name: 'Cancel' })).toHaveFocus();
      await userEvent.click(within(within(overdue).getByRole('alert')).getByRole('button', { name: 'Cancel' }));
      expect(within(overdue).getByRole('button', { name: 'Mark project done: Train for the race' })).toHaveFocus();
    });

    it('a project’s start date waits for Save, with Undo; with a change, Esc keeps it open and Cancel drops it', async () => {
      const { t } = await flow(layout, 'projects');
      const opener = await screen.findByRole('button', { name: 'Bake a sourdough loaf: Pause, Mark done, Drop' });
      await userEvent.click(opener);
      let menu = screen.getByRole('dialog', { name: 'Bake a sourdough loaf' });
      fireEvent.change(within(menu).getByLabelText('Start date'), { target: { value: '2026-10-05' } });
      expect((await record(t, 'project', 'p1'))?.start).toBe('2026-10-01');
      await userEvent.keyboard('{Escape}');
      expect(within(menu).getByRole('alert')).toHaveTextContent("Your changes aren't saved.");
      expect(within(menu).getByRole('button', { name: 'Save' })).toHaveFocus();
      await userEvent.click(within(menu).getByRole('button', { name: 'Cancel' }));
      expect(screen.queryByRole('dialog')).toBeNull();
      expect((await record(t, 'project', 'p1'))?.start).toBe('2026-10-01');

      await userEvent.click(opener);
      menu = screen.getByRole('dialog', { name: 'Bake a sourdough loaf' });
      expect(within(menu).getByLabelText('Start date')).toHaveValue('2026-10-01');
      fireEvent.change(within(menu).getByLabelText('Start date'), { target: { value: '2026-10-05' } });
      await userEvent.click(within(menu).getByRole('button', { name: 'Save' }));
      expect(await screen.findByText('Moved the start of Bake a sourdough loaf to Oct 5.', { selector: ':not(.sr)' })).toBeVisible();
      expect(screen.queryByRole('dialog')).toBeNull();
      expect((await record(t, 'project', 'p1'))?.start).toBe('2026-10-05');
      await userEvent.click(undoButton('Moved the start of Bake a sourdough loaf to Oct 5.'));
      await waitFor(async () => expect((await record(t, 'project', 'p1'))?.start).toBe('2026-10-01'));
    });

    it('pauses a project from its title, which moves it to the later group', async () => {
      const { t } = await flow(layout, 'projects');
      await userEvent.click(await screen.findByRole('button', { name: 'Bake a sourdough loaf: Pause, Mark done, Drop' }));
      const menu = screen.getByRole('dialog', { name: 'Bake a sourdough loaf' });
      expect(within(menu).getByRole('button', { name: 'Mark done' })).not.toHaveClass('danger');
      expect(within(menu).getByRole('button', { name: 'Drop' })).toHaveClass('danger');
      await userEvent.click(within(menu).getByRole('button', { name: 'Pause' }));
      expect(await screen.findByText('Paused Bake a sourdough loaf.', { selector: ':not(.sr)' })).toBeVisible();
      expect((await record(t, 'project', 'p1'))?.state).toBe('paused');
      expect(screen.getByRole('button', { name: 'Paused or starting later (2)' })).toBeVisible();
      expect(next(layout, 'Continue with no milestones')).toBeVisible();
      await userEvent.click(undoButton('Paused Bake a sourdough loaf.'));
      await waitFor(async () => expect((await record(t, 'project', 'p1'))?.state).toBe('active'));
    });

    it('keeps Does it fit in view on every step but Finish, as the plan changes', async () => {
      const { t } = await flow(layout, 'goals', { seed: withInbox });
      await screen.findByRole('tablist', { name: 'Planning steps' });
      for (const step of ['Goals', 'Practices', 'Projects', 'Inbox']) {
        await userEvent.click(tab(step));
        // How long the stretch is, and how it stands, come before the bars, as they're drawn.
        expect(fitBar()).toHaveTextContent('Does it fit? 13 weeks Fits, with about 24h to spare. Planned 2h Your pace 26h');
      }
      // The bars are drawn for the eye; the words carry them, as a list of terms and values.
      expect(within(fitBar()).queryByRole('img')).toBeNull();
      expect(within(fitBar()).getAllByRole('term').map((d) => d.textContent)).toEqual(['Planned', 'Your pace']);
      // An Inbox item filed under a planned milestone adds its time at once.
      await t.write((w) => w.set('task', 'i1', { kind: 'project', project_id: 'p1', milestone_id: 'm2' }));
      await waitFor(() => expect(fitBar()).toHaveTextContent('Does it fit? 13 weeks Fits, with about 23h to spare. Planned 3h Your pace 26h'));
      await t.write((w) => w.set('task', 'i2', { kind: 'project', project_id: 'p1', milestone_id: 'm2', estimate_min: 1800 }));
      await waitFor(() => expect(fitBar()).toHaveTextContent('Does it fit? 13 weeks Over by about 7h. Planned 33h Your pace 26h'));
      // Within an hour either way, it says so rather than round to none.
      await t.write((w) => w.set('task', 'i2', { estimate_min: 1380 }));
      await waitFor(() => expect(fitBar()).toHaveTextContent('Does it fit? 13 weeks Over by less than 1h. Planned 26h Your pace 26h'));
      await t.write((w) => w.set('task', 'i2', { estimate_min: 1320 }));
      await waitFor(() => expect(fitBar()).toHaveTextContent('Does it fit? 13 weeks Fits, with less than 1h to spare. Planned 25h Your pace 26h'));
      // Finish has the whole block in place of the pinned one.
      await userEvent.click(tab('Finish'));
      expect(await screen.findByRole('heading', { name: 'Step 5 of 5, Finish. Ready for Jan 1 to Mar 31' })).toBeVisible();
      expect(screen.getAllByRole('region', { name: 'Does it fit?' })).toHaveLength(1);
      // The step's heading already names the dates, so the block says only how long.
      expect(fitBar()).toHaveTextContent(/^Does it fit\? 13 weeks Planned 25h/);
    });

    it('tells a screen reader when a change flips the plan between fitting and over, and only then', async () => {
      await flow(layout, 'projects', { seed: async (w) => (await seed(w), w.set('task', 't3', { estimate_min: 3000 })) });
      const said = () => screen.getAllByRole('status').find((e) => e.classList.contains('sr'))!;
      await userEvent.click(await screen.findByRole('button', { name: 'Add milestone Share a loaf to this plan' }));
      await waitFor(() => expect(said()).toHaveTextContent(/^Added Share a loaf to this plan.* Over by about 26h\.$/));
      await userEvent.click(screen.getByRole('button', { name: 'Remove milestone Share a loaf from this plan' }));
      await waitFor(() => expect(said()).toHaveTextContent(/^Removed Share a loaf from this plan.* Fits, with about 24h to spare\.$/));
      // Still fitting, it says only what changed.
      await userEvent.click(screen.getByRole('button', { name: 'Remove milestone First loaf from this plan' }));
      await waitFor(() => expect(said()).toHaveTextContent(/^Removed First loaf from this plan/));
      expect(said()).not.toHaveTextContent(/Fits|Over/);
    });

    it('lists the whole Inbox to process, counting down in the steps, and says what was sorted', async () => {
      const { t } = await flow(layout, 'inbox', { seed: withInbox });
      expect(await screen.findByRole('heading', { name: 'Step 4 of 5, Inbox. Give each item a home' })).toBeVisible();
      expect(screen.getByText('2 items. If one needs a new project, practice or goal, make it from its card.')).toBeVisible();
      expect(tab('Inbox')).toHaveAccessibleName(layout === 'phone' ? 'Inbox, 2 items' : '4. Inbox, 2 items');
      expect(screen.getByText('Book flights to Osaka')).toBeVisible();
      expect(screen.getByText('Call the tiler')).toBeVisible();
      expect(screen.queryByRole('button', { name: /more$/ })).toBeNull();
      await userEvent.click(layout === 'phone' ? next(layout, 'Process 2 items') : screen.getByRole('button', { name: 'Process 2 items' }));
      expect(t.nav().overlay).toEqual({ area: 'process', params: { stretchStart: '2027-01-01', stretchEnd: '2027-03-31' } });

      await t.write((w) => w.set('task', 'i1', { kind: 'project', project_id: 'p1', milestone_id: 'm2' }));
      act(() => t.nav().closeOverlay());
      const summary = await screen.findByText('1 sorted. 1 to sort in Inbox.');
      await waitFor(() => expect(summary).toHaveFocus());
      expect(tab('Inbox')).toHaveAccessibleName(layout === 'phone' ? 'Inbox, 1 item' : '4. Inbox, 1 item');
      expect(screen.queryByRole('button', { name: 'Skip the Inbox this time' })).toBeNull();
      await userEvent.click(next(layout, 'Continue to Finish'));
      expect(await screen.findByRole('heading', { name: 'Step 5 of 5, Finish. Ready for Jan 1 to Mar 31' })).toBeVisible();
      expect(readFlow()).toMatchObject({ done: ['inbox'], inbox: ['i2'] });
    });

    it('skips the Inbox this time, or goes on from an empty one', async () => {
      await flow(layout, 'inbox', { seed: withInbox });
      await userEvent.click(await screen.findByRole('button', { name: 'Skip the Inbox this time' }));
      expect(await screen.findByRole('heading', { name: 'Step 5 of 5, Finish. Ready for Jan 1 to Mar 31' })).toBeVisible();
      // Skipped, its items wait for weekly planning's Inbox.
      expect(readFlow()).toMatchObject({ done: ['inbox'], inbox: null });
      cleanup();
      localStorage.clear();
      await flow(layout, 'inbox');
      expect((await screen.findByText('Inbox clear')).closest('.inboxclear')).toHaveClass('inline');
      expect(screen.queryByText(/Inbox is empty|Anything you capture lands here/)).toBeNull();
      expect(screen.queryByRole('button', { name: /^Process/ })).toBeNull();
      expect(tab('Inbox')).toHaveAccessibleName(layout === 'phone' ? 'Inbox' : '4. Inbox');
      expect(next(layout, 'Continue to Finish')).toBeVisible();
    });

    it('finishes with the fit, what is overdue, what changed and the note saved', async () => {
      writeFlow({ note: 'Fewer projects' });
      const { t, close } = await flow(layout, 'finish');
      expect(await screen.findByRole('heading', { name: 'Step 5 of 5, Finish. Ready for Jan 1 to Mar 31' })).toBeVisible();
      expect(fitBar()).toHaveTextContent(
        'Does it fit? 13 weeks Planned 2h About 9m a week of open tasks Your pace 26h 2h a week of project time marked done, last week Fits your pace Your pace Fits, with about 24h to spare.',
      );
      expect(within(fitBar()).getByRole('heading', { name: 'Does it fit?' })).toBeVisible();
      expect(within(fitBar()).queryByRole('img')).toBeNull();
      const plan = screen.getByRole('region', { name: 'The plan' });
      expect(within(plan).getByText('First loaf, Wed Jan 20', { exact: false })).toBeVisible();
      expect(within(plan).getByText('Clean the windows, Jan 10', { exact: false })).toBeVisible();
      expect(within(screen.getByRole('region', { name: 'What changed' })).getByText('You kept everything as it was.')).toBeVisible();
      const overdue = screen.getByRole('region', { name: 'Projects · 2 overdue' });
      expect(within(overdue).getByText('Ended Tue Oct 20 · 3h left')).toBeVisible();
      expect(within(overdue).getByText('Past end date', { selector: '.pill' })).toBeVisible();
      expect(within(overdue).getByText('Bake a sourdough loaf · Due Sun Oct 25')).toBeVisible();
      expect(screen.queryByText(/needs a call/i)).toBeNull();
      expect(screen.getByText('Nothing planned for Run a 10k, Paint the house.')).toBeVisible();
      expect(screen.getByText('Next planning: Mar 24.')).toBeVisible();
      await userEvent.click(finishButton(layout));
      await waitFor(() => expect(close).toHaveBeenCalled());
      const settings = await getSettings(t.db);
      expect(settings.plan_stretch).toMatchObject({ last_planned: '2027-01-01', last_note: 'Fewer projects' });
      expect(await screen.findByText('Planned Jan 1 to Mar 31.')).toBeVisible();
    });

    it('saves no note on Finish when the note is only space', async () => {
      writeFlow({ note: ' \u0085\t\n　 ' });
      const { t, close } = await flow(layout, 'finish');
      await screen.findByRole('heading', { name: /^Step 5 of 5, Finish\./ });
      await userEvent.click(finishButton(layout));
      await waitFor(() => expect(close).toHaveBeenCalled());
      expect((await getSettings(t.db)).plan_stretch).toMatchObject({ last_planned: '2027-01-01', last_note: null });
    });

    it('names the steps never looked at, and Look now goes to the first', async () => {
      await flow(layout, 'goals');
      await userEvent.click(await screen.findByRole('tab', { name: /Projects/ }));
      await userEvent.click(tab('Finish'));
      expect(await screen.findByText('Not looked at: Practices and Inbox.')).toBeVisible();
      await userEvent.click(screen.getByRole('button', { name: 'Look now' }));
      expect(await screen.findByRole('heading', { name: 'Step 2 of 5, Practices. Your practices' })).toBeVisible();
    });

    it('says when the plan is more than your pace, with Back to Projects, and sets weekly aims', async () => {
      const { t } = await flow(layout, 'finish', { seed: async (w) => (await seed(w), w.set('task', 't2', { estimate_min: 3000 })) });
      expect(await screen.findByText('Over by about 24h.')).toBeVisible();
      expect(fitBar()).toHaveTextContent('Planned 50h About 3h 53m a week of open tasks Your pace 26h');
      // The way back sits beside how it stands, with no advice around it.
      expect(within(fitBar()).getByRole('button', { name: 'Back to Projects' })).toBeVisible();
      expect(screen.queryByText(/Take something out/)).toBeNull();
      await userEvent.click(screen.getByRole('button', { name: 'Set weekly aims' }));
      expect(screen.getByRole('button', { name: 'Hide weekly aims' })).toHaveAttribute('aria-expanded', 'true');
      expect(screen.getByText('50h planned')).toBeVisible();
      expect(screen.getByText('Your pace runs out here (about 26h)')).toBeVisible();
      fireEvent.change(screen.getByRole('slider', { name: 'Weekly aim for Bake a sourdough loaf' }), { target: { value: String(EST_STEPS.indexOf(120)) } });
      await waitFor(async () => expect((await record(t, 'project', 'p1'))?.weekly_aim).toBe(120));
      const changed = screen.getByRole('region', { name: 'What changed' });
      expect(await within(changed).findByText("Changed Bake a sourdough loaf's weekly aim.")).toBeVisible();
      await userEvent.click(within(changed).getByRole('button', { name: "Undo: Changed Bake a sourdough loaf's weekly aim." }));
      await waitFor(async () => expect((await record(t, 'project', 'p1'))?.weekly_aim ?? null).toBeNull());
      await userEvent.click(screen.getByRole('button', { name: 'Back to Projects' }));
      expect(await screen.findByRole('heading', { name: 'Step 3 of 5, Projects. What will you reach by Mar 31?' })).toBeVisible();
    });

    it('with no pace yet, shows only what is planned', async () => {
      await flow(layout, 'finish', { seed: async (w) => (await seed(w), w.set('time_block', 'b1', { cancelled: true })) });
      expect(await screen.findByText('No pace yet.')).toBeVisible();
      expect(fitBar()).toHaveTextContent(/^Does it fit\? 13 weeks Planned 2h, about 9m a week of open tasks\. No pace yet\.$/);
      expect(screen.queryByRole('term')).toBeNull();
    });

    it('notes planned milestones with no tasks, and blocks left unanswered, which make it read low', async () => {
      await flow(layout, 'finish', {
        seed: async (w) => {
          await seed(w);
          await w.create('milestone', { project_id: 'p1', title: 'Bake for friends', stretch: '2027-01-01' }, 'm4');
          await w.create('time_block', { task_id: 't1', start: '2026-10-28T15:00:00.000Z', end: '2026-10-28T16:00:00.000Z', tz: 'America/Chicago' }, 'b2');
        },
      });
      // Each sits under the figure it makes read low, as one more line of its description.
      expect(await screen.findByText('1 time block from last week has no answer.')).toBeVisible();
      expect(screen.getByText('1 planned milestone has no tasks yet.')).toBeVisible();
      expect(within(fitBar()).getAllByRole('definition').map((d) => d.textContent).filter(Boolean)).toEqual([
        '2h',
        'About 9m a week of open tasks',
        '1 planned milestone has no tasks yet.',
        '26h',
        '2h a week of project time marked done, last week',
        '1 time block from last week has no answer.',
      ]);
      // The Projects step says it the same way.
      await userEvent.click(tab('Projects'));
      expect(await screen.findByText('1 planned milestone has no tasks yet.')).toBeVisible();
    });

    it('takes a typed weekly aim, a number on its own being hours, and saves it at once', async () => {
      const { t } = await flow(layout, 'finish', { seed: async (w) => (await seed(w), w.set('task', 't2', { estimate_min: 600 })) });
      await userEvent.click(await screen.findByRole('button', { name: 'Set weekly aims' }));
      await typeTime(document.body, 'Weekly aim for Bake a sourdough loaf', '12', () => {
        expect(screen.getByRole('button', { name: 'Hide weekly aims' })).toBeInTheDocument();
      });
      await waitFor(async () => expect((await record(t, 'project', 'p1'))?.weekly_aim).toBe(720));
    });

    it('counts every arrow key on a weekly aim while saves read back between them, and one Undo takes them all back', async () => {
      const { t } = await flow(layout, 'finish', { seed: async (w) => (await seed(w), w.set('task', 't2', { estimate_min: 600 })) });
      await userEvent.click(await screen.findByRole('button', { name: 'Set weekly aims' }));
      const aim = screen.getByRole('slider', { name: 'Weekly aim for Bake a sourdough loaf' });
      // Each save waits until it's let go, in turn, as on a slow device.
      const transaction = t.db.transaction.bind(t.db);
      const open: (() => void)[] = [];
      const held = vi.spyOn(t.db, 'transaction').mockImplementation(async (fn) => {
        await new Promise<void>((resolve) => open.push(resolve));
        return transaction(fn);
      });
      const release = async (minutes: number) => {
        open.shift()!();
        await waitFor(async () => expect((await record(t, 'project', 'p1'))?.weekly_aim).toBe(minutes));
      };
      press(aim);
      press(aim);
      await release(5);
      press(aim);
      await release(10);
      press(aim);
      await release(15);
      await release(20);
      held.mockRestore();
      expect(aim).toHaveAttribute('aria-valuetext', '20m');
      const changed = screen.getByRole('region', { name: 'What changed' });
      await userEvent.click(within(changed).getByRole('button', { name: "Undo: Changed Bake a sourdough loaf's weekly aim." }));
      await waitFor(async () => expect((await record(t, 'project', 'p1'))?.weekly_aim ?? null).toBeNull());
      await waitFor(() => expect(aim).toHaveAttribute('aria-valuetext', 'None'));
    });

    it('keeps each change’s Undo on What changed after Save and exit, and welcomes you back where you were', async () => {
      writeFlow({ begun: true });
      goToStep('projects');
      writeFlow({ done: ['goals', 'practices'] });
      const t = await renderApp({ layout, seed, initial: { area: 'plan', params: {} } });
      await userEvent.click(await screen.findByRole('button', { name: 'Keep planning the stretch' }));
      expect(await screen.findByText('Welcome back. Goals and Practices are done. You were on Projects.', { selector: ':not(.sr)' })).toBeVisible();
      await userEvent.click(await screen.findByRole('button', { name: 'Add milestone Share a loaf to this plan' }));
      await waitFor(async () => expect((await getRecord(t.db, 'milestone', 'm3'))?.stretch).toBe('2027-01-01'));
      await userEvent.click(screen.getByRole('button', { name: 'Save and exit' }));
      await userEvent.click(await screen.findByRole('button', { name: 'Keep planning the stretch' }));
      expect(await screen.findByText('Welcome back. Goals and Practices are done. You were on Projects.', { selector: ':not(.sr)' })).toBeVisible();
      // The pinned line is for changes made since opening; What changed keeps every one.
      expect(screen.queryByRole('button', { name: /^Undo:/ })).toBeNull();
      await userEvent.click(tab('Finish'));
      const changed = await screen.findByRole('region', { name: 'What changed' });
      await userEvent.click(within(changed).getByRole('button', { name: 'Undo: Added Share a loaf to this plan, by Wed Mar 31.' }));
      await waitFor(async () => expect(await getRecord(t.db, 'milestone', 'm3')).toMatchObject({ due: '2027-05-01', stretch: null }));
      expect(await within(changed).findByText('You kept everything as it was.')).toBeVisible();
    });

    it('adds a goal, practice, project or Inbox task from Add, with the step’s own kind first', async () => {
      const { t } = await flow(layout, 'projects');
      const open = () =>
        userEvent.click(screen.getByRole('button', layout === 'phone' ? { name: 'Add a goal, practice, project or Inbox task' } : { name: 'Add' }));
      await screen.findByRole('heading', { name: /^Step 3 of 5/ });
      await open();
      let menu = screen.getByRole('dialog', { name: 'Add' });
      expect(within(menu).getAllByRole('button', { name: /^(Goal|Practice|Project|Task to Inbox)$/ }).map((b) => b.textContent)).toEqual(['Project', 'Task to Inbox', 'Practice', 'Goal']);
      await userEvent.click(within(menu).getByRole('button', { name: 'Goal' }));
      const form = screen.getByRole('form', { name: 'Add goal' });
      await userEvent.type(within(form).getByRole('textbox', { name: 'Goal name' }), 'Keep fit');
      await userEvent.click(within(form).getByRole('button', { name: 'Add goal' }));
      await waitFor(() => expect(screen.queryByRole('form', { name: 'Add goal' })).toBeNull());
      expect(undoButton('Added goal Keep fit.')).toBeVisible();
      expect((await t.db.all("SELECT id FROM records WHERE type = 'objective' AND json_extract(data, '$.title') = 'Keep fit'")).length).toBe(1);

      await userEvent.click(tab('Goals'));
      await open();
      menu = screen.getByRole('dialog', { name: 'Add' });
      expect(within(menu).getAllByRole('button', { name: /^(Goal|Practice|Project|Task to Inbox)$/ }).map((b) => b.textContent)).toEqual(['Goal', 'Task to Inbox', 'Project', 'Practice']);
      await userEvent.click(within(menu).getByRole('button', { name: 'Task to Inbox' }));
      expect(t.nav().overlay?.area).toBe('capture');
    });

    it('with weekly planning next, opens it on Pick tasks while nothing new has reached the Inbox', async () => {
      const { t, close } = await flow(layout, 'inbox', { seed: withInbox });
      await userEvent.click(await screen.findByRole('button', { name: 'Skip the Inbox this time' }));
      await userEvent.click(await nextAsync(layout, 'Finish and plan the week'));
      await waitFor(() => expect(close).toHaveBeenCalled());
      expect(t.nav().flow).toEqual({ area: 'planning', params: {} });
      cleanup();

      const again = await flow(layout, 'inbox', { seed: withInbox });
      await userEvent.click(await nextAsync(layout, layout === 'phone' ? 'Process 2 items' : 'Continue to Finish'));
      if (layout === 'phone') {
        act(() => again.t.nav().closeOverlay());
        await userEvent.click(await nextAsync(layout, 'Continue to Finish'));
      }
      await userEvent.click(await nextAsync(layout, 'Finish and plan the week'));
      await waitFor(() => expect(again.close).toHaveBeenCalled());
      expect(again.t.nav().flow).toEqual({ area: 'planning', params: { step: 'pick' } });
      cleanup();

      const later = await flow(layout, 'finish', { seed: withInbox });
      writeFlow({ done: ['inbox'], inbox: ['i1'] });
      await userEvent.click(await nextAsync(layout, 'Finish and plan the week'));
      await waitFor(() => expect(later.close).toHaveBeenCalled());
      // i2 came in since the Inbox step, so weekly planning starts with it.
      expect(later.t.nav().flow).toEqual({ area: 'planning', params: {} });
    });
  });

  it('asks how often to plan first when the first stretch has yet to start', async () => {
    const { t } = await flow('desktop', 'start', {
      seed: async (w) => (await seed(w), updateSettings(w, { plan_cadence: { every: 1, unit: 'quarters', anchor: '2026-11-03' } })),
    });
    expect(await screen.findByRole('heading', { level: 1, name: 'Plan your first stretch' })).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Step 1 of 6, Start. How often do you want to plan?' })).toBeVisible();
    const steps = screen.getByRole('tablist', { name: 'Planning steps' });
    expect(within(steps).getAllByRole('tab').map((b) => b.getAttribute('aria-label'))).toEqual([
      '1. Start',
      '2. Goals',
      '3. Practices',
      '4. Projects, 2 overdue',
      '5. Inbox',
      '6. Finish',
    ]);
    expect(screen.getByText('Your first stretch: Nov 3 to Dec 31')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Edit goals' })).toBeNull();
    // The start date is a field button in the app's short day, named by its label then the date.
    expect(screen.getByRole('button', { name: 'Starting, Tue Nov 3' })).toBeVisible();
    await userEvent.click(screen.getByRole('radio', { name: 'Every few weeks or months' }));
    await act(async () => fireEvent.change(screen.getByRole('slider', { name: 'Every' }), { target: { value: '2' } }));
    await userEvent.click(screen.getByRole('radio', { name: 'weeks' }));
    expect(await screen.findByText('Your first stretch: Nov 3 to Nov 16')).toBeVisible();
    expect((await getSettings(t.db)).plan_cadence).toEqual({ every: 2, unit: 'weeks', anchor: '2026-11-03' });
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByRole('heading', { name: /^Step 2 of 6, Goals\./ })).toBeVisible();
  });

  it('with no cadence, Finish keeps the planned stretch, so its plan holds on the days after', async () => {
    const { t, close } = await flow('desktop', 'finish', { seed: async (w) => (await seed(w), updateSettings(w, { plan_cadence: null })) });
    expect(await screen.findByRole('heading', { name: 'Step 5 of 5, Finish. Ready for Nov 5 to Feb 5' })).toBeVisible();
    expect(screen.getByText('Planning for: Nov 5 to Feb 5')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Finish' }));
    await waitFor(() => expect(close).toHaveBeenCalled());
    const { plan_stretch } = await getSettings(t.db);
    expect(plan_stretch).toMatchObject({ last_planned: '2026-11-05', one_offs: [{ start: '2026-11-05', end: '2027-02-05' }] });
  });
});

describe('Planning ahead, shared with your other devices', () => {
  const elsewhere = { for: '2027-01-01', step: 'projects', done: ['goals', 'practices'], seen: ['goals', 'practices', 'projects'], note: 'Fewer projects', at: '2026-11-02T19:00:00.000Z' };
  const begunElsewhere = async (w: Writer) => (await seed(w), updateSettings(w, { plan_progress: elsewhere }));

  describe.each(['desktop', 'phone'] as const)('on %s', (layout) => {
    it('offers to continue planning begun on another device, and opens where it was left', async () => {
      const t = await page(layout, { seed: begunElsewhere });
      await userEvent.click(await screen.findByRole('button', { name: 'Keep planning the stretch' }));
      expect(t.nav().flow?.area).toBe('plan');
      expect(readFlow()).toMatchObject({ begun: true, stepKey: 'projects', step: 2, done: ['goals', 'practices'], note: 'Fewer projects' });
      cleanup();
      localStorage.clear();
      await renderScreen('plan', { layout, seed: begunElsewhere, presentation: 'flow' });
      expect(await screen.findByRole('heading', { name: 'Step 3 of 5, Projects. What will you reach by Mar 31?' })).toBeVisible();
      expect(screen.getByText('Welcome back. Goals and Practices are done. You were on Projects.', { selector: ':not(.sr)' })).toBeVisible();
      expect(tab('Practices')).toHaveAccessibleName(layout === 'phone' ? 'Practices, done' : '2. Practices, done');
    });

    it('shares each step and done mark as it changes, the note as you leave it, and Finish ends it everywhere', async () => {
      const { t, close } = await flow(layout);
      await waitFor(async () => expect((await getSettings(t.db)).plan_progress).toMatchObject({ for: '2027-01-01', step: 'goals', done: [] }));
      await userEvent.click(next(layout, 'Goals look right'));
      await waitFor(async () => expect((await getSettings(t.db)).plan_progress).toMatchObject({ step: 'practices', done: ['goals'], seen: ['goals', 'practices'] }));
      await userEvent.click(tab('Finish'));
      const note = await screen.findByRole('textbox', { name: 'Anything to do differently this stretch? (optional)' });
      await userEvent.type(note, 'Fewer projects');
      await userEvent.tab();
      await waitFor(async () => expect((await getSettings(t.db)).plan_progress).toMatchObject({ step: 'finish', note: 'Fewer projects' }));
      await userEvent.click(layout === 'phone' ? within(document.querySelector('.flowdock:not(.plundo)') as HTMLElement).getByRole('button', { name: 'Finish' }) : screen.getByRole('button', { name: 'Finish' }));
      await waitFor(() => expect(close).toHaveBeenCalled());
      expect((await getSettings(t.db)).plan_progress).toBeNull();
    });

    it('goes on from another device’s progress even when that device’s clock is ahead of this one', async () => {
      // Written with a clock well ahead of this device's.
      const ahead = { ...elsewhere, at: '2099-01-01T00:00:00.000Z' };
      await renderScreen('plan', { layout, presentation: 'flow', seed: async (w) => (await seed(w), updateSettings(w, { plan_progress: ahead })) });
      expect(await screen.findByRole('heading', { name: /^Step 3 of 5, Projects\./ })).toBeVisible();
      await userEvent.click(next(layout, 'Continue with 1 milestone'));
      expect(await screen.findByRole('heading', { name: /^Step 4 of 5, Inbox\./ })).toBeVisible();
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(screen.getByRole('heading', { name: /^Step 4 of 5, Inbox\./ })).toBeVisible();
      expect(readFlow()).toMatchObject({ stepKey: 'inbox', done: ['goals', 'practices', 'projects'] });
    });

    it('once another device has planned the stretch, has nothing here to continue', async () => {
      writeFlow({ begun: true, for: '2027-01-01', stepKey: 'projects', step: 2, at: '2026-11-02T19:00:00.000Z' });
      await page(layout, { seed: async (w) => (await seed(w), updateSettings(w, { plan_stretch: { last_planned: '2027-01-01' }, plan_progress: elsewhere })) });
      expect(await screen.findByRole('region', { name: 'This stretch' })).toHaveTextContent(/ · Calendar quarters/);
      expect(screen.queryByRole('button', { name: 'Keep planning the stretch' })).toBeNull();
    });
  });
});
