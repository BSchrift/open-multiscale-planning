import { projectWhens } from '../../core/projectWhen';
import { useQuery } from '../app/store';

const NONE: ReadonlyMap<string, string> = new Map();

/** When each project still going is, such as This stretch, by its id, for a list it's picked from. Read only while on. */
export function useProjectWhens(on = true): ReadonlyMap<string, string> {
  return useQuery((sql, clock) => (on ? projectWhens(sql, clock) : Promise.resolve(NONE)), [on]).data ?? NONE;
}

/** A project's name and when it is on one line, for a list the system draws: "Garden shed · This stretch". */
export const titleWhen = (p: { id: string; title: string }, whens: ReadonlyMap<string, string>) => [p.title, whens.get(p.id)].filter(Boolean).join(' · ');
