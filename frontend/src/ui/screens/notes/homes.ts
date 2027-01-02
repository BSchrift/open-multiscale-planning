// What a note can belong to: every goal, project and practice still going. Apart from the search over them
// (HomePicker.tsx), since Capture, which the app's first chunk carries, asks for them too.

import { useMemo } from 'react';
import { isBacklog } from '../../../core/backlog';
import type { Clock } from '../../../core/clock';
import type { Sql } from '../../../core/db';
import { projectWhens } from '../../../core/projectWhen';
import { listRecords } from '../../../core/records';
import type { MemoHome } from '../../../core/types';
import { useQuery } from '../../app/store';

export interface HomeOption {
  key: string;
  label: string;
  /** What it is, said after its name: "Project · Home". */
  type: string;
  /** When a project is, such as This stretch. */
  when?: string | undefined;
  home: MemoHome | null;
  /** Inbox, to make the note a task, in Belongs to. */
  inbox?: true;
}

export const homeKey = (home: MemoHome | null | undefined) => (home ? `${home.type}:${home.id}` : 'own');

/** Every goal not archived, every project still running and every practice not ended, by type, with names. */
export async function loadHomes(sql: Sql, clock: Clock): Promise<HomeOption[]> {
  const whens = await projectWhens(sql, clock);
  const goals = (await listRecords(sql, 'objective')).filter((g) => g.state !== 'archived').sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity) || a.title.localeCompare(b.title));
  const goal = new Map(goals.map((g) => [g.id, g.title]));
  const projects = (await listRecords(sql, 'project')).filter((p) => !isBacklog(p) && (p.state === 'active' || p.state === 'paused'));
  const practices = (await listRecords(sql, 'practice')).filter((p) => p.state !== 'ended');
  const under = (id: string | null | undefined) => (id && goal.get(id) ? ` · ${goal.get(id)}` : '');
  const byTitle = <T extends { title: string }>(list: T[]) => [...list].sort((a, b) => a.title.localeCompare(b.title));
  return [
    ...goals.map((g): HomeOption => ({ key: `objective:${g.id}`, label: g.title, type: 'Goal', home: { type: 'objective', id: g.id } })),
    ...byTitle(projects).map((p): HomeOption => ({ key: `project:${p.id}`, label: p.title, type: `Project${under(p.objective_id)}`, when: whens.get(p.id), home: { type: 'project', id: p.id } })),
    ...byTitle(practices).map((p): HomeOption => ({ key: `practice:${p.id}`, label: p.title, type: `Practice${under(p.objective_id)}`, home: { type: 'practice', id: p.id } })),
  ];
}

export function useHomes(): HomeOption[] | undefined {
  return useQuery(loadHomes, []).data;
}

/**
 * The names of the homes a note can have, by homeKey. A note whose home is finished, dropped, archived, ended or gone, or
 * of a type a newer app made, isn't in it, so it reads as no home: the note outlives its home.
 */
export function useHomeNames(): ReadonlyMap<string, string> | undefined {
  const homes = useHomes();
  return useMemo(() => homes && new Map(homes.map((o) => [o.key, o.label])), [homes]);
}
