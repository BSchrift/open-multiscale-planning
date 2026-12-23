// What's outside this stretch, which shows until it's hidden. The lede line says how much there is, and is the toggle
// that hides it and shows it again; the end of the list repeats it. Hidden, work that needs you stays; the rest folds in
// place under its milestone, counted, and a project with nothing that needs you goes whole, with its count at the end of
// the list. Shown again, the end of the list links to where tasks opened, above it. Both toggles are one state, kept for
// the week on this device, so a new week starts with everything showing. Focus stays on the button pressed, nothing
// scrolls by itself, and a live region says once where the tasks opened.

import { useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { formatDate } from '../../../../core/dates';
import type { LocalDate } from '../../../../core/types';
import { plural } from '../../../../core/words';
import { useNav } from '../../../app/nav';
import { useStickyState } from '../../../app/store';
import { useToast } from '../../../components/Toast';
import type { PickGroup, PickProject, PickView } from './model';
import { Button } from '../../../components/ds/Button';
import { Icon } from '../../../components/ds/Icon';

/** A fold's key: a group's own key repeats across projects, as Done and Needs a new time do. */
export const foldKey = (s: PickProject, g: PickGroup) => `${s.plan.project.id}:${g.key}`;

export function useOutside(view: PickView, week: LocalDate) {
  const [open, setOpen] = useStickyState<boolean>(`pick.outside.${week}`, true);
  // Folds opened or closed one at a time, until the toggle sets them all.
  const [folds, setFolds] = useState<Record<string, boolean>>({});
  const [said, setSaid] = useState('');
  // Each Later group opened this visit, One offs' and a backlog's, since what's in it was put off.
  const [later, setLater] = useState<Record<string, boolean>>({});
  // Each project under Other projects, and each goal's backlog group, closed this visit, until the toggle shows them all.
  const [closed, setClosed] = useState<Record<string, boolean>>({});
  // What showed by itself this visit stays, so nothing leaves under the pointer once it stops needing you.
  const seen = useRef(new Set<string>());
  for (const p of view.projects) {
    if (p.shown) seen.current.add(p.plan.project.id);
    for (const g of p.groups) if (!g.folded) seen.current.add(foldKey(p, g));
  }
  const filter = view.filter;
  /** Stays when the toggle hides the rest. */
  const own = (s: PickProject) => !filter || seen.current.has(s.plan.project.id);
  const foldable = (s: PickProject, g: PickGroup) => filter && g.folded && own(s) && !seen.current.has(foldKey(s, g));
  const isOpen = (s: PickProject, g: PickGroup) => !foldable(s, g) || (folds[foldKey(s, g)] ?? open);
  const { n, where } = view.outside;
  return {
    open: filter && open,
    said,
    visible: (s: PickProject) => own(s) || (filter && open),
    foldable,
    isOpen,
    /** A row the toggle or a fold shows, which focus can be moved to. */
    revealed: (s: PickProject, g: PickGroup) => filter && (!own(s) || foldable(s, g)),
    setFold: (s: PickProject, g: PickGroup, to: boolean) => setFolds((f) => ({ ...f, [foldKey(s, g)]: to })),
    closed: (id: string) => !!closed[id],
    toggleClosed: (id: string) => setClosed((c) => ({ ...c, [id]: !c[id] })),
    laterOpen: (fold: string) => !!later[fold],
    toggleLater: (fold: string) => setLater((l) => ({ ...l, [fold]: !l[fold] })),
    /** Paused projects and those not started go with the toggle while there's one. */
    others: !filter || open || n === 0,
    toggle: () => {
      setOpen(!open);
      setFolds({});
      if (!open) setClosed({});
      setSaid(open ? '' : `Showing ${plural(n, 'more task', 'more tasks')}: ${where.map((w) => `${w.n} in ${w.title}`).join(', ')}.`);
    },
  };
}
export type Outside = ReturnType<typeof useOutside>;

/** '1 in their projects, 4 in Write a cookbook', hidden '1 folded in their projects', and when the earliest is due. */
export function outsideWords(view: PickView, open: boolean) {
  const { folded, where, earliest } = view.outside;
  const parts = [folded ? `${folded} ${open ? '' : 'folded '}in their projects` : '', ...where.filter((w) => w.hidden).map((w) => `${w.n} in ${w.title}`)].filter(Boolean);
  return { where: parts.join(', '), earliest: earliest ? ` Earliest due ${formatDate(earliest)}.` : '' };
}

/** The toggle's name, the same on both buttons. */
const toggleName = (view: PickView, open: boolean) => (open ? `Hide ${plural(view.outside.n, 'task')} outside this stretch` : `Show ${plural(view.outside.n, 'more task', 'more tasks')} outside this stretch`);

/** The lede: how many tasks show, how many of them, or how many more and where, are outside this stretch, and the toggle. */
export function Lede(props: { view: PickView; out: Outside; phone: boolean; descId: string }) {
  const { view, out, phone } = props;
  const all = [...view.projects.flatMap((p) => p.groups.flatMap((g) => g.rows)), ...view.backlogs.flatMap((b) => b.rows), ...view.oneOffs.rows].filter((r) => !r.done).length;
  const { n } = view.outside;
  const words = outsideWords(view, out.open);
  if (!view.filter) return null;
  const shown = out.open ? all : all - n;
  const more = out.open ? n : `${n} more`;
  return (
    <div className="plede">
      <p className="small">
        <strong>{plural(shown, 'task')}</strong>
        {n === 0 ? ', all in this stretch.' : phone ? ` · ${more} outside this stretch` : <>, this stretch first · <strong>{more}</strong>{` outside it${out.open ? '' : `: ${words.where}`}`}</>}
      </p>
      {n > 0 && (
        <>
          <span id={props.descId} className="sr">
            {`${words.where}.${words.earliest}`}
          </span>
          <Button size="compact" type="button" aria-expanded={out.open} aria-label={toggleName(view, out.open)} aria-describedby={props.descId} onClick={out.toggle}>
            {out.open ? 'Hide' : 'Show'}
          </Button>
        </>
      )}
    </div>
  );
}

/** The end of the list: the toggle again, and once it has shown what was hidden, links to where tasks opened, above it. */
export function EndToggle(props: { view: PickView; out: Outside; descId: string }) {
  const { view, out } = props;
  const { n, where } = view.outside;
  if (!view.filter || n === 0) return null;
  const words = outsideWords(view, out.open);
  const cant = view.others.map((o) =>
    o.plan.project.state === 'paused' ? `${o.plan.project.title} is paused, so it can't be planned.` : `${o.plan.project.title} starts ${formatDate(o.plan.project.start)}, so it can't be planned yet.`,
  );
  // Focus moves to the first task that opened there; the row takes focus without being a tab stop.
  const goTo = (id: string) => {
    const row = document.querySelector<HTMLElement>(`[data-project="${id}"] li[data-revealed]`);
    row?.scrollIntoView?.({ block: 'center' });
    row?.focus({ preventScroll: true });
  };
  const links: ReactNode[] = where.map((w, i) => (
    <span key={w.id}>
      {i > 0 && <span aria-hidden="true"> · </span>}
      <button className="link small" type="button" aria-label={`Go to ${w.title}`} onClick={() => goTo(w.id)}>
        {w.title}
      </button>
    </span>
  ));
  return (
    <div className="pend">
      <button className="endtog" type="button" aria-expanded={out.open} aria-describedby={props.descId} onClick={out.toggle}>
        <span className="foldc" aria-hidden="true">
          <Icon name={out.open ? 'chevron-down' : 'chevron-right'} size={16} />
        </span>
        {toggleName(view, out.open)}
      </button>
      {out.open ? (
        out.said && <p className="small">They opened above: {links}</p>
      ) : (
        <p className="small">{`${where.map((w) => `${w.title} ${w.n}`).join(', ')}.${words.earliest} ${cant.join(' ')}`}</p>
      )}
    </div>
  );
}

/** That no stretch is planned yet, so nothing is outside it, with the way to plan one. And planned milestones with nothing under them. */
export function StretchLine(props: { view: PickView }) {
  const { view } = props;
  const nav = useNav();
  const toast = useToast();
  if (view.why === 'no cadence') return null;
  if (view.why) {
    const st = view.why.unplanned;
    return (
      <p className="pstretch small">
        {`${formatDate(st.start)} to ${formatDate(st.end)} isn't planned yet. `}
        <button
          className="link small"
          type="button"
          onClick={() => {
            nav.go('plan');
            toast.show('Planning saved.');
          }}
        >
          Plan this stretch
        </button>
      </p>
    );
  }
  if (!view.noTasks) return null;
  return <p className="pstretch small">{`${view.noTasks === 1 ? '1 planned milestone has' : `${view.noTasks} planned milestones have`} no tasks yet.`}</p>;
}
