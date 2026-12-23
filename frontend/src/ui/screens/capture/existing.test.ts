import { describe, expect, it } from 'vitest';
import type { Practice, Project, Task } from '../../../core/types';
import { openFindable, search } from './existing';

const task = (id: string, title: string, fields: Partial<Task>): Task => ({ id, title, ...fields }) as Task;
const project = (id: string, title: string): Project => ({ id, title, state: 'active' }) as Project;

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
