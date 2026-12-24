// Pick's list, the same at both sizes: one list, not a card per project. A project's name is a heading over its tasks,
// which sit under their milestones, and a project outside this stretch says why it shows, in words, inside the
// heading. An overdue question sits on its milestone's line, or with two or more overdue the line over the list asks
// and the milestone's line is red text. Work that needs a new time is in its own group above (NewTime.tsx). A
// milestone outside this stretch with nothing that needs you is open, with Hide on its line, which closes it to a line
// of its own, named and counted; opened from there, focus moves to the first task it showed. A project's heading carries
// its aim's meter. Then One offs; Other projects, the projects with no aim, nothing suggested and nothing that needs
// you, open as those above are, each with a name that closes it to one line with its task count; the projects that can't
// be planned now, and a dashed card when there's nothing to plan from. A project in the list itself never opens or
// closes, but one outside this stretch goes and comes with the toggle (Outside.tsx).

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
import { MilestoneLine } from './Overdue';
import { foldKey } from './Outside';
import type { Outside } from './Outside';
import { PickRow } from './PickRow';
import { AimMeter } from './WeekShape';
import type { PickProps } from './PickStep';
import type { Selection } from './Select';
import { Fold } from '../../../components/ds/Fold';
import { Icon } from '../../../components/ds/Icon';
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
  const rowsId = useId();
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
  const rest = g.counts.slice(tasks.length).replace(/^, /, '');
  const show = (
    <button
      ref={foldRef}
      className="fold"
      type="button"
      data-fold={foldKey(s, g)}
      aria-expanded={false}
      aria-controls={rowsId}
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
  );
  // A row of a project in this stretch is described by the project's heading; one outside it says where it's from.
  const where = g.outside ? { source: `, ${title}, outside this stretch` } : { describedBy: props.head };
  const hide = foldable && (
    <button
      ref={foldRef}
      className="link small foldhide"
      type="button"
      data-fold={foldKey(s, g)}
      aria-expanded
      aria-controls={rowsId}
      aria-label={`Hide ${tasks} in ${title}`}
      onClick={() => {
        moving.current = 'fold';
        out.setFold(s, g, false);
      }}
    >
      Hide {tasks}
    </button>
  );
  const head = (
    <h4 className={`gh${g.late ? ' late' : ''}`} aria-label={`${g.isMs ? 'Milestone: ' : ''}${g.head}`}>
      {g.isMs && <MilestoneDiamond {...(g.state ? { state: g.state } : {})} />}
      {g.head}
    </h4>
  );
  return (
    <div ref={wrap} className="pgroup">
      {!open ? (
        show
      ) : ask && props.view.overdue.length < 2 ? (
        <MilestoneLine {...props} plan={s.plan} milestone={g.milestone!} group={g} outside={!s.inStretch} />
      ) : ask ? (
        // Asked about by the line over the list, so here it's its name and date in red, which Need you can go to.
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
      {g.rows.length > 0 && (
        <Fold open={open} id={rowsId}>
          <Rows {...props} rows={g.rows} {...where} revealed={out.revealed(s, g)} />
        </Fold>
      )}
    </div>
  );
}

/**
 * A project's name after its mark, with the reason it shows when it's outside this stretch: shown as a tag, read as part
 * of the name. closes: its name is a button that closes and opens it, as under Other projects.
 */
export function ProjectSection(props: ListProps & { s: PickProject; closes?: boolean }) {
  const { s, phone, out, closes } = props;
  const { project } = s.plan;
  const head = `ph-${project.id}`;
  const listId = useId();
  // A task added to a folded milestone, not in the week, stays folded: focus goes to the fold, which counts it.
  const folded = (milestone: string | null) => {
    const g = s.groups.find((x) => x.key === (milestone ?? 'none'));
    return !!g && out.foldable(s, g) && !out.isOpen(s, g);
  };
  const toFold = (milestone: string | null) =>
    setTimeout(() => document.querySelector<HTMLElement>(`[data-fold="${project.id}:${milestone ?? 'none'}"]`)?.focus());
  const name = (
    <>
      {/* Its rows are described by its name alone, not the aim's figures. */}
      <span className="pn" id={head}>
        <span className="projmark" aria-hidden="true" />
        {project.title}
      </span>
      {s.reason && (
        <>
          <span className={`rtag ${s.reason.tone}`.trim()} aria-hidden="true">
            {phone ? s.reason.short : s.reason.long}
          </span>
          <span className="sr">{`, ${s.reason.sr}`}</span>
        </>
      )}
      {s.aim && (
        <span className="ppaim">
          <AimMeter aim={s.aim} />
        </span>
      )}
    </>
  );
  const tasks = (
    <>
      {s.groups.map((g) => (
        <Group key={g.key} {...props} group={g} head={head} />
      ))}
      {s.groups.length === 0 && <p className="small quiet emptyline">No open tasks.</p>}
      {/* On phone the bottom bar's + adds to the project under the sticky name, which the last ones, under Other
          projects, may never reach, so only those have the links there. */}
      {!props.select.on && <CardAdder {...props} plan={s.plan} links={!phone || !!closes} folded={folded} toFold={toFold} />}
    </>
  );
  const open = !closes || !out.closed(project.id);
  return (
    // Closed, it isn't the project in view that the phone's + adds to.
    <section className="pproj" aria-label={project.title} data-project={open ? project.id : undefined}>
      <h3 className="pph">
        {closes ? (
          <button className="pphb" type="button" aria-expanded={open} aria-controls={listId} onClick={() => out.toggleClosed(project.id)}>
            <span className="pphw">
              {name}
              {!open && <span className="ppr small">{plural(s.groups.reduce((n, g) => n + g.open, 0), 'task')}</span>}
            </span>
            <Icon name={open ? 'chevron-down' : 'chevron-right'} size={16} />
          </button>
        ) : (
          name
        )}
      </h3>
      {closes ? (
        <Fold open={open} id={listId}>
          {tasks}
        </Fold>
      ) : (
        tasks
      )}
    </section>
  );
}

/** One offs, never folded: those this week, then the rest, and what's still in the Inbox, with a way back to it. */
export function OneOffsSection(props: ListProps) {
  const { view } = props;
  const n = view.inbox;
  return (
    <section className="pproj oo" aria-label="One offs">
      <h3 className="pph">
        <span className="pn">One offs</span>
        <span className="ppr small">Not part of a project or goal</span>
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
          {`${n} still in your Inbox. Sort them to pick them here. `}
          <button className="link small" type="button" onClick={props.onInbox}>
            Go to Inbox
          </button>
        </p>
      )}
      {!props.select.on && <OneOffAdder {...props} />}
    </section>
  );
}

/** Under Other projects, unless a tag is chosen, when only what has it shows anyway. */
export const underOther = (props: PickProps, s: PickProject) => s.quiet && !props.tags.filter;

/** Projects in the order given, each one outside this stretch opening and closing whole as the toggle shows and hides it. */
export function ProjectSections(props: ListProps & { projects: readonly PickProject[]; closes?: boolean }) {
  return props.projects.map((s) => (
    <Fold key={s.plan.project.id} open={props.out.visible(s)}>
      <ProjectSection {...props} s={s} />
    </Fold>
  ));
}

/** Other projects, each open until its name closes it, and staying here while the step is open, whatever is added to it. */
export function OtherProjects(props: ListProps) {
  const id = useId();
  const others = props.view.projects.filter((s) => underOther(props, s) && s.listed);
  const n = others.filter(props.out.visible).length;
  if (!others.length) return null;
  return (
    <Fold open={n > 0}>
      <div className="pothers" role="group" aria-labelledby={id}>
        <h3 id={id} className="pothh">
          {`Other projects · ${n}`}
        </h3>
        <ProjectSections {...props} projects={others} closes />
      </div>
    </Fold>
  );
}

/** A project that can't be planned now, such as a paused one: a line, with its open tasks counted. */
export function OtherLine(props: { title: string; pill: ReactNode; sum: string }) {
  return (
    <section className="pother" aria-label={props.title}>
      <span className="pn">
        <span className="projmark" aria-hidden="true" />
        {props.title}
      </span>
      {props.pill}
      <span className="small pmr">{props.sum}</span>
    </section>
  );
}

/** Not there while a tag is chosen, since a project line is no task with it. */
export function Others(props: ListProps) {
  const { others } = props.view;
  if (!others.length || props.tags.filter) return null;
  return (
    <Fold open={props.out.others}>
      {others.map((o) => (
        <OtherLine key={o.plan.project.id} title={o.plan.project.title} pill={<Pill tone={o.status.tone}>{o.status.pill}</Pill>} sum={o.sum} />
      ))}
    </Fold>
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
        <button
          className="link small"
          type="button"
          onClick={() => {
            nav.go('goals');
            toast.show('Planning saved.');
          }}
        >
          Go to Goals
        </button>
      </div>
    </div>
  );
}
