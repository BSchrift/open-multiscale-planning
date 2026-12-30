// The places a captured task can go, as PlacePicker lists them: everywhere, for Send to, and just the projects, for Make it
// a…'s Task in a project. A place's key is what Capture keeps: '' for the Inbox, 'oneoffs', 'b:' and a goal's id for its
// backlog, or a project's id, with '/' and a milestone's after it.

import { backlogTitle } from '../../../core/backlog';
import type { Milestone, Objective, Project } from '../../../core/types';
import type { PlaceGroup, PlaceOption } from '../../components/editors/PlacePicker';

export const ONE_OFFS = 'oneoffs';
/** A goal's backlog in the Send to choice: `b:<goal id>`. */
export const BACKLOG = 'b:';

export const placeKey = (where: string, milestone: string | null) => (milestone ? `${where}/${milestone}` : where);
/** The project, or other place, and its milestone. */
export const readPlace = (key: string): [where: string, milestone: string | null] => {
  const at = key.indexOf('/');
  return at < 0 ? [key, null] : [key.slice(0, at), key.slice(at + 1)];
};

interface Places {
  projects: readonly Project[];
  /** Open ones, in the order to list them under their project. */
  milestones: readonly Milestone[];
  goals: readonly Objective[];
  whens: ReadonlyMap<string, string>;
}

const listed = (projects: readonly Project[], { milestones, whens }: Places): PlaceOption[] =>
  projects.flatMap((p) => [
    { key: p.id, label: p.title, kind: 'project' as const, when: whens.get(p.id) },
    ...milestones
      .filter((m) => m.project_id === p.id)
      .map((m) => ({ key: placeKey(p.id, m.id), label: `${p.title}, ${m.title}`, shown: m.title, said: `${m.title}, in ${p.title}`, kind: 'milestone' as const, under: p.id, when: whens.get(p.id) })),
  ]);

export const projectPlaces = (o: Places): PlaceGroup[] => [{ key: 'projects', label: 'Projects', options: listed(o.projects, o) }];

/** The Inbox and One offs, each goal over its projects and its own tasks, then the projects with no goal. */
export function allPlaces(o: Places): PlaceGroup[] {
  const goals = [...o.goals].sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity) || (a.id < b.id ? -1 : 1));
  const loose = o.projects.filter((p) => !goals.some((g) => g.id === p.objective_id));
  return [
    {
      key: 'near',
      options: [
        { key: '', label: 'Inbox' },
        { key: ONE_OFFS, label: 'One offs' },
      ],
    },
    ...goals.map((g) => ({
      key: g.id,
      label: g.title,
      options: [
        ...listed(
          o.projects.filter((p) => p.objective_id === g.id),
          o,
        ),
        { key: `${BACKLOG}${g.id}`, label: backlogTitle(g.title), shown: 'No project' },
      ],
    })),
    ...(loose.length ? [{ key: 'loose', label: 'No goal', options: listed(loose, o) }] : []),
  ];
}
