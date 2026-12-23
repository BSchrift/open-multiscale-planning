// An overdue milestone, asked about where it is, as the stretch flow's Overdue rows ask: Mark milestone done, Update date,
// or Drop milestone…, which asks first. On phone it's one line with Answer, which opens the three in place. Update date
// opens the milestone's date editor, the one stretch planning uses, for any day from today; a new date keeps it in the
// plan, and adding its open tasks to this week is a separate tick, on to start with, since choosing the week's work is
// this step's job. Each answer is one change with a toast and Undo. With two or more overdue, the line over the list asks
// about them all (OverdueDates.tsx), and each keeps its name and Overdue pill here.

import { useId, useRef, useState } from 'react';
import { addDays, formatDate, formatMinutes, isDay, today } from '../../../../core/dates';
import { effectiveDue } from '../../../../core/plan';
import type { ProjectPlan } from '../../../../core/plan';
import { fixSummary } from '../../../../core/status';
import { isOpenTask } from '../../../../core/tasks';
import type { Milestone } from '../../../../core/types';
import { DateForm } from '../../../components/editors';
import { MilestoneDiamond } from '../../../components/MilestoneDiamond';
import { useFit } from '../WeekFit';
import type { ListProps } from './Cards';
import type { PickGroup, PickTask } from './model';
import { Button } from '../../../components/ds/Button';
import { Checkbox } from '../../../components/ds/Checkbox';
import { ConfirmQuestion } from '../../../components/ds/Parts';
import { Pill } from '../../../components/Pill';

/** 'A (2h)', 'A (2h) and B (1h)', 'A (2h), B (1h) and C (30m)'. */
const listed = (rows: readonly PickTask[]) => {
  const items = rows.map((r) => `${r.title} (${formatMinutes(r.c.left)})`);
  return items.length < 2 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
};

/** Update date: the milestone's date editor, as in stretch planning, with a tick to add its open tasks to this week. */
export function UpdateDate(props: ListProps & { plan: ProjectPlan; milestone: Milestone; adding: PickTask[]; outside: boolean; onClose(): void }) {
  const { milestone: m, adding: add } = props;
  const on = today(props.model.ctx.clock);
  // The end of the week being planned, or today for a week already gone; any later day will do.
  const end = addDays(props.week, 6);
  const [tick, setTick] = useState(add.length > 0);
  const adds = tick ? add.reduce((sum, r) => sum + r.c.left, 0) : 0;
  useFit(adds ? { minutes: adds, text: `+${formatMinutes(adds)} on Set date` } : null);
  // A project outside this stretch joins it once its milestone is dated inside, and its reason goes.
  const joins = (date: string) => props.outside && isDay(date) && props.view.stretches.some((s) => date >= s.start && date <= s.end);
  return (
    <DateForm
      label={`Date for ${m.title}`}
      initial={end < on ? on : end}
      min={on}
      phone={props.phone}
      extra={(date) => (
        <>
          {add.length > 0 && (
            <label className="keeptick">
              <Checkbox checked={tick} onChange={(event) => setTick(event.target.checked)} />
              Add its open {add.length === 1 ? 'task' : 'tasks'}, {listed(add)}, to this week
            </label>
          )}
          {joins(date) && <p className="small keepnote">{formatDate(date)} is inside this stretch, so the project joins it and its tag goes.</p>}
        </>
      )}
      onSet={(date) => {
        if (!isDay(date) || date < on) return 'Pick today or a later date.';
        props.keepMilestone(props.plan, m, date, tick ? add : []);
        props.onClose();
        return null;
      }}
      onClose={props.onClose}
    />
  );
}

/** Answer, on phone: one line until it's opened, then the three choices in place. */
export function Answer(props: { name: string; open: boolean; onToggle(): void }) {
  return (
    <Button variant="quiet" size="compact" className="answer" type="button" aria-expanded={props.open} aria-label={`Answer: ${props.name}`} onClick={props.onToggle}>
      Answer
    </Button>
  );
}

/** What an overdue milestone can take: marked done, a new date, or dropped, which asks first. Each opens under the row. */
export function MilestoneChoices(props: ListProps & { plan: ProjectPlan; milestone: Milestone; adding: PickTask[]; outside: boolean }) {
  const { plan, milestone: m, phone } = props;
  const [open, setOpen] = useState<'date' | 'drop' | null>(null);
  const dateRef = useRef<HTMLButtonElement>(null);
  const dropRef = useRef<HTMLButtonElement>(null);
  const f = fixSummary(plan, m.id, props.model.ctx);
  const n = plan.tasks.filter((t) => t.milestone_id === m.id && isOpenTask(t)).length;
  const btn = { size: 'compact', type: 'button' } as const;
  return (
    <>
      <span className="acts">
        <Button {...btn} label={`Mark milestone done: ${m.title}`} onClick={() => props.milestoneDone(plan, m)}>
          Mark milestone done
        </Button>
        <Button ref={dateRef} {...btn} label={`Update date: ${m.title}`} aria-expanded={open === 'date'} onClick={() => setOpen(open === 'date' ? null : 'date')}>
          Update date
        </Button>
        <Button ref={dropRef} {...btn} variant="destructive" label={`Drop milestone: ${m.title}`} aria-expanded={open === 'drop'} onClick={() => setOpen(open === 'drop' ? null : 'drop')}>
          Drop milestone…
        </Button>
      </span>
      {open === 'date' && (
        <UpdateDate
          {...props}
          onClose={() => {
            setOpen(null);
            // The sheet gives focus back itself on phone.
            if (!phone) dateRef.current?.focus();
          }}
        />
      )}
      {open === 'drop' && (
        <ConfirmQuestion
          question={`Drop ${m.title}?`}
          line={n ? `Its open ${n === 1 ? 'task moves' : 'tasks move'} to ${f.target?.title ?? 'Project end'}.` : 'It has no open tasks.'}
          yes="Yes, drop"
          verb="destructive"
          onYes={() => props.dropMilestone(plan, m)}
          onCancel={() => {
            setOpen(null);
            dropRef.current?.focus();
          }}
        />
      )}
    </>
  );
}

/** An overdue milestone's name after its diamond, in ink, its state a pill after it. */
export function LateHead(props: { group: PickGroup; id?: string }) {
  const { group: g } = props;
  return (
    <h4 id={props.id} className="gh" aria-label={`Milestone: ${g.milestone!.title}, Overdue`}>
      <MilestoneDiamond {...(g.state ? { state: g.state } : {})} />
      <span className="sr">Milestone:</span> <span>{g.milestone!.title}</span>{' '}
      <Pill tone="red">Overdue</Pill>
    </h4>
  );
}

/** An overdue milestone's line: its name and state, when it was due and how much is done, and its choices, with its tasks under it. */
export function MilestoneLine(props: ListProps & { plan: ProjectPlan; milestone: Milestone; group: PickGroup; outside: boolean }) {
  const { plan, milestone: m, group: g, model, phone } = props;
  const [open, setOpen] = useState(false);
  const headId = useId();
  const f = fixSummary(plan, m.id, model.ctx);
  const rows = g.rows.filter((r) => !props.isDone(r));
  // With every open task in the week, only its date is left to answer.
  const allIn = rows.length > 0 && rows.every((r) => r.c.picked);
  const add = rows.filter((r) => !r.c.picked && r.c.left > 0);
  const n = rows.length;
  const due = formatDate(effectiveDue(plan, m, model.ctx));
  const sub = allIn ? `${n === 1 ? 'Its task is' : n === 2 ? 'Both tasks are' : `All ${n} tasks are`} in this week. Was due ${due}.` : `Was due ${due}. ${f.sub}`;
  return (
    <div className="msl ask" role="group" aria-labelledby={headId} tabIndex={-1} data-ask={m.id}>
      <div className="mslw">
        <LateHead group={g} id={headId} />
        {!phone && <span className="small msub">{sub}</span>}
      </div>
      {phone && <Answer name={`${m.title}, overdue since ${due}`} open={open} onToggle={() => setOpen(!open)} />}
      {phone && open && <span className="small msub">{sub}</span>}
      {(!phone || open) && <MilestoneChoices {...props} adding={allIn ? [] : add} />}
    </div>
  );
}
