// Pick's list, the same at both sizes: one list, not a card per project. A project's name is a heading over its tasks,
// which sit under their milestones, and a project outside this stretch says why it shows, in words, inside the
// heading. An overdue question sits on its milestone's line, or with two or more overdue the line over the list asks
// and the milestone's line is red text. Work that needs a new time is in its own group above (NewTime.tsx). A
// milestone outside this stretch with nothing that needs you folds in place, named and counted; opened, it stays on
// its line as Hide, and focus moves to the first task it showed. A project's heading carries its aim's meter. Then One
// offs; Other projects, the projects with no aim, nothing suggested and nothing that needs you, each one line with its
// task count until opened, in place; the projects that can't be planned now, and a dashed card when there's nothing to
// plan from. A project in the list itself never opens or closes.

import { Button } from '../../../components/ds/Button';
import { useEffect, useId, useRef } from 'react';
import type { ReactNode } from 'react';
import { useNav } from '../../../app/nav';
import { MilestoneDiamond } from '../../../components/MilestoneDiamond';
import { Pill } from '../../../components/Pill';
import { useToast } from '../../../components/Toast';
import { LATER_GROUP } from './model';
import type { PickGroup, PickProject, PickTask } from './model';
import { LaterGroup } from './LaterGroup';
import { CardAdder, OneOffAdder } from './Adders';
import type { AddingState } from './Adders';
import { LateHead, MilestoneLine } from './Overdue';
import { foldKey } from './Outside';
import type { Outside } from './Outside';
import { PickRow } from './PickRow';
import { AimMeter } from './WeekShape';
import type { PickProps } from './PickStep';
import type { Selection } from './Select';
import { Icon } from '../../../components/ds/Icon';
import { KindMark } from '../../../components/ds/Parts';
import { plural } from '../../../../core/words';

export interface ListProps extends PickProps {
  phone: boolean;
  select: Selection;
  adder: AddingState;
  out: Outside;
}

export function Rows(props: ListProps & { rows: PickTask[]; describedBy?: string; source?: string; revealed?: boolean }) {
  return (
    <ul className="picklist">
      {props.rows.map((r) => (
        <PickRow key={r.c.task.id} {...props} row={r} />
      ))}
    </ul>
  );
}

function Group(props: ListProps & { s: PickProject; group: PickGroup; head: string }) {
  const { group: g, s, out } = props;
  const foldable = out.foldable(s, g);
  const open = out.isOpen(s, g);
  const wrap = useRef<HTMLDivElement>(null);
  const foldRef = useRef<HTMLButtonElement>(null);
  // Opening a fold moves focus to the first task it showed; Hide gives it back to the fold, which stays where it was.
  const moving = useRef<'rows' | 'fold' | null>(null);
  useEffect(() => {
    const to = moving.current;
    moving.current = null;
    if (to === 'rows') wrap.current?.querySelector<HTMLElement>('li')?.focus();
    if (to === 'fold') foldRef.current?.focus();
  }, [open]);
  const ask = !!g.milestone && s.status.late?.id === g.milestone.id;
  if (!g.rows.length && !ask) return null;
  const { title } = s.plan.project;
  const tasks = plural(g.open, 'task');
  if (foldable && !open) {
    const rest = g.counts.slice(tasks.length).replace(/^, /, '');
    return (
      <div ref={wrap} className="pgroup">
        <button
          ref={foldRef}
          className="fold"
          type="button"
          data-fold={foldKey(s, g)}
          aria-expanded={false}
          aria-label={`Show ${tasks} in ${title}, outside this stretch: ${g.head}${rest ? `, ${rest}` : ''}`}
          onClick={() => {
            moving.current = 'rows';
            out.setFold(s, g, true);
          }}
        >
          <Icon name="chevron-right" size={16} className="foldc" />
          <span>
            <span className="foldh">Show {g.head}</span> · {g.counts}
          </span>
        </button>
      </div>
    );
  }
  // A row of a project in this stretch is described by the project's heading; one outside it says where it's from.
  const where = g.outside ? { source: `, ${title}, outside this stretch` } : { describedBy: props.head };
  const hide = foldable && (
    <Button
      ref={foldRef}
      variant="link" className="small foldhide"
      type="button"
      data-fold={foldKey(s, g)}
      aria-expanded
      aria-label={`Hide ${tasks} in ${title}`}
      onClick={() => {
        moving.current = 'fold';
        out.setFold(s, g, false);
      }}
    >
      Hide {tasks}
    </Button>
  );
  const head = g.late && g.milestone ? (
    <LateHead group={g} />
  ) : (
    <h4 className="gh">
      {g.isMs && (
        <>
          <MilestoneDiamond {...(g.state ? { state: g.state } : {})} />
          <span className="sr">Milestone:</span>{' '}
        </>
      )}
      {g.head}
    </h4>
  );
  return (
    <div ref={wrap} className="pgroup">
      {ask && props.view.overdue.length < 2 ? (
        <MilestoneLine {...props} plan={s.plan} milestone={g.milestone!} group={g} outside={!s.inStretch} />
      ) : ask ? (
        // Asked about by the line over the list, so here it's its name and state, which Need you can go to.
        <div className="msl" data-ask={g.milestone!.id} tabIndex={-1}>
          {head}
        </div>
      ) : hide ? (
        <div className="msl">
          {head}
          {hide}
        </div>
      ) : (
        head
      )}
      {g.rows.length > 0 && <Rows {...props} rows={g.rows} {...where} revealed={out.revealed(s, g)} />}
    </div>
  );
}

/**
 * A project's name after its mark, with the reason it shows when it's outside this stretch: shown as a tag, read as part
 * of the name.
 */
export function ProjectSection(props: ListProps & { s: PickProject }) {
  const { s, phone, out } = props;
  const { project } = s.plan;
  const head = `ph-${project.id}`;
  if (!s.listed || !out.visible(s)) return null;
  // A task added to a folded milestone, not in the week, stays folded: focus goes to the fold, which counts it.
  const folded = (milestone: string | null) => {
    const g = s.groups.find((x) => x.key === (milestone ?? 'none'));
    return !!g && out.foldable(s, g) && !out.isOpen(s, g);
  };
  const toFold = (milestone: string | null) =>
    setTimeout(() => document.querySelector<HTMLElement>(`[data-fold="${project.id}:${milestone ?? 'none'}"]`)?.focus());
  return (
    <section className="pproj" aria-label={project.title} data-project={project.id}>
      <h3 className="pph">
        {/* Its rows are described by its name alone, not the aim's figures. */}
        <span className="pn" id={head}>
          <KindMark kind="project" />
          {project.title}
        </span>
        {s.reason && (
          <>
            <span className="reasons" aria-hidden="true">
              <Pill tone="reason">{s.reason.word}</Pill>
              {!phone && s.reason.outside && <Pill tone="reason">Outside this stretch</Pill>}
            </span>
            <span className="sr">, {s.reason.sr}</span>
          </>
        )}
        {s.aim && (
          <span className="ppaim">
            <AimMeter aim={s.aim} />
          </span>
        )}
      </h3>
      {/* On phone the name's line keeps to 44px as it sticks, so this goes under it. */}
      {phone && s.reason?.outside && (
        <span className="outpill" aria-hidden="true">
          <Pill tone="reason">Outside this stretch</Pill>
        </span>
      )}
      {s.groups.map((g) => (
        <Group key={g.key} {...props} group={g} head={head} />
      ))}
      {s.groups.length === 0 && <p className="small quiet emptyline">No open tasks.</p>}
      {/* On phone the bottom bar's + adds to the project under the sticky name, so only its form shows here. */}
      {!props.select.on && <CardAdder {...props} plan={s.plan} links={!phone} folded={folded} toFold={toFold} />}
    </section>
  );
}

/** One offs, never folded: those this week, then the rest, and what's still in the Inbox, with a way back to it. */
export function OneOffsSection(props: ListProps) {
  const { view } = props;
  const nav = useNav();
  const n = view.inbox;
  return (
    <section className="pproj oo" aria-label="One offs">
      <h3 className="pph">
        <span className="pn">One offs</span>
      </h3>
      {view.oneOffs.groups.map((g) =>
        g.later ? (
          <LaterGroup key={g.key} {...props} fold={LATER_GROUP} rows={g.rows} open={g.open ?? 0} counts={g.counts ?? ''} />
        ) : (
          <div key={g.key} className="pgroup">
            <h4 className="gh">{g.head}</h4>
            <Rows {...props} rows={g.rows} />
          </div>
        ),
      )}
      {!view.oneOffs.groups.some((g) => !g.later) && !props.tags.filter && <p className="small quiet emptyline">Nothing due this week.</p>}
      {n > 0 && (
        <p className="pinbox small">
          {n} to sort in Inbox{' '}
          <Button variant="quiet" size="compact" type="button" aria-haspopup="dialog" onClick={() => nav.openOverlay('process', { planning: props.week })}>
            Process {n} {n === 1 ? 'item' : 'items'}
          </Button>
        </p>
      )}
      {!props.select.on && <OneOffAdder {...props} />}
    </section>
  );
}

/** Starts closed under Other projects, unless a tag is chosen, when only what has it shows anyway. */
export const folds = (props: ListProps, s: PickProject) => s.quiet && !props.tags.filter;

/**
 * Other projects: each one line with its task count, which opens it in place, where it stays while the step is open,
 * whatever is added to it. Focus moves to its first task.
 */
export function OtherProjects(props: ListProps) {
  const { out } = props;
  const id = useId();
  const opened = useRef<string | null>(null);
  const quiet = props.view.projects.filter((s) => folds(props, s) && s.listed && out.visible(s));
  useEffect(() => {
    const to = opened.current;
    opened.current = null;
    if (to) document.querySelector<HTMLElement>(`.pproj[data-project="${to}"] .tt`)?.focus();
  });
  if (!quiet.length) return null;
  return (
    <div className="pothers" role="group" aria-labelledby={id}>
      <h3 id={id} className="pothh">
        Other projects · {quiet.length}
      </h3>
      {quiet.map((s) => {
        const { project } = s.plan;
        if (out.quietOpen(project.id)) return <ProjectSection key={project.id} {...props} s={s} />;
        const tasks = plural(s.groups.reduce((n, g) => n + g.open, 0), 'task');
        return (
          <button
            key={project.id}
            className="pquiet"
            type="button"
            aria-expanded={false}
            aria-label={`Show ${project.title}, ${tasks}`}
            onClick={() => {
              opened.current = project.id;
              out.openQuiet(project.id);
            }}
          >
            <span className="pn">
              <KindMark kind="project" />
              {project.title}
            </span>
            <span className="ppr small">{tasks}</span>
            <Icon name="chevron-down" size={16} />
          </button>
        );
      })}
    </div>
  );
}

/** A project that can't be planned now, such as a paused one: a line, with its open tasks counted. */
export function OtherLine(props: { title: string; pill: ReactNode; sum: string }) {
  return (
    <section className="pother" aria-label={props.title}>
      <span className="pn">
        <KindMark kind="project" />
        {props.title}
      </span>
      {props.pill}
      <span className="small pmr">{props.sum}</span>
    </section>
  );
}

/** Hidden while a tag is chosen, since a project line is no task with it. */
export function Others(props: ListProps) {
  if (!props.out.others || props.tags.filter) return null;
  return (
    <>
      {props.view.others.map((o) => (
        <OtherLine key={o.plan.project.id} title={o.plan.project.title} pill={<Pill tone={o.status.tone}>{o.status.pill}</Pill>} sum={o.sum} />
      ))}
    </>
  );
}

/** No projects yet: the way to Goals, where projects are made. */
export function EmptyCard(props: { children?: ReactNode }) {
  const nav = useNav();
  const toast = useToast();
  return (
    <div className="card emptycard">
      <p>No projects to plan from yet.</p>
      <div className="row">
        {props.children}
        <Button
          variant="link" className="small"
          type="button"
          onClick={() => {
            nav.go('goals');
            toast.show('Saved your planning.');
          }}
        >
          Go to Goals
        </Button>
      </div>
    </div>
  );
}
