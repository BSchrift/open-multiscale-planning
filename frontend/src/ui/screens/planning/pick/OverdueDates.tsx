// Two or more overdue milestones: one line over the list, "2 milestones overdue", with Update dates. It opens Overdue
// milestones, which moves them all at once: In 1 week, In 2 weeks or In a month, counted from today, or from the old date
// when that's later. Each row is ticked, shows its new date and the old one, and one that would land past its project's
// end starts unticked and says when the project ends. A row's name opens its own choices, as the line in its project
// would: Mark done, Update date and Drop. Update N dates is one change, with one toast and Undo.

import { useRef, useState } from 'react';
import { addDays, addMonths, formatDate, today } from '../../../../core/dates';
import type { ProjectPlan } from '../../../../core/plan';
import type { LocalDate, Milestone } from '../../../../core/types';
import { MilestoneDiamond } from '../../../components/MilestoneDiamond';
import { Sheet } from '../../../components/Sheet';
import { Button } from '../../../components/ds/Button';
import { Checkbox } from '../../../components/ds/Checkbox';
import { Fold } from '../../../components/ds/Fold';
import { Chip } from '../../../components/ds/Controls';
import { Icon } from '../../../components/ds/Icon';
import type { ListProps } from './Cards';
import { UpdateDate } from './Overdue';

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

/** A row's name, which opens Mark done, Update date and Drop under it, as the milestone's own line does. */
function Choices(props: ListProps & { o: Overdue }) {
  const { o } = props;
  const [open, setOpen] = useState(false);
  const [keeping, setKeeping] = useState(false);
  const m = o.milestone;
  return (
    <>
      <button className="link ovname" type="button" aria-expanded={open} aria-label={`Answer: ${m.title}`} onClick={() => setOpen(!open)}>
        <MilestoneDiamond state={{ late: true }} />
        {m.title}
      </button>
      <Fold open={open} className="acts">
        <Button size="compact" type="button" aria-label={`Mark done: ${m.title}`} onClick={() => props.milestoneDone(o.plan, m)}>
          Mark done
        </Button>
        <Button size="compact" type="button" aria-label={`Update date: ${m.title}`} aria-expanded={keeping} onClick={() => setKeeping(!keeping)}>
          Update date
        </Button>
        <Button size="compact" type="button" aria-label={`Drop ${m.title}`} onClick={() => props.dropMilestone(o.plan, m)}>
          Drop
        </Button>
      </Fold>
      <UpdateDate
        {...props}
        open={open && keeping}
        plan={o.plan}
        milestone={m}
        adding={[]}
        outside={props.view.projects.some((p) => p.plan === o.plan && !p.inStretch)}
        onClose={() => setKeeping(false)}
      />
    </>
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
    <Sheet label="Overdue milestones" onClose={props.onClose}>
      <div className="ovhead">
        <h2>Overdue milestones</h2>
        <Button variant="icon" icon="close" label="Close" type="button" onClick={props.onClose} />
      </div>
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
          <li key={r.milestone.id} className="ovrow">
            <Checkbox
              aria-label={r.milestone.title}
              checked={r.ticked}
              onChange={(event) => setTicks((t) => ({ ...t, [r.milestone.id]: event.target.checked }))}
            />
            <span className="ovw">
              <Choices {...props} o={r} />
              <span className="small quiet">{r.plan.project.title}</span>
              <span>
                {`${formatDate(r.date)}, was ${formatDate(r.due)}`}
              </span>
              {r.past && (
                <span className="small ovpast">
                  <Icon name="warning" size={16} />
                  {`Project ends ${formatDate(r.plan.project.end)}`}
                </span>
              )}
            </span>
          </li>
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
        <MilestoneDiamond state={{ late: true }} />
        {`${n} milestones overdue`}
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
