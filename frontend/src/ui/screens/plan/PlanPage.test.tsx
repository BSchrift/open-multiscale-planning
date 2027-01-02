// The Plan page: its cards, and the current plan in full. A goal in full is goal.test.tsx's, planning ahead plan.test.tsx's.

import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getSettings, outcomeId, updateSettings, weekPlanId } from '../../../core/records';
import type { Writer } from '../../../core/records';
import type { RouteParams } from '../../app/registry';
import { renderApp } from '../../app/testing';
import { writeFlow } from './flowState';
import { seed, unplanned } from './testing';

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

type Layout = 'desktop' | 'phone';
interface Options {
  seed?(w: Writer): Promise<unknown>;
  now?: string;
  params?: RouteParams;
}

/** The app on Plan: its cards, or with params what a card or a link opens. */
const plan = (layout: Layout, { params = {}, ...options }: Options = {}) => renderApp({ layout, seed, ...options, initial: { area: 'plan', params } });
/** The app on the current plan in full. */
const inFull = (layout: Layout, options: Options = {}) => plan(layout, { params: { show: 'plan' }, ...options });

const planCard = (name = /^Current plan, /) => screen.findByRole('button', { name });
const title = (name: string) => screen.findByRole('heading', { level: 1, name });
const more = () => screen.findByRole('button', { name: 'More for Plan' });
const section = (name: string) => screen.findByRole('region', { name });
/** What's under the view's title. */
const head = async () => (await title('Current plan')).closest<HTMLElement>('.pchead')!;
/** Planning ahead has opened over the page. */
const planning = () => waitFor(() => expect(document.querySelector('.flowpane')).toHaveAttribute('aria-label', 'Plan'));
const rows = (within_: HTMLElement) => [...within_.querySelectorAll<HTMLElement>('.pcrow')];
const names = (within_: HTMLElement) => rows(within_).map((r) => r.getAttribute('aria-label'));

/** The words of a text, less its punctuation, as axe compares them. */
const wordsOf = (text: string) => ` ${text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;
/** Buttons in the page shown whose name doesn't hold the words on them, in order (WCAG 2.5.3 Label in Name). */
const misnamed = () =>
  [...document.querySelectorAll<HTMLElement>('.pane[aria-hidden="false"] .planpage button[aria-label]')]
    .filter((b) => b.textContent!.trim() && !wordsOf(b.getAttribute('aria-label')!).includes(wordsOf(b.textContent!)))
    .map((b) => `${b.getAttribute('aria-label')} shows ${b.textContent}`);

// A one off in this stretch, so One offs has a row.
const withOneOff = async (w: Writer) => {
  await seed(w);
  await w.create('task', { kind: 'one_off', title: 'Renew the passport', schedule: { type: 'once', from: '2026-11-20' }, next_due: '2026-11-20' }, 'o3');
};

describe.each(['desktop', 'phone'] as const)("Plan's cards on %s", (layout) => {
  it('are the current plan’s, then one a goal in the goals’ order, then what has no goal, each named with what it shows', async () => {
    await plan(layout);
    expect(await title('Plan')).toBeVisible();
    expect(await planCard()).toHaveAccessibleName('Current plan, Week 5 of 14, Oct 1 to Dec 31. 2 projects: 2 late. Bake a sourdough loaf, overdue; Train for the race, past end date.');
    expect([...document.querySelectorAll('.pcgoals .pcopen')].map((b) => b.getAttribute('aria-label'))).toEqual([
      'Learn to bake bread',
      'Run a 10k',
      'Paint the house. Nothing active',
      'No goal',
    ]);
    // The drawing says nothing of its own: the card's name has its words.
    expect(document.querySelector('.pcmonths')).toHaveAttribute('aria-hidden', 'true');
  });

  it('are named with the words on them, in their order, as what they open is', async () => {
    await plan(layout, {
      seed: async (w) => {
        await withOneOff(w);
        await w.set('practice', 'pr1', { objective_id: 'g2' });
        await w.create('practice', { objective_id: 'g2', title: 'Swim', target_min: 30, per: 'week', state: 'paused' });
      },
    });
    await planCard();
    expect(misnamed()).toEqual([]);
    for (const [name, opened] of [[/^Current plan, /, 'Current plan'], [/^Run a 10k$/, 'Run a 10k']] as const) {
      await userEvent.click(await planCard(name));
      await title(opened);
      expect(misnamed()).toEqual([]);
      await userEvent.click(screen.getByRole('button', { name: 'Back to Plan' }));
    }
    cleanup();
    // With no projects, the card says so itself.
    await plan(layout, { seed: async () => undefined });
    await planCard();
    expect(misnamed()).toEqual([]);
  });

  it('open in full with focus on the title, and back comes to the card that opened it', async () => {
    await plan(layout);
    await userEvent.click(await planCard());
    await waitFor(async () => expect(await title('Current plan')).toHaveFocus());
    await userEvent.click(screen.getByRole('button', { name: 'Back to Plan' }));
    await waitFor(async () => expect(await planCard()).toHaveFocus());

    await userEvent.click(screen.getByRole('button', { name: 'Run a 10k' }));
    await waitFor(async () => expect(await title('Run a 10k')).toHaveFocus());
    await userEvent.click(screen.getByRole('button', { name: 'Back to Plan' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Run a 10k' })).toHaveFocus());
    expect(screen.queryByRole('button', { name: /^Back to/ })).toBeNull();
  });

  it('open what they already hold at once, before any of it is read again', async () => {
    const { db } = await plan(layout);
    const goal = await screen.findByRole('button', { name: 'Run a 10k' });
    // No read answers any more, as on a long history one takes a second.
    const reading = db.reading.bind(db);
    vi.spyOn(db, 'reading').mockImplementation((signal, options) => ({ ...reading(signal, options), all: () => new Promise(() => undefined), get: () => new Promise(() => undefined) }));
    await userEvent.click(goal);
    expect(await title('Run a 10k')).toBeVisible();
    expect(names(await section('This stretch'))).toHaveLength(1);
  });

  it('hold one button for planning, by where planning stands, and it starts there and then', async () => {
    await plan(layout, { now: '2026-12-26T18:00:00Z' });
    const card = (await planCard()).closest('section')!;
    await userEvent.click(await within(card).findByRole('button', { name: 'Plan the next stretch' }));
    await planning();
  });

  it('say how things stand with no goals and no projects', async () => {
    await plan(layout, { seed: (w) => updateSettings(w, { plan_stretch: { last_planned: '2026-10-01' } }) });
    expect(await planCard()).toHaveAccessibleName('Current plan, Week 5 of 14, Oct 1 to Dec 31. No projects.');
    expect(await planCard()).toHaveTextContent('Oct 1 to Dec 31 · No projects');
    expect(document.querySelector('.pcgoals')).toBeNull();
    expect(screen.getByRole('button', { name: 'Add goal' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Add practice' })).toBeVisible();
    expect(screen.queryByRole('button', { name: /^Archived/ })).toBeNull();
  });

  it('say what holds a goal with nothing in the stretch, and nothing its projects’ names say already', async () => {
    await plan(layout, {
      seed: async (w) => {
        const goal = (id: string, title: string, order: number, fields = {}) => w.create('objective', { title, state: 'active', order, ...fields }, id);
        const project = (id: string, objective_id: string, end: string) => w.create('project', { objective_id, title: id, state: 'active', start: '2026-10-28', end }, id);
        await goal('g1', 'On time', 1);
        await project('a', 'g1', '2026-12-20');
        await project('b', 'g1', '2026-12-28');
        for (const id of ['a', 'b']) await w.create('task', { kind: 'project', project_id: id, title: `Start ${id}`, estimate_min: 30 }, `t-${id}`);
        await goal('g2', 'Later', 2);
        await project('c', 'g2', '2027-04-01');
        await goal('g3', 'Resting', 3, { state: 'not_now', not_now_until: '2027-01-01' });
        await goal('g4', 'Practised', 4);
        await w.create('practice', { objective_id: 'g4', title: 'Scales', target_min: 15, per: 'day', state: 'active' }, 'r1');
        // Its own tasks don't make a goal active.
        await goal('g5', 'Only tasks', 5);
        await w.create('project', { objective_id: 'g5', title: 'Only tasks, No project', state: 'active', start: '2026-10-01', end: '2026-12-31' }, 'backlog:g5');
        await w.create('task', { kind: 'project', project_id: 'backlog:g5', title: 'Tune the guitar' }, 't-g5');
      },
    });
    await planCard();
    expect([...document.querySelectorAll('.pcgoals .pcopen')].map((b) => b.getAttribute('aria-label'))).toEqual([
      'On time',
      'Later',
      'Resting. Not now until Jan 1',
      'Practised',
      'Only tasks. Nothing active',
    ]);
  });

  it('keep what can be done about planning in More for Plan', async () => {
    await plan(layout);
    await userEvent.click(await more());
    const menu = screen.getByRole('menu', { name: 'More for Plan' });
    expect(within(menu).getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Change planning cadence', 'Plan the next stretch early']);
    await userEvent.keyboard('{Escape}');
    expect(await more()).toHaveFocus();
    await userEvent.click(await more());
    await userEvent.click(screen.getByRole('menuitem', { name: 'Plan the next stretch early' }));
    await planning();
  });

  it('open the current plan on its cadence from More for Plan', async () => {
    await plan(layout);
    await userEvent.click(await more());
    await userEvent.click(screen.getByRole('menuitem', { name: 'Change planning cadence' }));
    expect(await title('Current plan')).toBeVisible();
    expect(screen.getByRole('group', { name: 'Change planning cadence' })).toBeVisible();
  });

  it('with no cadence and no stretch, say so, start the first with quarters, and still show the next three months', async () => {
    const t = await plan(layout, { seed: async (w) => (await unplanned(w), updateSettings(w, { plan_cadence: null })) });
    expect(await planCard()).toHaveAccessibleName(/^Current plan, No stretch yet\. 2 projects: 2 late\./);
    await userEvent.click(await screen.findByRole('button', { name: 'Plan your first stretch' }));
    await waitFor(async () => expect((await getSettings(t.db)).plan_cadence).toEqual({ every: 1, unit: 'quarters', anchor: '2026-11-03' }));
    await planning();
  });

  it('with no cadence and no stretch, plan without one from More for Plan', async () => {
    const t = await plan(layout, { seed: async (w) => (await unplanned(w), updateSettings(w, { plan_cadence: null })) });
    await userEvent.click(await more());
    expect(screen.getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Plan without a cadence']);
    await userEvent.click(screen.getByRole('menuitem', { name: 'Plan without a cadence' }));
    await planning();
    expect((await getSettings(t.db)).plan_cadence).toBeNull();
  });
});

describe.each(['desktop', 'phone'] as const)('The projects named on the goals’ cards on %s', (layout) => {
  const list = (key: string) => document.querySelector<HTMLElement>(`[data-card="${key}"] ul`)!;
  const named = (key: string) => within(list(key)).getAllByRole('button');
  const backToPlan = () => userEvent.click(screen.getByRole('button', { name: 'Back to Plan' }));
  // Beside seed's: one of each state under Learn to bake bread, one with no goal, and one done.
  const states = async (w: Writer) => {
    await seed(w);
    const project = (id: string, title: string, start: string, end: string, fields = {}) => w.create('project', { objective_id: 'g1', title, state: 'active', start, end, ...fields }, id);
    const task = (project_id: string, fields = {}) => w.create('task', { kind: 'project', project_id, title: `Start ${project_id}`, estimate_min: 60, ...fields }, `t-${project_id}`);
    await project('behind', 'Bake for the fair', '2026-10-01', '2026-11-30');
    await task('behind');
    await project('empty', 'Learn to score', '2026-10-20', '2026-12-10');
    await project('fine', 'Buy a stone', '2026-10-28', '2026-12-20');
    await task('fine');
    await project('waiting', 'Talk at the library', '2026-10-28', '2026-12-22');
    await task('waiting', { done_at: '2026-10-30T14:00:00Z' });
    await project('paused', 'Build an oven', '2026-10-01', '2026-12-24', { state: 'paused' });
    await project('future', 'Open a stall', '2027-01-11', '2027-03-20');
    await project('loose', 'Sort the shed', '2026-10-28', '2026-12-20', { objective_id: null });
    await task('loose');
    await project('done', 'Find a mill', '2026-09-01', '2026-09-30', { state: 'finished' });
  };

  it('are the open ones, late first, then by their end, then the future ones by their start, each named with its state', async () => {
    await plan(layout, { seed: states });
    await planCard();
    expect(named('g1').map((b) => [b.textContent!.replace(/\s+/g, ' ').trim(), b.getAttribute('aria-label')])).toEqual([
      ['Bake a sourdough loaf Overdue', 'Bake a sourdough loaf, Overdue'],
      ['Bake for the fair Behind', 'Bake for the fair, Behind'],
      ['Learn to score No tasks', 'Learn to score, No tasks'],
      ['Buy a stone', 'Buy a stone, On track'],
      ['Talk at the library No open tasks', 'Talk at the library, No open tasks'],
      ['Build an oven Paused', 'Build an oven, Paused'],
      ['Open a stall Jan 11', 'Open a stall, Jan 11, Not started'],
    ]);
    expect(named('g2').map((b) => b.getAttribute('aria-label'))).toEqual(['Train for the race, Past end date', 'Fix the bike, Paused']);
    expect(named('nogoal').map((b) => b.getAttribute('aria-label'))).toEqual(['Sort the shed, On track', 'Stretch, practice']);
    // Safari takes the list out of one with no bullets unless its role says it.
    expect(list('g1')).toHaveAttribute('role', 'list');
    // With none, there's no list.
    expect(list('g3')).toBeNull();
    // A screen reader goes from goal to goal by its headings.
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent!.trim())).toEqual(['Learn to bake bread', 'Run a 10k', 'Paint the house Nothing active', 'No goal']);
    expect(misnamed()).toEqual([]);
  });

  it('open their pages, and back comes to the name pressed, not to its bar', async () => {
    await plan(layout, { seed: states });
    await planCard();
    for (const [key, name] of [['g1', 'Bake a sourdough loaf, Overdue'], ['g1', 'Open a stall, Jan 11, Not started'], ['nogoal', 'Sort the shed, On track']] as const) {
      await userEvent.click(within(list(key)).getByRole('button', { name }));
      expect(await title(name.split(',')[0]!)).toBeVisible();
      await backToPlan();
      await waitFor(() => expect(within(list(key)).getByRole('button', { name })).toHaveFocus());
    }
  });

  it('open with the keyboard, each its own though two have one name', async () => {
    const t = await plan(layout, {
      seed: async (w) => {
        await seed(w);
        for (const [id, end] of [['s1', '2026-12-10'], ['s2', '2026-12-20']] as const) await w.create('project', { objective_id: 'g3', title: 'Paint a room', state: 'active', start: '2026-10-20', end }, id);
        await w.create('task', { kind: 'project', project_id: 's2', title: 'Buy brushes', estimate_min: 30 }, 'ts2');
      },
    });
    await planCard();
    named('g3')[1]!.focus();
    await userEvent.keyboard('{Enter}');
    expect(await title('Paint a room')).toBeVisible();
    expect(await screen.findByRole('button', { name: 'Buy brushes' })).toBeVisible();
    await backToPlan();
    await waitFor(() => expect(named('g3')[1]).toHaveFocus());
    // Put before the other while it had focus, it keeps it.
    await t.write((w) => w.set('project', 's2', { end: '2026-12-01' }));
    await waitFor(() => expect(named('g3').map((b) => b.getAttribute('aria-label'))).toEqual(['Paint a room, On track', 'Paint a room, No tasks']));
    await waitFor(() => expect(named('g3')[0]).toHaveFocus());
  });

  it('lose one marked done on its page to Archived, whose name opens the page again, and take it back once it’s unmarked', async () => {
    await plan(layout, { seed: states });
    await planCard();
    await userEvent.click(within(list('g1')).getByRole('button', { name: 'Learn to score, No tasks' }));
    await title('Learn to score');
    await userEvent.click(screen.getByRole('button', { name: 'Mark done' }));
    expect(await screen.findByRole('button', { name: 'Unmark done' })).toBeVisible();
    await backToPlan();
    // Its name has gone, so focus is on what has it.
    const archived = await screen.findByRole('button', { name: 'Archived (2)' });
    await waitFor(() => expect(archived).toHaveFocus());
    expect(within(list('g1')).queryByRole('button', { name: /^Learn to score/ })).toBeNull();
    await userEvent.click(archived);
    await userEvent.click(screen.getByRole('button', { name: 'Find a mill' }));
    expect(await title('Find a mill')).toBeVisible();
    await backToPlan();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Find a mill' })).toHaveFocus());
    await userEvent.click(screen.getByRole('button', { name: 'Learn to score' }));
    await title('Learn to score');
    await userEvent.click(screen.getByRole('button', { name: 'Unmark done' }));
    expect(await screen.findByRole('button', { name: 'Mark done' })).toBeVisible();
    await backToPlan();
    await waitFor(() => expect(document.activeElement).toHaveAccessibleName('Learn to score, No tasks'));
    expect(screen.getByRole('button', { name: 'Archived (1)' })).toBeVisible();
  });

  it('take one added under them, and focus is back on Add project as its form closes', async () => {
    await plan(layout);
    await planCard();
    await userEvent.click(screen.getByRole('button', { name: 'Add project' }));
    const form = screen.getByRole('form', { name: 'Add project' });
    await userEvent.type(within(form).getByLabelText('Name'), 'Choose the colours');
    await userEvent.selectOptions(within(form).getByLabelText('Goal'), 'Paint the house');
    await userEvent.click(within(form).getByRole('button', { name: 'Add project' }));
    await waitFor(() => expect(named('g3').map((b) => b.getAttribute('aria-label'))).toEqual(['Choose the colours, No open tasks']));
    expect(screen.queryByRole('form', { name: 'Add project' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Undo' }).closest('.toast')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Add project' }));
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Add project' })).toHaveFocus());
  });
});

describe.each(['desktop', 'phone'] as const)('The current plan in full on %s', (layout) => {
  it('says its dates, its week, its milestones, when planning comes next and how often', async () => {
    await inFull(layout);
    const top = await head();
    expect(top).toHaveTextContent('Oct 1 to Dec 31');
    expect(top).toHaveTextContent('Week 5 of 14 · 0 of 2 milestones done · 2 late');
    expect(top).toHaveTextContent('Next planning Thu Dec 24 · Calendar quarters');
    expect(within(top).queryByRole('button', { name: /^Plan / })).toBeNull();
  });

  it('has every project in the stretch under its goal, each named with its state, what’s next and what its timeline shows', async () => {
    await inFull(layout);
    const projects = await section('Projects');
    expect(within(projects).getAllByRole('heading').map((h) => [h.tagName, h.textContent])).toEqual([['H2', 'Projects'], ['H3', 'Learn to bake bread'], ['H3', 'Run a 10k']]);
    expect(names(projects)).toEqual([
      'Bake a sourdough loaf, Overdue. Make a starter, 8 days late. 3 tasks. Runs past Dec 31',
      'Train for the race, Past end date. End date Oct 20 · 3h left. 1 task. Ended Tue Oct 20',
    ]);
    expect(projects.querySelector('.pcchart')).toHaveAttribute('aria-hidden', 'true');
    expect(projects.querySelector('.pckeys')).toHaveAttribute('aria-hidden', 'true');
  });

  it('names a milestone that’s in the plan and due after it, with its date, and none that isn’t, is done or is dropped', async () => {
    const projects = async (fields: Record<string, object>) => {
      await inFull(layout, {
        seed: async (w) => {
          await seed(w);
          for (const [id, f] of Object.entries(fields)) await w.set('milestone', id, f);
        },
      });
      const all = await section('Projects');
      return { name: names(all)[0], line: rows(all)[0]!.querySelector('.pcrowline + .pcrowline')!.textContent!.replace(/\s+/g, ' ') };
    };
    const early = { stretch: '2026-10-01' };
    expect(await projects({ m2: early })).toEqual({
      name: 'Bake a sourdough loaf, Overdue. Make a starter, 8 days late. First loaf, due Wed Jan 20. 3 tasks. Runs past Dec 31',
      line: 'Make a starter, 8 days late. First loaf, due Wed Jan 20 3 tasks',
    });
    // Only what's late is red.
    expect(rows(await section('Projects'))[0]!.querySelector('.latetext')).toHaveTextContent(/^Make a starter, 8 days late$/);
    expect(misnamed()).toEqual([]);
    cleanup();
    // Next itself, it's named once; two are both named, the sooner first.
    const met = { met_at: '2026-10-20T15:00:00Z' };
    expect((await projects({ m1: met, m2: early, m3: early })).name).toMatch(/^Bake a sourdough loaf, [^.]+\. First loaf, due Wed Jan 20\. Share a loaf, due Sat May 1\. /);
    cleanup();
    expect((await projects({ m1: met, m2: { ...early, dropped_at: '2026-10-20T15:00:00Z' }, m3: { ...early, ...met } })).name).toMatch(/^Bake a sourdough loaf, [^.]+\. Project end, [^.]+\. \d/);
  });

  it('says the tasks done, not hours, for a project past its end with nothing estimated', async () => {
    await inFull(layout, {
      seed: async (w) => {
        await seed(w);
        await w.create('project', { title: 'Sort the shed', state: 'active', start: '2026-10-01', end: '2026-10-25' }, 'p5');
        await w.create('task', { kind: 'project', project_id: 'p5', title: 'Clear the bench', done_at: '2026-10-12T15:00:00Z' }, 't5');
        await w.create('task', { kind: 'project', project_id: 'p5', title: 'Sell the mower' }, 't6');
      },
    });
    expect(names(await section('Projects'))).toContainEqual(expect.stringMatching(/^Sort the shed, Past end date\. End date Oct 25 · 1 of 2 tasks done\./));
  });

  it('says after the hours left of a project past its end how many open tasks have no estimate', async () => {
    await inFull(layout, {
      seed: async (w) => {
        await seed(w);
        await w.create('project', { title: 'Sort the shed', state: 'active', start: '2026-10-01', end: '2026-10-25' }, 'p5');
        await w.create('task', { kind: 'project', project_id: 'p5', title: 'Clear the bench', estimate_min: 90 }, 't5');
        await w.create('task', { kind: 'project', project_id: 'p5', title: 'Sell the mower' }, 't6');
      },
    });
    expect(names(await section('Projects'))).toContainEqual(expect.stringMatching(/^Sort the shed, Past end date\. End date Oct 25 · 1h 30m left, 1 with no estimate\./));
  });

  it('shows only what needs a look, worst first with its goal, until it’s pressed again', async () => {
    await inFull(layout, {
      seed: async (w) => {
        await seed(w);
        await w.create('project', { objective_id: 'g3', title: 'Choose the colours', state: 'active', start: '2026-11-02', end: '2026-12-20' }, 'p4');
        await w.create('task', { kind: 'project', project_id: 'p4', title: 'Order samples', estimate_min: 30 }, 't5');
        await w.create('project', { title: 'Sort the shed', state: 'active', start: '2026-10-01', end: '2026-12-20' }, 'p5');
      },
    });
    const projects = await section('Projects');
    expect(rows(projects)).toHaveLength(4);
    await userEvent.click(within(projects).getByRole('button', { name: '3 need a look', pressed: false }));
    expect(names(projects)).toEqual([
      expect.stringMatching(/^Bake a sourdough loaf, Overdue\. .* 3 tasks\. Learn to bake bread\./),
      expect.stringMatching(/^Train for the race, Past end date\. .* Run a 10k\./),
      expect.stringMatching(/^Sort the shed, No tasks\. Ends Sun Dec 20\. 0 tasks\. No goal$/),
    ]);
    await userEvent.click(within(projects).getByRole('button', { name: '3 need a look', pressed: true }));
    expect(rows(projects)).toHaveLength(4);
  });

  it('changes cadence in place, from when this plan ends, with Undo', async () => {
    const t = await inFull(layout);
    await userEvent.click(await more());
    await userEvent.click(screen.getByRole('menuitem', { name: 'Change planning cadence' }));
    const before = await getSettings(t.db);
    const editor = within(await head()).getByRole('group', { name: 'Change planning cadence' });
    expect(within(editor).getByRole('radio', { name: 'When this plan ends, Dec 31' })).toBeChecked();
    expect(within(editor).getByText('When this plan ends, Dec 31').childNodes).toHaveLength(1);
    await userEvent.selectOptions(within(editor).getByRole('combobox', { name: 'How often' }), 'every');
    fireEvent.change(within(editor).getByRole('slider', { name: 'Every' }), { target: { value: '6' } });
    await userEvent.selectOptions(within(editor).getByRole('combobox', { name: 'In' }), 'weeks');
    expect(within(editor).getByText('Next stretch: Jan 1 to Feb 11')).toBeVisible();
    expect(within(editor).getByText('Next stretch: Jan 1 to Feb 11').childNodes).toHaveLength(1);
    await userEvent.click(within(editor).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Your new cadence starts Jan 1.')).toBeVisible();
    await waitFor(async () => expect(await head()).toHaveTextContent('Next planning Thu Dec 24 · Every 6 weeks'));
    // The form goes with Save, so focus goes to the view's title.
    await waitFor(async () => expect(await title('Current plan')).toHaveFocus());
    const settings = await getSettings(t.db);
    expect(settings.plan_cadence).toEqual({ every: 6, unit: 'weeks', anchor: '2027-01-01' });
    expect(settings.plan_stretch.one_offs).toEqual([{ start: '2026-10-01', end: '2026-12-31' }]);
    // Undo puts the cadence and this stretch back as they were, as Cmd+Z does once the toast has gone.
    expect(t.history.next().undo).toBe('Change planning cadence');
    expect((await t.history.undo()).kind).toBe('done');
    await waitFor(async () => expect(await head()).toHaveTextContent('Calendar quarters'));
    const back = await getSettings(t.db);
    expect([back.plan_cadence, back.plan_stretch]).toEqual([before.plan_cadence, before.plan_stretch]);
  });

  it('opens on its cadence from Settings’ link, and a saved cadence’s toast has Undo', async () => {
    const t = await plan(layout, { params: { cadence: 'edit' } });
    const before = await getSettings(t.db);
    const editor = await screen.findByRole('group', { name: 'Change planning cadence' });
    await userEvent.selectOptions(within(editor).getByRole('combobox', { name: 'How often' }), 'every');
    await userEvent.click(within(editor).getByRole('button', { name: 'Save' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect(await head()).toHaveTextContent('Calendar quarters'));
    const after = await getSettings(t.db);
    expect([after.plan_cadence, after.plan_stretch]).toEqual([before.plan_cadence, before.plan_stretch]);
  });

  it('turning the schedule off says so, with Undo', async () => {
    const t = await plan(layout, { params: { cadence: 'edit' } });
    const editor = await screen.findByRole('group', { name: 'Change planning cadence' });
    await userEvent.click(within(editor).getByRole('checkbox', { name: 'Remind me to plan on a schedule' }));
    expect(within(editor).getByText('No stretches or reminders after Dec 31.')).toBeVisible();
    await userEvent.click(within(editor).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Planning is no longer on a schedule.')).toBeVisible();
    expect((await getSettings(t.db)).plan_cadence).toBeNull();
    // This stretch runs to its end date.
    await waitFor(async () => expect(await head()).not.toHaveTextContent('Calendar quarters'));
    expect(await head()).toHaveTextContent('Oct 1 to Dec 31');
    expect(await head()).toHaveTextContent('Ends Thu Dec 31');
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect(await head()).toHaveTextContent('Calendar quarters'));
  });

  it('ends this plan now and starts again, straight into planning', async () => {
    const t = await plan(layout, { params: { cadence: 'edit' } });
    await userEvent.click(await screen.findByRole('radio', { name: 'End this plan now and start again' }));
    expect(screen.getByText('New stretch: Nov 3 to Dec 31')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'End this plan and start again' }));
    await waitFor(async () => expect((await getSettings(t.db)).plan_cadence?.anchor).toBe('2026-11-03'));
    await planning();
  });

  it('with no cadence and no stretch, says so and explains stretches', async () => {
    await inFull(layout, { seed: async (w) => (await unplanned(w), updateSettings(w, { plan_cadence: null })) });
    const top = await head();
    expect(within(top).getByText('No stretch yet')).toBeVisible();
    const about = within(top).getByRole('button', { name: 'About stretches' });
    await userEvent.click(about);
    expect(about).toHaveAttribute('aria-expanded', 'true');
    // Over the page, so nothing on it moves.
    const tip = screen.getByRole('dialog', { name: 'About stretches' });
    expect(top).not.toContainElement(tip);
    expect(within(tip).getByText(/^A stretch is the time between planning ahead\./)).toBeVisible();
    await userEvent.keyboard('{Escape}');
    expect(within(top).getByRole('button', { name: 'Plan your first stretch' })).toBeVisible();
  });

  it('in the week before the stretch ends, says how it went and offers Plan the next stretch', async () => {
    await inFull(layout, { now: '2026-12-26T18:00:00Z' });
    const top = await head();
    expect(top).toHaveTextContent('Week 13 of 14 · 0 of 2 milestones done, 2 open');
    expect(top).not.toHaveTextContent('late');
    expect(top).toHaveTextContent('Ends Thu Dec 31');
    await userEvent.click(await more());
    expect(screen.getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Change planning cadence']);
    await userEvent.keyboard('{Escape}');
    await userEvent.click(within(top).getByRole('button', { name: 'Plan the next stretch' }));
    await planning();
  });

  it('says when the stretch’s planning is set', async () => {
    await inFull(layout, {
      now: '2026-12-26T18:00:00Z',
      seed: async (w) => {
        await seed(w);
        await w.create('task', { kind: 'planning', title: 'Plan Jan 1 to Mar 31', plans: ['stretch:2027-01-01'] }, 'planning:stretch:2027-01-01');
        // Sunday, Dec 27 at 9am in Chicago.
        await w.create('time_block', { task_id: 'planning:stretch:2027-01-01', start: '2026-12-27T15:00:00Z', end: '2026-12-27T15:45:00Z', tz: 'America/Chicago' });
      },
    });
    expect(await head()).toHaveTextContent('Planning: Sun Dec 27, 9am');
  });

  it('offers Keep planning the stretch once planning is under way', async () => {
    writeFlow({ begun: true, step: 2 });
    await inFull(layout);
    expect(await within(await head()).findByRole('button', { name: 'Keep planning the stretch' })).toBeVisible();
  });

  it('never planned, asks at once for a first plan of this stretch from today', async () => {
    await inFull(layout, { seed: unplanned });
    const top = await head();
    expect(top).toHaveTextContent('Nov 2 to Dec 31');
    await userEvent.click(within(top).getByRole('button', { name: 'Plan your first stretch' }));
    await planning();
  });

  it('before the first stretch starts, shows it with Plan your first stretch', async () => {
    await inFull(layout, { seed: async (w) => (await unplanned(w), updateSettings(w, { plan_cadence: { every: 1, unit: 'quarters', anchor: '2026-11-03' } })) });
    const top = await head();
    expect(top).toHaveTextContent('Next stretch, Nov 3 to Dec 31');
    expect(top).toHaveTextContent('Starts Tue Nov 3');
    expect(within(top).getByRole('button', { name: 'Plan your first stretch' })).toBeVisible();
  });

  it('with the next stretch planned, lists it at the foot and has nothing to plan', async () => {
    await inFull(layout, { seed: async (w) => (await seed(w), updateSettings(w, { plan_stretch: { last_planned: '2027-01-01' } })) });
    const next = await section('Next stretch, Jan 1 to Mar 31');
    expect(within(next).getByText('First loaf')).toBeVisible();
    expect(within(await head()).queryByRole('button', { name: /^Plan / })).toBeNull();
    await userEvent.click(await more());
    expect(screen.getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Change planning cadence']);
  });

  it('with no set cadence, a stretch set by hand ends on its date, and its last week offers the next', async () => {
    const pinned = async (w: Writer) => (await seed(w), updateSettings(w, { plan_cadence: null, plan_stretch: { last_planned: '2026-10-01', one_offs: [{ start: '2026-10-01', end: '2026-12-31' }] } }));
    await inFull(layout, { seed: pinned });
    expect(await head()).toHaveTextContent('Ends Thu Dec 31');
    expect(within(await head()).queryByRole('button', { name: /^Plan / })).toBeNull();
    cleanup();
    await inFull(layout, { seed: pinned, now: '2026-12-26T18:00:00Z' });
    await userEvent.click(await within(await head()).findByRole('button', { name: 'Plan the next stretch' }));
    await planning();
  });

  it('with no set cadence and the last stretch over, says so and offers the next', async () => {
    await inFull(layout, {
      seed: async (w) => (await seed(w), updateSettings(w, { plan_cadence: null, plan_stretch: { last_planned: '2026-07-01', one_offs: [{ start: '2026-07-01', end: '2026-09-30' }] } })),
    });
    const top = await head();
    expect(within(top).getByText('No stretch now')).toBeVisible();
    expect(within(top).getByRole('button', { name: 'Plan the next stretch' })).toBeVisible();
    expect(within(top).queryByRole('button', { name: 'Plan your first stretch' })).toBeNull();
    expect(within(top).queryByRole('button', { name: 'About stretches' })).toBeNull();
  });

  it('a one off opens its popup and a practice opens the practice', async () => {
    await inFull(layout, { seed: withOneOff });
    const oneOffs = await section('One offs');
    await userEvent.click(within(oneOffs).getByRole('button', { name: 'Renew the passport, Nov 20' }));
    expect(await screen.findByRole('dialog', { name: 'Renew the passport' })).toBeVisible();
    await userEvent.keyboard('{Escape}');
    expect(within(oneOffs).getByRole('button', { name: 'Renew the passport, Nov 20' })).toHaveFocus();
    await userEvent.click(within(await section('Practices')).getByRole('button', { name: /^Stretch/ }));
    expect(await screen.findByRole('dialog', { name: 'Stretch' })).toBeVisible();
  });
});

it('on phone, a project opens its page over the current plan, starting with its tasks, and back says where it goes', async () => {
  await inFull('phone');
  await userEvent.click(within(await section('Projects')).getByRole('button', { name: /^Bake a sourdough loaf, Overdue/ }));
  expect(await title('Bake a sourdough loaf')).toBeVisible();
  expect(screen.getAllByRole('heading', { level: 2 })[0]).toHaveAccessibleName(/^Milestone: Make a starter/);
  await userEvent.click(screen.getByRole('button', { name: 'Back to Current plan' }));
  expect(await title('Current plan')).toBeVisible();
});

it('on desktop, a project opens in place, starting with its tasks', async () => {
  await inFull('desktop');
  const row = within(await section('Projects')).getByRole('button', { name: /^Bake a sourdough loaf, Overdue/ });
  expect(row).toHaveAttribute('aria-expanded', 'false');
  await userEvent.click(row);
  expect(row).toHaveAttribute('aria-expanded', 'true');
  expect(await screen.findByRole('heading', { level: 2, name: /^Milestone: Make a starter/ })).toBeVisible();
  // One text, which VoiceOver reads whole: WebKit on iOS gives each text node an element.
  for (const due of screen.getAllByText('due Jun 30')) expect(due.childNodes).toHaveLength(1);
  expect(screen.getByText('Milestone: Make a starter was due Oct 25').lastChild).toHaveTextContent('Milestone: Make a starter was due Oct 25');
  expect(screen.getByRole('button', { name: 'Feed the starter' })).toBeVisible();
  await userEvent.click(row);
  expect(screen.queryByRole('heading', { level: 2, name: /^Milestone: Make a starter/ })).toBeNull();
});

it('on desktop, a project open in place stays in the current plan as a change takes it out, until it’s shut', async () => {
  const t = await inFull('desktop');
  const row = () => screen.findByRole('button', { name: /^Bake a sourdough loaf, / });
  await userEvent.click(await row());
  await t.write((w) => w.set('milestone', 'm1', { due: '2027-01-05' }));
  await screen.findByRole('group', { name: /^Milestone: Make a starter/ });
  await waitFor(async () => expect(await row()).toHaveAccessibleName(/Jan 5/));
  expect(await row()).toHaveAttribute('aria-expanded', 'true');
  await userEvent.click(await row());
  await waitFor(() => expect(screen.queryByRole('button', { name: /^Bake a sourdough loaf, / })).toBeNull());
});

it('on desktop, a project moved to another goal from its settings goes among that goal’s, still open, with focus on its row', async () => {
  const t = await inFull('desktop');
  await userEvent.click(within(await section('Projects')).getByRole('button', { name: /^Bake a sourdough loaf, / }));
  await userEvent.click(await screen.findByRole('button', { name: 'Edit Bake a sourdough loaf' }));
  await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Goal' }), 'Paint the house');
  await userEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(async () => expect((await t.db.all("SELECT objective_id FROM project WHERE id = 'p1'"))[0]).toEqual({ objective_id: 'g3' }));
  await waitFor(async () => expect(within(await section('Projects')).getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['Run a 10k', 'Paint the house']));
  const row = screen.getByRole('button', { name: /^Bake a sourdough loaf, / });
  expect(row).toHaveAttribute('aria-expanded', 'true');
  await waitFor(() => expect(row).toHaveFocus());
});

describe('This week in the current plan', () => {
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
    it("gives each aim's time this week and each practice's", async () => {
      await inFull(layout, { seed: week });
      const projects = await section('Projects');
      expect(names(projects)[0]).toBe('Bake a sourdough loaf, Overdue. Make a starter, 8 days late. 3 tasks. 2h of 4h this week · 1h more planned. Runs past Dec 31');
      expect(rows(projects)[0]).toHaveTextContent('2h of 4h this week · 1h more planned');
      // A project with no aim has no week line.
      expect(names(projects)[1]).not.toMatch(/this week/);
      // Its meter is drawn on desktop: done, then planned, against the aim's tick. Its words are the row's.
      const meter = rows(projects)[0]!.querySelector('.staim');
      if (layout === 'phone') expect(meter).toBeNull();
      else {
        expect(meter).toHaveAttribute('aria-hidden', 'true');
        for (const part of ['.stdone', '.stplanned', '.stmtick']) expect(meter!.querySelector(part)).not.toBeNull();
      }
      const stretch = within(await section('Practices')).getByRole('button', { name: /^Stretch, / });
      expect(stretch).toHaveAccessibleName('Stretch, 15m every day, around 7am, 15m of 1h 45m this week');
      expect(stretch).toHaveTextContent('15m of 1h 45m');
    });

    it('says when it is, whether it’s planned, and what’s due', async () => {
      await inFull(layout, { seed: quiet });
      const card = await section('This week');
      expect(card).toHaveTextContent('Nov 2 to 8 · Not planned');
      expect(card).toHaveTextContent('Due: Bake a test loaf, Fri Nov 6, and 1 more');
      expect(within(card).queryByRole('button', { name: /missed/ })).toBeNull();
      cleanup();
      await inFull(layout);
      expect(await section('This week')).toHaveTextContent('Nothing due');
    });

    it('opens Today’s Unscheduled from what was missed', async () => {
      await inFull(layout, { seed: week });
      const card = await section('This week');
      expect(card).toHaveTextContent('Nov 2 to 8 · Planned');
      await userEvent.click(within(card).getByRole('button', { name: '1 missed block' }));
      // Today's strip on phone, and its own list on desktop.
      expect(await screen.findByRole('region', { name: 'Today' })).toBeVisible();
      expect((await screen.findAllByText('Shape the dough')).length).toBeGreaterThan(0);
    });
  });

  it('comes before the projects on phone, and opens Today', async () => {
    await inFull('phone', { seed: quiet });
    const card = await section('This week');
    expect(card.compareDocumentPosition(await section('Projects')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await userEvent.click(within(card).getByRole('button', { name: 'This week, Nov 2 to 8, Not planned. Today' }));
    expect(await screen.findByRole('region', { name: 'Today' })).toBeVisible();
  });

  it('opens Week on desktop', async () => {
    await inFull('desktop', { seed: quiet });
    await userEvent.click(within(await section('This week')).getByRole('button', { name: 'This week, Nov 2 to 8, Not planned. Open Week' }));
    expect(await screen.findByRole('region', { name: 'Week' })).toBeVisible();
  });
});

describe('Links to Plan', () => {
  describe.each(['desktop', 'phone'] as const)('on %s', (layout) => {
    it('to a practice opens its popup over its goal, which stays once the practice moves or is dropped', async () => {
      await plan(layout, { params: { show: 'pr1' } });
      const popup = await screen.findByRole('dialog', { name: 'Stretch' });
      expect(within(popup).getByRole('slider', { name: 'Each session' })).toBeVisible();
      await userEvent.selectOptions(within(popup).getByLabelText('Goal'), 'Run a 10k');
      await userEvent.click(within(popup).getByRole('button', { name: 'Save' }));
      expect(await title('Run a 10k')).toBeVisible();
      await userEvent.click(within(await section('Practices')).getByRole('button', { name: /^Stretch/ }));
      await userEvent.click(within(await screen.findByRole('dialog', { name: 'Stretch' })).getByRole('button', { name: 'Drop practice' }));
      expect(await screen.findByText('Dropped Stretch.')).toBeVisible();
      await waitFor(() => expect(screen.queryByRole('region', { name: 'Practices' })).toBeNull());
      expect(await title('Run a 10k')).toBeVisible();
    });

    it('to a goal opens it, and to one dropped or gone says so', async () => {
      await plan(layout, { params: { show: 'g2' } });
      expect(await title('Run a 10k')).toBeVisible();
      cleanup();
      await plan(layout, { params: { show: 'g9' } });
      expect(await screen.findByText('This goal is no longer active.')).toBeVisible();
    });

    it('to a project and to a goal’s own tasks opens their pages', async () => {
      await plan(layout, { params: { project: 'p1' } });
      expect(await title('Bake a sourdough loaf')).toBeVisible();
      cleanup();
      await plan(layout, { params: { backlog: 'g1' } });
      expect(await screen.findByRole('heading', { level: 1, name: /Learn to bake bread/ })).toBeVisible();
    });
  });
});
