// A task in Pick, the same at both sizes: a circle that finishes it, its title and why, and one time button. The
// button adds the suggested part, or all that's left, at once; once the task is in the week it opens This week and the
// estimate. A picked row is tinted, purple for a one off. A ticked one is struck through where it is.

import { useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import { formatMinutes } from '../../../../core/dates';
import { tagsOf, tagsShown } from '../../../../core/tags';
import { NoteMark } from '../../../components/notes/NoteMark';
import { useOpenTask } from '../../../components/task/TaskName';
import { CheckCircle } from '../../../components/TaskRow';
import { allOnCalendar, weekText } from './model';
import type { PickTask } from './model';
import type { PickProps } from './PickStep';
import type { Selection } from './Select';
import { TimePopover } from './TimePopover';
import { Checkbox } from '../../../components/ds/Checkbox';
import { Icon } from '../../../components/ds/Icon';
import { ListRow } from '../../../components/ds/Layout';
import { TagPills } from '../../../components/ds/TagPill';
import '../../../components/later/later.css';

/** What a row's time button says, and its name: '1h' after a plus icon, '2h of 4h', '15m on calendar', 'On the calendar'. */
export function timeWords(r: PickTask) {
  const t = r.c.task;
  const none = t.estimate_min == null && t.remaining_min == null;
  if (r.c.picked && allOnCalendar(r.c)) {
    return { text: weekText(r.c), name: `${formatMinutes(r.c.ahead)} of ${r.title} on your calendar this week`, opens: true };
  }
  if (r.c.picked) {
    const shown = r.c.week < r.c.left ? `${formatMinutes(r.c.week)} of ${formatMinutes(r.c.left)}` : formatMinutes(r.c.week);
    return { text: shown, name: `${shown} this week: ${r.title}`, opens: true };
  }
  // All of it is on this week's calendar already, so there's nothing to add.
  if (!r.c.left && r.c.placed && !none) return { text: 'On the calendar', name: '', opens: false, full: true };
  if (!r.adds) return { text: 'Add', name: `Add to this week: ${r.title}`, opens: true, plus: true };
  return { text: formatMinutes(r.adds), name: `Add ${formatMinutes(r.adds)} to this week: ${r.title}`, opens: false, plus: true };
}

/**
 * The line under the title: Back, for a task back from Later, then why it's suggested, a date, or that it has no
 * estimate, then its tags. Picked, the tint says so.
 */
function Why(props: { row: PickTask; selecting: boolean; pills: ReactNode }) {
  const { row: r, pills } = props;
  const t = r.c.task;
  if (r.done) return null;
  // Selecting, the only tint is the selection, so being in the week is said in words.
  if (props.selecting && r.c.picked) return <Line pills={pills}>In this week · {weekText(r.c)}</Line>;
  const suggested = !r.c.picked && r.hint;
  const rest = r.note.replace(/^Suggested: [^.]*(\. )?/, '');
  const none = t.estimate_min == null && t.remaining_min == null && !r.c.picked;
  const back = r.back;
  if (!suggested && !rest && !none && !pills && !back) return null;
  return (
    <Line pills={pills}>
      {back && (
        <>
          {/* Spoken with the whole weekday: 'Back since Monday'. */}
          <span className="laterback" aria-hidden={back.spoken !== back.text || undefined}>
            {back.text}
          </span>
          {back.spoken !== back.text && <span className="sr">{back.spoken}</span>}
          {(suggested || rest || none) && '. '}
        </>
      )}
      {suggested && (
        <>
          <span className="why">
            <Icon name="star" size={16} />
            Suggested
          </span>: {r.hint!.why.replace(/^Suggested: /, '')}
          {rest && '. '}
        </>
      )}
      {rest}
      {none && !suggested && !rest && 'No estimate'}
    </Line>
  );
}

/** The line's words, then its tags, which wrap under them at larger sizes. */
function Line(props: { pills: ReactNode; children: ReactNode }) {
  if (!props.pills) return <span className="tm">{props.children}</span>;
  return (
    <span className="tm tmtags">
      <span>{props.children}</span>
      {props.pills}
    </span>
  );
}

/**
 * describedBy is the heading of a project in this stretch, which describes its rows; source is where a row outside this
 * stretch is from, which its time button and checkbox say instead: ', Sort the photo albums, outside this stretch'.
 */
export function PickRow(props: PickProps & { row: PickTask; phone: boolean; select?: Selection; describedBy?: string; source?: string; revealed?: boolean }) {
  const { row: r, phone } = props;
  const source = props.source ?? '';
  const selecting = !!props.select?.on;
  const chosen = !!props.select?.has(r);
  const openTask = useOpenTask();
  const [open, setOpen] = useState(false);
  const timeRef = useRef<HTMLButtonElement>(null);
  const [tipOff, setTipOff] = useState(false);
  const done = props.isDone(r);
  const time = timeWords(r);
  // Its tags, less those the filter chose.
  const tags = tagsShown(tagsOf(r.c.task.tags), props.tags.filter);
  const pills = tags.length > 0 && <TagPills tags={tags} colourOf={props.tags.colourOf} size="meta" />;
  const close = () => {
    setOpen(false);
    timeRef.current?.focus();
  };
  const pill = (
    <button
      ref={timeRef}
      className={`tp${r.c.picked ? ' on' : ''}${r.oneOff ? ' oo' : ''}`}
      type="button"
      aria-label={`${time.name}${source}`}
      aria-describedby={props.describedBy}
      aria-haspopup={time.opens ? 'dialog' : undefined}
      aria-expanded={time.opens && r.c.picked ? open : undefined}
      onClick={() => (time.opens ? setOpen(!open) : props.add(r))}
    >
      {'plus' in time && <Icon name="plus" size={16} />}
      {time.text}
      {r.c.picked && (
        <span className="tv" aria-hidden="true">
          {' '}
          <Icon name="chevron-down" size={16} />
        </span>
      )}
    </button>
  );
  return (
    <li
      className={`tk editrow${r.c.picked && !done && !selecting ? ' on' : ''}${chosen ? ' chk' : ''}${r.oneOff ? ' oo' : ''}${done ? ' done' : ''}`}
      data-task={r.c.task.id}
      // Shown by a fold or the toggle: focus can move here, without making it a tab stop.
      {...(props.revealed ? { tabIndex: -1, 'data-revealed': true } : {})}
    >
      <ListRow
        leading={
          selecting ? (
            <span className="ckt">
              {!done && (
                <Checkbox
                  className="selbox"
                  aria-label={`Select ${r.title}${source}${r.c.picked ? ', in this week' : ''}`}
                  aria-describedby={props.describedBy}
                  checked={chosen}
                  onChange={() => props.select!.toggle(r)}
                />
              )}
            </span>
          ) : (
            /* The tooltip says what the circle's name says, so Voice Control's "Click Mark done" matches it. */
            <span
              className={`ckt${tipOff ? ' tipoff' : ''}`}
              onKeyDown={(event: KeyboardEvent) => event.key === 'Escape' && setTipOff(true)}
              onBlur={() => setTipOff(false)}
              onPointerLeave={() => setTipOff(false)}
            >
              <CheckCircle checked={done} label={`Mark done: ${r.title}`} onChange={(on) => (on ? props.markDone(r) : props.undoDone(r))} />
              <span className="tip" aria-hidden="true">
                Mark done
              </span>
            </span>
          )
        }
        title={
          <>
            {r.title}
            {r.c.task.notes && (
              <span aria-hidden="true">
                <NoteMark />
              </span>
            )}
          </>
        }
        states={[r.c.task.notes ? 'has details' : '', done ? 'done' : ''].filter(Boolean)}
        meta={<Why row={r} selecting={selecting} pills={pills} />}
        onOpen={() => openTask(r.c.task.id, r.note)}
        trailing={
          done || (selecting && r.c.picked) ? null : selecting ? (
            <span className="tq">{r.adds ? formatMinutes(r.adds) : time.full ? time.text : 'No estimate'}</span>
          ) : time.full ? (
            <span className="tq">{time.text}</span>
          ) : (
            pill
          )
        }
      />
      {open && !done && (
        <TimePopover
          row={r}
          week={props.week}
          phone={phone}
          onSave={(week, estimate, when) => props.saveTime(r, week, estimate, when)}
          onDone={() => {
            setOpen(false);
            props.markDone(r, true);
          }}
          onRemove={() => {
            close();
            props.dropFromWeek(r);
          }}
          names={props.weekNames}
          onMove={() => {
            close();
            props.toNextWeek([r], false);
          }}
          onClose={close}
        />
      )}
    </li>
  );
}
