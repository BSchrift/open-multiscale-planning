// Done: one day's list of what was done and the time worked, any day up to today, stepped a day at a time as Week
// steps weeks. Blocks that ended with no answer come first, as the one thing to act on here: Answer opens the to-answer
// sheet for that block alone, whose answer moves it into the list, with Undo. Then the totals, Done and Time worked, each
// in the order it happened. Nothing here is stored: it's all read from the records (core/done.ts). Add something you did,
// at the foot of Done, writes a done one off to the day shown (AddDone). Params: day, to open on that day, as Today's line
// and Week's day headings do. The tag filter's slot after the title shows only what has the chosen tags in Done and Time
// worked, the totals adding up only that, and Add something you did starts with those tags.

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { formatDayLong, formatMinutes, formatTime, formatWeekdayLong, spokenMinutes } from '../../../core/dates';
import { doneShown, doneWords } from '../../../core/done';
import type { DoneBlock, DoneDay, DoneFinish, DoneKind, DoneWork } from '../../../core/done';
import { colourOf, hereCounts, tagsShown } from '../../../core/tags';
import type { LocalDate, Minutes } from '../../../core/types';
import { useDrawn, useDrawnMark } from '../../app/drawn';
import { useLargeText } from '../../app/largeText';
import { useNav } from '../../app/nav';
import type { ScreenProps } from '../../app/registry';
import { useApp, useQuery, useToday } from '../../app/store';
import { formatRange, KIND_WORD } from '../../components/blocks/describe';
import { BlockName } from '../../components/blocks/BlockName';
import { MissedSheet } from '../../components/blocks/MissedSheet';
import { MilestoneDiamond } from '../../components/MilestoneDiamond';
import { PageTop, PageWhen } from '../../components/PageTop';
import { Said } from '../../components/Said';
import { TaskName } from '../../components/task/TaskName';
import { useFocusLanding } from '../../components/useFocusLanding';
import { DayArrows } from '../../components/WeekArrows';
import { AddDone } from './AddDone';
import { loadDoneScreen } from './data';
import { Button, Card, Empty, nothingTagged, Pill, TagFilter, TagPills, useFilterTags, useTagFilter } from '../../components/ds';
import './done.css';

/** Each kind's edge down its rows, as a block's is. */
const EDGE: Record<DoneKind, string> = { project: 'k-project', practice: 'k-practice', one_off: 'k-oneoff', planning: 'k-planning' };
const SEGMENTS: { kind: DoneKind; label: string; cls: string }[] = [
  { kind: 'project', label: 'Projects', cls: 'seg-project' },
  { kind: 'practice', label: 'Practices', cls: 'seg-practice' },
  { kind: 'one_off', label: 'One offs', cls: 'seg-maint' },
  { kind: 'planning', label: 'Planning', cls: 'seg-planning' },
];

/**
 * A name opens its popup: a task's, unless it was deleted since, and a practice's session or planning, with the block's
 * section at its top, as a calendar opens it.
 */
function Name(props: { item: DoneBlock | DoneFinish; title: string; taskId: string | null }) {
  const { item, title, taskId } = props;
  const opens = !!taskId && !item.deleted && (item.kind === 'project' || item.kind === 'one_off');
  const block = 'block' in item && (item.kind === 'practice' || item.kind === 'planning') && !item.deleted ? item.block : null;
  return (
    <span className="donename">
      {block ? <BlockName block={block} className="rowname" /> : opens ? <TaskName id={taskId} title={title} className="rowname" /> : <span>{title}</span>}
      {item.deleted && <Pill tone="grey">Deleted</Pill>}
    </span>
  );
}

const Length = (props: { minutes: Minutes }) => <Said shown={formatMinutes(props.minutes)} said={spokenMinutes(props.minutes)} />;

/**
 * One row of any list here: its kind's edge, when, a tick once it's finished, its name over its meta line, and one thing at
 * the end. At the large text sizes the time starts the meta line, so the name has the row's width, and the end goes under.
 */
function Row(props: {
  id?: string;
  kind: DoneKind;
  time: string;
  mark?: ReactNode;
  name: ReactNode;
  meta: ReactNode;
  tags?: ReactNode;
  /** More lines under the meta line: when each of a finish's blocks was. */
  lines?: ReactNode;
  end?: ReactNode;
}) {
  const large = useLargeText();
  const end = props.end && <span className="doneend">{props.end}</span>;
  return (
    <li className={`donerow ${EDGE[props.kind]}`} data-block={props.id} tabIndex={-1}>
      {!large && <span className="donetime">{props.time}</span>}
      {props.mark && (
        <span className="donemark" aria-hidden="true">
          {props.mark}
        </span>
      )}
      <span className="donewhat">
        {props.name}
        <span className="small quiet rowmeta">
          <span>
            {large && `${props.time} · `}
            {props.meta}
          </span>
          {props.tags}
        </span>
        {props.lines}
        {large && end}
      </span>
      {!large && end}
    </li>
  );
}

function Totals(props: { done: DoneDay; words: { shown: string; said: string } }) {
  const { worked_min, by_kind } = props.done.total;
  const shown = SEGMENTS.filter((s) => by_kind[s.kind] > 0);
  return (
    <section className="card donetot" aria-label="Totals">
      <div className="donetotline strong">
        <Said {...props.words} />
      </div>
      {worked_min > 0 && (
        <>
          <div className="capbar" role="img" aria-label={shown.map((s) => `${spokenMinutes(by_kind[s.kind])} ${s.label.toLowerCase()}`).join(', ')}>
            {shown.map((s) => (
              <span key={s.kind} className={s.cls} style={{ width: `${(by_kind[s.kind] / worked_min) * 100}%` }} />
            ))}
          </div>
          <div className="legend" aria-hidden="true">
            {shown.map((s) => (
              <span key={s.kind}>
                <i className={s.cls} />
                {s.label} {formatMinutes(by_kind[s.kind])}
              </span>
            ))}
          </div>
        </>
      )}
    </section>
  );
}

export default function DoneScreen(props: ScreenProps) {
  const { layout } = useApp();
  const nav = useNav();
  const today = useToday();
  const phone = layout === 'phone';
  // On phone, and at the large text sizes, a row's meta line has room for one time, not a range.
  const brief = useLargeText() || phone;
  const [day, setDay] = useState<LocalDate>(() => (props.params.day && props.params.day < today ? props.params.day : today));
  // Left on today, the page follows it when the day turns over; a day stepped to stays.
  const [seen, setSeen] = useState(today);
  if (seen !== today) {
    setSeen(today);
    if (day === seen) setDay(today);
  }
  // Choosing Done again in the sidebar comes back to today.
  const signal = useRef(nav.topSignal);
  useEffect(() => {
    if (signal.current !== nav.topSignal && nav.tab === 'done') setDay(today);
    signal.current = nav.topSignal;
  }, [nav.topSignal, nav.tab, today]);

  const read = useQuery((sql, clock) => loadDoneScreen(sql, clock, day), [day]).data;
  const known = useFilterTags(!!read)?.known;
  const all = read?.done;
  const { filter, setFilter, notice } = useTagFilter(known);
  const statusId = useId();
  const done = useMemo(() => all && doneShown(all, filter), [all, filter]);
  const [marking, setMarking] = useState<string | null>(null);
  const land = useFocusLanding();
  const root = useRef<HTMLDivElement>(null);
  const asked = marking ? done?.unmarked.find((u) => u.block.id === marking) : undefined;
  // Once answered, the block has left To answer: focus follows it into the list, or else to the page's heading.
  useEffect(() => {
    if (!marking || !done || asked) return;
    setMarking(null);
    land(() => root.current?.querySelector<HTMLElement>(`[data-block="${marking}"]`)?.closest('li') ?? root.current?.querySelector<HTMLElement>('.donehead h1'));
  }, [marking, done, asked, land]);

  useDrawn('nav.done', !!done);
  useDrawnMark('done', !!done);
  const className = phone ? 'stack donepage' : 'wrap stack24 donepage';
  if (!read || !all || !done) return <div className={className} />;
  const date = done.date;
  const range = (b: DoneBlock) => formatRange(b.block.start, b.block.end, b.zone);
  const where = (b: DoneBlock) => (b.kind === 'project' ? (b.project ?? KIND_WORD.project) : KIND_WORD[b.kind]);
  const finishedWhere = (f: DoneFinish) => {
    if (f.type === 'block') return where(f.work[0]!);
    if (f.type === 'milestone') return ['Milestone reached', f.project].filter(Boolean).join(', ');
    return f.kind === 'one_off' ? KIND_WORD.one_off : [f.project, f.milestone].filter(Boolean).join(', ');
  };
  const tagColour = (tag: string) => colourOf(tag, read.settings);
  // What the filter acts on: the finishes and the time worked.
  const listed = [...all.finished, ...all.worked];
  const shown = done.finished.length + done.worked.length;
  const describedBy = (known?.length ?? 0) > 0 || filter ? statusId : undefined;
  const slot = (
    <TagFilter
      filter={filter}
      onChange={setFilter}
      known={known ?? []}
      here={hereCounts(listed.map((x) => x.tags))}
      shown={shown}
      total={listed.length}
      colourOf={tagColour}
      phone={phone}
      statusId={statusId}
      notice={notice}
    />
  );
  const untagged = filter && listed.length > 0 && shown === 0;

  const words = doneWords(done.total);
  const work = (w: DoneWork) => (
    <Row
      key={w.block.id}
      id={w.block.id}
      kind={w.kind}
      time={formatTime(w.block.start, w.zone)}
      name={<Name item={w} title={w.block.title ?? ''} taskId={w.block.task_id} />}
      meta={brief ? where(w) : `${where(w)}, ${range(w)}`}
      end={
        <>
          <b>
            <Length minutes={w.minutes} />
          </b>
          {w.left != null && (
            <span>
              <Length minutes={w.left} /> left
            </span>
          )}
        </>
      }
    />
  );
  const finish = (f: DoneFinish) => {
    const minutes = f.work.reduce((sum, w) => sum + w.minutes, 0);
    const tags = tagsShown(f.tags, filter);
    return (
      <Row
        key={f.id}
        kind={f.kind}
        time={formatTime(f.at, f.zone)}
        mark={f.type === 'milestone' ? <MilestoneDiamond state={{ met: true }} /> : <i className="tick" />}
        name={<Name item={f.type === 'block' ? f.work[0]! : f} title={f.title} taskId={f.task_id} />}
        meta={finishedWhere(f)}
        tags={tags.length > 0 && <TagPills tags={tags} colourOf={tagColour} size="meta" />}
        lines={f.work.map((w) => (
          <span key={w.block.id} className="small quiet" data-block={w.block.id}>
            {range(w)}
          </span>
        ))}
        end={
          minutes > 0 && (
            <b>
              <Length minutes={minutes} />
            </b>
          )
        }
      />
    );
  };

  return (
    <div ref={root} className={className}>
      <PageTop title="Done" heading={{ tabIndex: -1, 'aria-describedby': describedBy }} end={slot} className="donehead">
        <DayArrows day={day} today={today} last={today} onDay={setDay} label={<PageWhen>{formatDayLong(date)}</PageWhen>} />
      </PageTop>
      {done.unmarked.length > 0 && (
        <Card title="To answer" className="donecard">
          <ul className="donelist">
            {done.unmarked.map((u) => (
              <Row
                key={u.block.id}
                id={u.block.id}
                kind={u.kind}
                time={formatTime(u.block.start, u.zone)}
                name={<Name item={u} title={u.block.title ?? ''} taskId={u.block.task_id} />}
                meta={`${where(u)}, ${brief ? `until ${formatTime(u.block.end, u.zone)}` : range(u)}`}
                end={
                  <Button variant="quiet" size="compact" type="button" aria-haspopup="dialog" aria-label={`Answer: ${u.block.title ?? 'this block'}`} onClick={() => setMarking(u.block.id)}>
                    Answer
                  </Button>
                }
              />
            ))}
          </ul>
        </Card>
      )}
      {words && <Totals done={done} words={words} />}
      {/* Add something you did sits at the foot of the day's finished list, or under the line that says there's nothing. It
          follows the day chosen rather than the day drawn, which lags while the next loads: keyed to the drawn day, a line
          opened in that moment would close as the day arrived. */}
      <Card title="Done" className="donecard">
        {done.finished.length > 0 ? (
          <ul className="donelist">{done.finished.map(finish)}</ul>
        ) : untagged ? (
          <Empty>{nothingTagged('Done', filter)}</Empty>
        ) : (
          !words && <Empty>{date === today ? 'Nothing done yet today.' : `Nothing done on ${formatWeekdayLong(date)}.`}</Empty>
        )}
        <AddDone key={day} day={day} tags={filter?.tags ?? []} colourOf={tagColour} />
      </Card>
      {done.worked.length > 0 && (
        <Card title="Time worked" className="donecard">
          <ul className="donelist">{done.worked.map(work)}</ul>
        </Card>
      )}
      {asked && <MissedSheet blocks={[asked.block]} onClose={() => setMarking(null)} />}
    </div>
  );
}
