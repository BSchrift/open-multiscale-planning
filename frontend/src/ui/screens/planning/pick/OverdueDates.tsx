// Two or more overdue milestones: one line over the list, "2 milestones overdue", with Update dates. It opens Overdue
// milestones, which moves them all at once: In 1 week, In 2 weeks or In a month, counted from today, or from the old
// date when that's later. Each row is ticked, keeps its diamond and its Overdue pill, shows its new date and the old
// one, and one that would land past its project's end starts unticked and says when the project ends. A row's name
// opens its own choices, as the line in its project would: Mark milestone done, Update date and Drop milestone…. Update
// N dates is one change, with one toast and Undo.

import { useRef, useState } from 'react';
import { addDays, addMonths, formatDate, today } from '../../../../core/dates';
import type { ProjectPlan } from '../../../../core/plan';
import type { LocalDate, Milestone } from '../../../../core/types';
import { MilestoneDiamond } from '../../../components/MilestoneDiamond';
import { Pill } from '../../../components/Pill';
import { Sheet } from '../../../components/Sheet';
import { Button } from '../../../components/ds/Button';
import { Checkbox } from '../../../components/ds/Checkbox';
import { Chip } from '../../../components/ds/Controls';
import { Icon } from '../../../components/ds/Icon';
import type { ListProps } from './Cards';
import { MilestoneChoices } from './Overdue';

const STEPS = [
  ['In 1 week', (d: LocalDate) => addDays(d, 7)],
  ['In 2 weeks', (d: LocalDate) => addDays(d, 14)],
  ['In a month', (d: LocalDate) => addMonths(d, 1)],
] as const;

interface Overdue {
  plan: ProjectPlan;
  milestone: Milestone;
  due: LocalDate;
}

/** A milestone, ticked to its new date; its name opens its own choices under it, as its line in its project does. */
function OverdueRow(props: ListProps & { row: Overdue & { date: LocalDate; past: boolean; ticked: boolean }; onTick(on: boolean): void }) {
  const { row: r } = props;
  const [open, setOpen] = useState(false);
  return (
    <li className="ovrow">
      <Checkbox aria-label={r.milestone.title} checked={r.ticked} onChange={(event) => props.onTick(event.target.checked)} />
      <span className="ovw">
        <span className="ovtitle">
          <MilestoneDiamond state={{ late: true }} />
          <Button variant="quiet" className="ovname" type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
            {r.milestone.title}
            <Icon name={open ? 'chevron-up' : 'chevron-down'} size={16} />
          </Button>
          <Pill tone="red">Overdue</Pill>
        </span>
        <span className="small quiet">{r.plan.project.title}</span>
        <span>
          {formatDate(r.date)}, was {formatDate(r.due)}
        </span>
        {r.past && (
          <span className="small ovpast">
            <Icon name="warning" size={16} />
            Project ends {formatDate(r.plan.project.end)}
          </span>
        )}
        {open && <MilestoneChoices {...props} plan={r.plan} milestone={r.milestone} adding={[]} outside={props.view.projects.some((p) => p.plan === r.plan && !p.inStretch)} />}
      </span>
    </li>
  );
}

function OverdueSheet(props: ListProps & { onClose(): void }) {
  const { view } = props;
  const on = today(props.model.ctx.clock);
  const [step, setStep] = useState(0);
  // Ticks changed by hand, until another step is chosen; otherwise a row is ticked unless it lands past its project's end.
  const [ticks, setTicks] = useState<Record<string, boolean>>({});
  const rows = view.overdue.map((o) => {
    const date = STEPS[step]![1](o.due > on ? o.due : on);
    const past = date > o.plan.project.end;
    return { ...o, date, past, ticked: ticks[o.milestone.id] ?? !past };
  });
  const chosen = rows.filter((r) => r.ticked);
  const n = chosen.length;
  return (
    <Sheet label="Overdue milestones" title="Overdue milestones" onClose={props.onClose}>
      <div className="row ovsteps">
        {STEPS.map(([words], i) => (
          <Chip
            key={words}
            pressed={i === step}
            onClick={() => {
              setStep(i);
              setTicks({});
            }}
          >
            {words}
          </Chip>
        ))}
      </div>
      <ul className="picklist ovlist">
        {rows.map((r) => (
          <OverdueRow key={r.milestone.id} {...props} row={r} onTick={(on) => setTicks((t) => ({ ...t, [r.milestone.id]: on }))} />
        ))}
      </ul>
      <Button
        variant="primary"
        type="button"
        aria-disabled={!n}
        onClick={() => {
          if (!n) return;
          props.onClose();
          props.moveMilestones(chosen.map(({ plan, milestone, date }) => ({ plan, milestone, date })));
        }}
      >
        Update {n} {n === 1 ? 'date' : 'dates'}
      </Button>
    </Sheet>
  );
}

/** The line over the list, once two or more milestones are overdue. */
export function OverdueLine(props: ListProps) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const n = props.view.overdue.length;
  if (n < 2) return null;
  return (
    <div className="card ovline" role="group" aria-label={`${n} milestones overdue`}>
      <span className="ovw">
        <Icon name="warning" size={16} />
        {n} milestones overdue
      </span>
      <Button ref={btn} size="compact" type="button" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        Update dates
      </Button>
      {open && (
        <OverdueSheet
          {...props}
          onClose={() => {
            setOpen(false);
            btn.current?.focus();
          }}
        />
      )}
    </div>
  );
}
