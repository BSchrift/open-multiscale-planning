// Add suggested lists what it would add before it adds anything, under each project, each ticked and at the time
// Schedule's rules would give it ("Tue 9am"), worked out when it opens. On desktop the week's grid beside the list shows
// each where it would go, dashed. Untick to leave one out; a time opens Schedule's other times for it, and on phone,
// whose sheet has no grid, Open the day, which goes to Schedule on that day with the time drawn there, dashed; back on
// Pick the sheet opens again with what was unticked. The footer shows the change and what still needs you, and Show
// lists that over the sheet, which keeps its unticks. Add N adds those left ticked and places them at their times, as
// one change with one toast and Undo; one with no open time left is added with none, to place in Schedule.

import { useState } from 'react';
import { formatMinutes, formatTimeOfDay, formatWeekday } from '../../../../core/dates';
import { dueWords } from '../../../../core/dayWords';
import { taskDue, taskWork } from '../../../../core/plan';
import { deadlineOf } from '../../../../core/schedule';
import { otherOffers, placeRest } from '../../../../core/slots';
import type { Slot } from '../../../../core/slots';
import type { Task } from '../../../../core/types';
import { useToday } from '../../../app/store';
import { dayName } from '../../../components/blocks/describe';
import type { BlockKind } from '../../../components/blocks/describe';
import { Sheet } from '../../../components/Sheet';
import { WeekGrid } from '../../../components/weekgrid';
import type { GridBlock } from '../../../components/weekgrid';
import { Button } from '../../../components/ds/Button';
import { Checkbox } from '../../../components/ds/Checkbox';
import { Chip } from '../../../components/ds/Controls';
import { Fold } from '../../../components/ds/Fold';
import { Icon } from '../../../components/ds/Icon';
import { goToNeed, needOf, NeedDialog } from './NeedYou';
import type { PickProps } from './PickStep';

/** 'Tue 9am' */
const timeWords = (s: Slot) => `${formatWeekday(s.date)} ${formatTimeOfDay(s.start)}`;

const KIND: Record<string, BlockKind> = { practice: 'practice', one_off: 'one_off', planning: 'planning', inbox: 'inbox' };

export function SuggestPreview(props: PickProps & { phone: boolean; onClose(): void }) {
  const { view, model, week } = props;
  // Listed, and placed, as they were when it opened, so nothing moves while it's open.
  const [rows] = useState(() => view.suggested.filter(({ r }) => !props.isDone(r)));
  const work = (i: number) => {
    const { r, plan } = rows[i]!;
    return taskWork(r.c.task, taskDue(r.c.task, plan, week, model.ctx), week);
  };
  const [slots, setSlots] = useState<Record<string, Slot[]>>(() => {
    const { placed } = placeRest(
      rows.map(({ r }, i) => ({ id: r.c.task.id, title: r.title, minutes: r.adds, ...work(i) })),
      model.slot,
    );
    return Object.fromEntries(rows.map(({ r }) => [r.c.task.id, placed.filter((p) => p.id === r.c.task.id).map(({ date, start, end }) => ({ date, start, end }))]));
  });
  const [off, setOff] = useState<readonly string[]>(() => props.back?.unticked ?? []);
  const on = useToday();
  const dueShown = (t: Task) => ((by) => (by ? dueWords(by, on).shown : ''))(deadlineOf(t));
  const [times, setTimes] = useState<string | null>(null);
  const [needs, setNeeds] = useState(false);
  const ticked = rows.filter(({ r }) => !off.includes(r.c.task.id));
  const sum = ticked.reduce((s, { r }) => s + r.adds, 0);
  const need = needOf(view).words;
  // Every block but one task's, as Schedule leaves out a block being moved to offer times around it.
  const placedBut = (id: string) => [...model.slot.placed, ...ticked.filter(({ r }) => r.c.task.id !== id).flatMap(({ r }) => slots[r.c.task.id] ?? [])];
  const groups = [...new Set(rows.map((x) => x.where))].map((where) => ({ where, items: rows.map((x, i) => ({ ...x, i })).filter((x) => x.where === where) }));

  const list = (
    <div className="sglist">
      {groups.map((g) => (
        <div key={g.where} className="sggroup" role="group" aria-label={g.where}>
          <div className="sghead" aria-hidden="true">
            <span>
              <span className={`projmark${g.where === 'One offs' ? ' oo' : ''}`} />
              {g.where}
            </span>
          </div>
          <ul className="picklist">
            {g.items.map(({ r, i }) => {
              const id = r.c.task.id;
              const at = slots[id] ?? [];
              const first = at[0];
              const others = first && times === id ? otherOffers(first, work(i), { ...model.slot, placed: placedBut(id) }) : [];
              return (
                <li key={id} className="sgrow">
                  <Checkbox
                    aria-label={r.title}
                    checked={!off.includes(id)}
                    onChange={(event) => setOff((now) => (event.target.checked ? now.filter((x) => x !== id) : [...now, id]))}
                  />
                  <span className="tkw">
                    <span className="tt">{r.title}</span>
                    <span className="tm">{[r.adds < r.c.left ? `${formatMinutes(r.adds)} of ${formatMinutes(r.c.left)}` : formatMinutes(r.adds), dueShown(r.c.task)].filter(Boolean).join(' · ')}</span>
                  </span>
                  {first ? (
                    <button
                      className="tp sgtime"
                      type="button"
                      aria-expanded={times === id}
                      aria-label={`Time for ${r.title}: ${timeWords(first)}`}
                      onClick={() => setTimes(times === id ? null : id)}
                    >
                      <Icon name="clock" size={16} />
                      {timeWords(first)}
                    </button>
                  ) : (
                    <span className="tq">No open time</span>
                  )}
                  <Fold open={others.length > 0 || (!!props.phone && !!first && times === id && !!props.onOpenDay)}>
                    {others.length > 0 && (
                      <div className="row sgalts" role="group" aria-label={`Other times for ${r.title}`}>
                        {others.map((o) => (
                          <Chip
                            key={`${o.date}${o.start}`}
                            pressed={false}
                            onClick={() => {
                              setSlots((now) => ({ ...now, [id]: [{ date: o.date, start: o.start, end: o.end }, ...at.slice(1)] }));
                              setTimes(null);
                            }}
                          >
                            {timeWords(o)}
                          </Chip>
                        ))}
                      </div>
                    )}
                    {props.phone && first && times === id && props.onOpenDay && (
                      <Button className="sgday" type="button" aria-label={`Open the day: ${dayName(first.date)}`} onClick={() => props.onOpenDay!({ title: r.title, kind: r.oneOff ? 'one_off' : 'project', slot: first }, off)}>
                        Open the day
                      </Button>
                    )}
                  </Fold>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  );

  // The week as Schedule draws it, with each ticked suggestion dashed where it would go.
  const grid = !props.phone && (
    <div className="card sggrid">
      <WeekGrid
        ctx={model.slot}
        now={model.slot.earliest}
        blocks={[
          ...model.slot.placed.map((s, i): GridBlock => ({ id: s.id ?? `p${i}`, date: s.date, start: s.start, end: s.end, title: s.title ?? '', kind: KIND[s.kind ?? ''] ?? 'project', fixed: true })),
          ...ticked.flatMap(({ r }) =>
            (slots[r.c.task.id] ?? []).map((s, i): GridBlock => ({ ...s, id: `s:${r.c.task.id}:${i}`, title: r.title, kind: r.oneOff ? 'one_off' : 'project', fixed: true, suggested: true })),
          ),
        ]}
      />
    </div>
  );

  return (
    <Sheet label="Add suggested" under={<p className="small quiet">{`${ticked.length} of ${rows.length} · ${formatMinutes(sum)}`}</p>} onClose={props.onClose} className="sgsheet" tall>
      <div className="sgbody">
        {list}
        {grid}
      </div>
      <div className="sgfoot">
        <p className="small">
          {`+${formatMinutes(sum)}${need.n > 0 ? ' · ' : ''}`}
          {need.n > 0 && (
            <>
              <strong>{`${need.n} need you`}</strong>{' '}
              <button className="link small" type="button" aria-haspopup="dialog" aria-label={`Show the ${need.n} that need you`} onClick={() => setNeeds(true)}>
                Show
              </button>
            </>
          )}
        </p>
        <Button
          variant="primary"
          type="button"
          aria-disabled={!ticked.length}
          onClick={() => {
            if (!ticked.length) return;
            props.onClose();
            props.addSuggested(ticked.map(({ r }) => ({ row: r, slots: slots[r.c.task.id] ?? [] })));
          }}
        >
          Add {ticked.length}
        </Button>
      </div>
      {needs && (
        <NeedDialog
          {...props}
          onClose={() => setNeeds(false)}
          onGo={(item, answer) => {
            setNeeds(false);
            props.onClose();
            goToNeed(item, answer);
          }}
        />
      )}
    </Sheet>
  );
}
