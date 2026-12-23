import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { ensureBacklog } from '../../../core/backlog';
import { fixedClock } from '../../../core/clock';
import { getRecord } from '../../../core/records';
import type { Writer } from '../../../core/records';
import { LATER_KEY } from '../../app/laterSetting';
import { renderScreen } from '../../app/testing';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

// The harness clock is Monday Nov 2, 2026, in Chicago.
async function bread(w: Writer) {
  await w.create('objective', { title: 'Learn to bake bread', state: 'active' }, 'g1');
  const project_id = await ensureBacklog(w, 'g1', fixedClock('2026-10-20T12:00:00Z'));
  let order = 0;
  const add = (id: string, title: string, estimate_min: number, later?: { later_until: string | null }) =>
    w.create('task', { kind: 'project', project_id, title, estimate_min, order: ++order, ...(later ? { later_on: '2026-10-20', ...later } : {}) }, id);
  await add('focaccia', 'Ask Sam for his focaccia recipe', 20);
  await add('shaping', 'Watch a shaping video', 60, { later_until: '2026-11-02' });
  await add('class', 'Try a sourdough class', 120, { later_until: '2027-01-04' });
  await add('oven', 'Look at bread ovens', 30, { later_until: null });
}

const open = async () => {
  const t = await renderScreen('goals', { seed: bread });
  await userEvent.click(await screen.findByRole('button', { name: /^Learn to bake bread/ }));
  await userEvent.click(await screen.findByRole('button', { name: /^No project, / }));
  return t;
};
const live = () => within(screen.getByRole('group', { name: 'Tasks in Learn to bake bread, No project' }));
const fold = () => screen.getByRole('button', { name: /^Later, / });

describe("Later in a goal's backlog", () => {
  it('folds Later tasks into a closed group under the rest, and one back today says so', async () => {
    await open();
    expect(live().getAllByRole('checkbox').map((c) => c.getAttribute('aria-label'))).toEqual(['Ask Sam for his focaccia recipe done', 'Watch a shaping video done']);
    const rowOf = (title: string) => screen.getByRole('button', { name: title }).closest('.taskline')!;
    expect(rowOf('Watch a shaping video')).toHaveTextContent('Back today, 1hBack today, 1 hour');
    expect(fold()).toHaveAccessibleName('Later, 2');
    expect(fold()).toHaveTextContent(/^Later2$/);
    await userEvent.click(fold());
    const group = within(screen.getByRole('group', { name: 'Later in Learn to bake bread, No project' }));
    expect(group.getAllByRole('checkbox').map((c) => c.getAttribute('aria-label'))).toEqual(['Try a sourdough class done', 'Look at bread ovens done']);
    expect(rowOf('Try a sourdough class')).toHaveTextContent('Until Mon Jan 4, 2027, 2hUntil Monday, January 4, 2027, 2 hours');
  });

  it('Bring back puts a task back among the rest, focus on the next Bring back', async () => {
    const t = await open();
    await userEvent.click(fold());
    await userEvent.click(screen.getByRole('button', { name: 'Bring back: Try a sourdough class' }));
    expect(await screen.findByText('Brought back Try a sourdough class.')).toBeVisible();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Bring back: Look at bread ovens' })).toHaveFocus());
    expect(await getRecord(t.db, 'task', 'class')).toMatchObject({ later_on: null, later_until: null });
    expect(live().getByRole('checkbox', { name: 'Try a sourdough class done' })).toBeInTheDocument();
  });

  it("a row's right-click sets Later, and the popup has Later on a backlog task", async () => {
    const t = await open();
    const row = live().getByRole('checkbox', { name: 'Ask Sam for his focaccia recipe done' }).closest('.taskline')!;
    expect(fireEvent.contextMenu(row, { clientX: 200, clientY: 300 })).toBe(false);
    const menu = await screen.findByRole('menu', { name: 'Ask Sam for his focaccia recipe' });
    // The first row moves only down, as its handle's menu offers.
    expect(within(menu).getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['Move down', 'Later']);
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Later' }));
    await userEvent.click(within(await screen.findByRole('menu', { name: 'Later' })).getByRole('menuitem', { name: 'No day' }));
    expect(await screen.findByText('Moved Ask Sam for his focaccia recipe to Later.')).toBeVisible();
    await waitFor(() => expect(fold()).toHaveAccessibleName('Later, 3'));
    expect(await getRecord(t.db, 'task', 'focaccia')).toMatchObject({ later_on: '2026-11-02', later_until: null, project_id: 'backlog:g1' });

    await userEvent.click(live().getByRole('button', { name: 'Watch a shaping video' }));
    const popup = await screen.findByRole('dialog', { name: /Watch a shaping video/ });
    await userEvent.click(within(popup).getByRole('button', { name: 'Later' }));
    await userEvent.click(within(await screen.findByRole('menu', { name: 'Later' })).getByRole('menuitem', { name: 'Until Mon, Nov 9' }));
    await waitFor(async () => expect(await getRecord(t.db, 'task', 'shaping')).toMatchObject({ later_until: '2026-11-09' }));
  });

  it("ticking the last of the group done puts focus on the list's Show done, where it now waits", async () => {
    await open();
    await userEvent.click(fold());
    await userEvent.click(screen.getByRole('checkbox', { name: 'Try a sourdough class done' }));
    await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Look at bread ovens done' })).toHaveFocus());
    await userEvent.click(screen.getByRole('checkbox', { name: 'Look at bread ovens done' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Show 2 done in Learn to bake bread, No project' })).toHaveFocus());
  });

  it("in the Mac app, a row's menu and its handle's are macOS's own", async () => {
    const drawn: string[][] = [];
    const t = await renderScreen('goals', {
      seed: bread,
      showMenu: async (items) => {
        drawn.push(items.map((i) => ('label' in i ? i.label : '')));
        return 'down';
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: /^Learn to bake bread/ }));
    await userEvent.click(await screen.findByRole('button', { name: /^No project, / }));
    await userEvent.click(screen.getByRole('button', { name: 'Reorder Ask Sam for his focaccia recipe, 1 of 2' }));
    expect(await screen.findByText('Moved Ask Sam for his focaccia recipe to 2 of 2.')).toBeVisible();
    expect(screen.queryByRole('menu')).toBeNull();
    fireEvent.contextMenu(screen.getByRole('button', { name: 'Watch a shaping video' }));
    expect(drawn).toEqual([['Move Down'], ['Move Down', '', 'Later']]);
    expect(await getRecord(t.db, 'task', 'focaccia')).toBeTruthy();
  });

  it('with the setting off, lists them all as ordinary tasks', async () => {
    localStorage.setItem(LATER_KEY, 'false');
    await open();
    expect(live().getAllByRole('checkbox')).toHaveLength(4);
    expect(screen.queryByRole('button', { name: /^Later, / })).toBeNull();
  });
});
