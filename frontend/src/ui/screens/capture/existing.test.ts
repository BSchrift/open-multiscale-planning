import { describe, expect, it, vi } from 'vitest';
import type { Practice, Project, Task } from '../../../core/types';
import { openFindable, search } from './existing';

const task = (id: string, title: string, fields: Partial<Task>): Task => ({ id, title, ...fields }) as Task;
const project = (id: string, title: string): Project => ({ id, title, state: 'active' }) as Project;

describe('search as you type', () => {
  // On five years of data, folding every open task's words again at each key was nearly all a search took, and the key
  // waited for it.
  it("folds each task's words once, however many keys are typed", () => {
    let read = 0;
    const task = {
      key: 't1',
      get title() {
        read++;
        return 'Buy paint';
      },
      kind: 'inbox' as const,
      meta: '',
      group: 'Inbox',
    };
    const found = { free: 0, todo: [], other: [task] };
    const matches = (typed: string) => search(found, typed).flatMap((g) => g.tasks).length;
    expect(matches('b')).toBe(1);
    const once = read;
    expect(['bu', 'buy', 'buy p', 'buy x'].map(matches)).toEqual([1, 1, 1, 0]);
    expect(read).toBe(once);
  });

  // Each opening reads the tasks again, nearly all as they were, and folding five years of them took longer than the gap
  // between two of a quick typist's keys.
  it('folds a text once, though Capture opens again on tasks read anew', () => {
    const opened = () => openFindable(['Sharpen the chisels', 'Oil the bench'].map((title, i) => task(`s${i}`, title, { kind: 'inbox', notes: `Note ${i} on tools` })), [], [], []);
    const titles = (typed: string) => search(opened(), typed).flatMap((g) => g.tasks.map((t) => t.title));
    expect(titles('ben')).toEqual(['Oil the bench']);
    const lower = vi.spyOn(String.prototype, 'toLowerCase');
    try {
      expect(titles('ben')).toEqual(['Oil the bench']);
      // Only what's typed.
      expect(lower).toHaveBeenCalledTimes(1);
    } finally {
      lower.mockRestore();
    }
  });
});

describe('search', () => {
  const found = openFindable(
    [
      task('t1', 'Stretch', { kind: 'inbox' }),
      task('t2', 'Stretch before the run', { kind: 'one_off' }),
      task('t3', 'Stretch the canvas', { kind: 'project', project_id: 'p1' }),
      task('t4', 'Stretch the frame', { kind: 'project', project_id: 'p2' }),
    ],
    [project('p1', 'Paint the fence'), project('p2', 'Build a frame')],
    [],
    [{ id: 'pr', title: 'Stretch', state: 'active', target_min: 20, per: 'day' } as Practice],
  );
  const labels = (first?: string) => search(found, 'stretch', first).map((g) => g.label);

  it('lists the Inbox, One offs, then projects by name, and practices last', () => {
    expect(labels()).toEqual(['Inbox', 'One offs', 'Build a frame', 'Paint the fence', 'Practices']);
  });

  it('lists the place a form adds to first, with practices still last', () => {
    expect(labels('Paint the fence')).toEqual(['Paint the fence', 'Inbox', 'One offs', 'Build a frame', 'Practices']);
    expect(labels('One offs')).toEqual(['One offs', 'Inbox', 'Build a frame', 'Paint the fence', 'Practices']);
    // A place with nothing that matches changes nothing.
    expect(labels('Grow vegetables, Backlog')).toEqual(labels());
  });
});
