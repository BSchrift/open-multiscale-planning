// Done: one day's list of what was done and the time worked, any day up to today, stepped a day at a time as Week
// steps weeks. Totals first, then Done, Time worked, and the blocks that ended with no answer, each in the order it
// happened. Mark how it went asks such a block the missed blocks question, whose answer moves it into the list, with
// Undo. Nothing here is stored: it's all read from the records (core/done.ts). Add something you did, under Done,
// writes a done one off to the day shown (AddDone). Params: day, to open on that day, as Today's line and Week's day
// headings do. The tag filter's slot after the title shows only what has the chosen tags in Done and Time worked,
// the totals adding up only that, and Add something you did starts with those tags. All is everything done, newest
// first, with a search (DoneList). A done task's circle unmarks it (finishMarks).

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { addDays, formatDayLong, formatMinutes, formatTime } from '../../../core/dates';
import { doneShown } from '../../../core/done';
import type { DoneBlock, DoneDay, DoneFinish, DoneKind, DoneWork } from '../../../core/done';
import { finishTags } from '../../../core/queries';
import { colourOf, hereCounts, matchesFilter, tagsShown } from '../../../core/tags';
import type { TagColour } from '../../../core/tags';
import type { LocalDate } from '../../../core/types';
import { useDoneView } from '../../app/doneView';
import type { DoneView } from '../../app/doneView';
import { useDrawn, useDrawnMark } from '../../app/drawn';
import { useNav } from '../../app/nav';
import type { ScreenProps } from '../../app/registry';
import { useApp, useQuery, useToday } from '../../app/store';
import { formatRange, KIND_WORD } from '../../components/blocks/describe';
import { BlockName } from '../../components/blocks/BlockName';
import { MissedSheet } from '../../components/blocks/MissedSheet';
import { TaskName } from '../../components/task/TaskName';
import { useFocusLanding } from '../../components/useFocusLanding';
import { DayArrows } from '../../components/WeekArrows';
import { AddDone } from './AddDone';
import { loadDoneScreen } from './data';
import { DoneList, finishedWhere } from './DoneList';
import { FinishMark, useFinishMarks } from './finishMarks';
import { doneOption } from './option';
import '../week/week.css';
import './done.css';
import { Button, nothingTagged, Segmented, TagFilter, useFilterTags, useTagFilter } from '../../components/ds';
import { Icon } from '../../components/ds/Icon';
import { TagPills } from '../../components/ds/TagPill';

/** Week's colours for each kind. */
const SWATCH: Record<DoneKind, string> = { project: 'blk k-project', practice: 'blk k-practice', one_off: 'blk k-oneoff', planning: 'blk k-planning' };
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
    <span>
      {block ? <BlockName block={block} className="rowname" /> : opens ? <TaskName id={taskId} title={title} className="rowname" /> : title}
      {item.deleted && <span className="donedel">deleted</span>}
    </span>
  );
}

/** A finish's line: where it's from, then its tags, which wrap under it at larger sizes. */
function FinishedLine(props: { where: string; tags: readonly string[]; colourOf(tag: string): TagColour }) {
  if (!props.tags.length) return <span className="small quiet">{props.where}</span>;
  return (
    <span className="small quiet rowmeta">
      {props.where && <span>{props.where}</span>}
      <TagPills tags={props.tags} colourOf={props.colourOf} size="meta" />
    </span>
  );
}

/** Empty, only its foot shows, in the same place, so what the foot holds keeps its state and focus as the list fills. */
function Group(props: { title: string; children: ReactNode; foot?: ReactNode; empty?: boolean }) {
  const id = useId();
  // One level under the page's heading: desktop's h1, the phone's h2. Drawn the same either way.
  const Heading = useApp().layout === 'phone' ? 'h3' : 'h2';
  return (
    <section className="stack8" aria-labelledby={props.empty ? undefined : id}>
      {!props.empty && (
        <Heading id={id} className="subhead">
          {props.title}
        </Heading>
      )}
      {!props.empty && <ul className="card donelist">{props.children}</ul>}
      {props.foot}
    </section>
  );
}

function Totals(props: { done: DoneDay }) {
  const { finished, worked_min, by_kind } = props.done.total;
  const shown = SEGMENTS.filter((s) => by_kind[s.kind] > 0);
  return (
    <section className="card donetot" aria-label="Totals">
      <div className="donetotline">
        <span className="strong">{`${finished} done`}</span>
        {worked_min > 0 && (
          <>
            {' · '}
            <span className="strong">{formatMinutes(worked_min)}</span> worked
          </>
        )}
      </div>
      {worked_min > 0 && (
        <>
          <div className="capbar" role="img" aria-label={shown.map((s) => `${formatMinutes(by_kind[s.kind])} ${s.label.toLowerCase()}`).join(', ')}>
            {shown.map((s) => (
              <span key={s.kind} className={s.cls} style={{ width: `${(by_kind[s.kind] / worked_min) * 100}%` }} />
            ))}
          </div>
          <div className="legend">
            {shown.map((s) => (
              <span key={s.kind}>
                <i className={SWATCH[s.kind]} />
                {`${s.label} ${formatMinutes(by_kind[s.kind])}`}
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

  // The view last used here, except that a day asked for, as from Today's line or Week's headings, shows as a day.
  const [lastView, keepView] = useDoneView();
  const [chosen, setChosen] = useState<DoneView>(props.params.day ? 'day' : lastView);
  const view = doneOption() === 'a' ? chosen : 'day';
  const setView = (to: DoneView) => {
    setChosen(to);
    keepView(to);
  };
  const [typed, setTyped] = useState('');
  const marks = useFinishMarks(day);

  const read = useQuery((sql, clock) => loadDoneScreen(sql, clock, day), [day]).data;
  const known = useFilterTags(!!read)?.known;
  const all = read?.done;
  const { filter, setFilter, notice } = useTagFilter(known);
  // All's figures for the filter, over everything done; read only once there's a tag to filter by.
  const everything = view === 'all' && !!known?.length;
  const tagSets = useQuery(async (sql) => (everything ? finishTags(sql) : []), [everything]).data ?? [];
  const statusId = useId();
  const done = useMemo(() => all && doneShown(all, filter), [all, filter]);
  const [marking, setMarking] = useState<string | null>(null);
  const land = useFocusLanding();
  const root = useRef<HTMLDivElement>(null);
  const asked = marking ? done?.unmarked.find((u) => u.block.id === marking) : undefined;
  // Once answered, the block has left Not marked yet: focus follows it into the list, or else to the day's heading.
  useEffect(() => {
    if (!marking || !done || asked) return;
    setMarking(null);
    land(() => root.current?.querySelector<HTMLElement>(`[data-block="${marking}"]`)?.closest('li') ?? root.current?.querySelector<HTMLElement>('.donehead h1, .donehead h2'));
  }, [marking, done, asked, land]);

  useDrawn('nav.done', !!done);
  useDrawnMark('done', !!done);
  const className = phone ? 'stack donepage' : 'wrap stack24 donepage';
  if (!read || !all || !done) return <div className={className} />;
  const date = done.date;
  const title = formatDayLong(date);
  const range = (b: DoneBlock) => formatRange(b.block.start, b.block.end, b.zone);
  const where = (b: DoneBlock) => (b.kind === 'project' ? (b.project ?? KIND_WORD.project) : KIND_WORD[b.kind]);
  const tagColour = (tag: string) => colourOf(tag, read.settings);
  // What the filter acts on: the finishes and the time worked.
  const listed = [...all.finished, ...all.worked];
  const shown = done.finished.length + done.worked.length;
  const describedBy = (known?.length ?? 0) > 0 || filter ? statusId : undefined;
  const sum = (of: typeof tagSets) => of.reduce((n, s) => n + s.n, 0);
  const ofAll = new Map<string, number>();
  for (const s of tagSets) for (const tag of s.tags) ofAll.set(tag, (ofAll.get(tag) ?? 0) + s.n);
  const slot = (
    <TagFilter
      filter={filter}
      onChange={setFilter}
      known={known ?? []}
      here={view === 'all' ? ofAll : hereCounts(listed.map((x) => x.tags))}
      shown={view === 'all' ? sum(tagSets.filter((s) => !filter || matchesFilter(s.tags, filter))) : shown}
      total={view === 'all' ? sum(tagSets) : listed.length}
      colourOf={tagColour}
      phone={phone}
      statusId={statusId}
      notice={notice}
    />
  );
  const untagged = filter && listed.length > 0 && shown === 0;

  const views = doneOption() === 'a' && (
    <Segmented label="Show" wide={phone} options={[['day', 'By day'], ['all', 'All']]} value={view} onChange={(to) => setView(to)} />
  );
  // On phone both views have the same lines at the top, so nothing moves as one changes to the other: the title, with
  // Today at its end on another day, the views, then the day or the search, then the tags.
  const phoneTop = (line: ReactNode, end?: ReactNode) => (
    <>
      <div className="between donetitle">
        <h1 tabIndex={-1} aria-describedby={view === 'all' ? describedBy : undefined}>
          Done
        </h1>
        {end}
      </div>
      {views}
      {line}
    </>
  );
  if (views && view === 'all') {
    const search = <input className="field" type="search" aria-label="Search done tasks" placeholder="Search" value={typed} onChange={(event) => setTyped(event.target.value)} />;
    return (
      <div ref={root} className={className}>
        {phone ? (
          <>
            {phoneTop(<div className="stack8 doneline3">{search}</div>)}
            {slot}
          </>
        ) : (
          <div className="stack">
            <div className="between donetop">
              <div className="row wkhead donehead">
                <h1 tabIndex={-1} aria-describedby={describedBy}>
                  Done
                </h1>
                {slot}
              </div>
              {views}
            </div>
            {search}
          </div>
        )}
        <DoneList typed={typed} known={known ?? []} filter={filter} colourOf={tagColour} />
      </div>
    );
  }

  const toToday = day !== today && (
    <Button type="button" onClick={() => setDay(today)}>
      Today
    </Button>
  );
  const byDay = phone ? (
    <div className={views ? 'stack8 donehead doneline3' : 'stack8 donehead'}>
      <div className="between">
        <button className="icbtn" type="button" aria-label="Previous day" onClick={() => setDay(addDays(day, -1))}>
          <Icon name="chevron-left" />
        </button>
        <div className="wktitle">
          {!views && <div className="small quiet">Done</div>}
          <h2 tabIndex={-1} aria-describedby={describedBy}>
            {title}
          </h2>
        </div>
        <button className="icbtn" type="button" aria-label="Next day" disabled={day >= today} onClick={() => setDay(addDays(day, 1))}>
          <Icon name="chevron-right" />
        </button>
      </div>
      {!views && toToday && <div className="wkcenter">{toToday}</div>}
    </div>
  ) : (
    <div className="row wkhead donehead">
      <DayArrows day={day} today={today} last={today} onDay={setDay} />
      <div>
        <div className="date">Done</div>
        <h1 tabIndex={-1} aria-describedby={describedBy}>
          {title}
        </h1>
      </div>
      {slot}
    </div>
  );

  const head = phone ? (
    views ? phoneTop(byDay, toToday) : byDay
  ) : (
    <div className="between donetop">
      {byDay}
      {views}
    </div>
  );

  // Unmarked here, a finish keeps its row and the time under it.
  const finished = marks.rows(done, 1);
  const under = new Set(finished.flatMap((r) => r.finish.work.map((w) => w.block.id)));
  const worked = done.worked.filter((w) => !under.has(w.block.id));

  const work = (w: DoneWork) => (
    <li key={w.block.id} className="donerow" data-block={w.block.id} tabIndex={-1}>
      <span className="donetime">{formatTime(w.block.start, w.zone)}</span>
      <span className="donemark" aria-hidden="true">
        <i className={`sw ${SWATCH[w.kind]}`} />
      </span>
      <span className="donewhat">
        <Name item={w} title={w.block.title ?? ''} taskId={w.block.task_id} />
        <span className="small quiet">{`${where(w)}${phone ? '' : `, ${range(w)}`}`}</span>
      </span>
      <span className="doneend">
        <b>{formatMinutes(w.minutes)}</b>
        {w.left != null && `${formatMinutes(w.left)} left`}
      </span>
    </li>
  );

  return (
    <div ref={root} className={className}>
      {head}
      {phone && slot}
      {done.total.finished > 0 ? (
        <Totals done={done} />
      ) : (
        <div className="card doneempty">
          {untagged ? nothingTagged('Done', filter) : date === today ? 'Nothing done yet today' : `Nothing done on ${title.split(',')[0]}`}
        </div>
      )}
      {/* Add something you did sits under the day's finished list, or under the line that says there's none. It follows
          the day chosen rather than the day drawn, which lags while the next loads: keyed to the drawn day, a line
          opened in that moment would close as the day arrived. */}
      <Group title="Done" empty={!finished.length} foot={<AddDone key={day} day={day} tags={filter?.tags ?? []} colourOf={tagColour} />}>
        {finished.map(({ finish: f, done: on }) => (
          <li key={f.id} className="donerow" tabIndex={-1}>
            <span className="donetime">{formatTime(f.at, f.zone)}</span>
            <FinishMark row={{ finish: f, done: on }} onFlip={(to) => void marks.flip(done, f, to)} />
            <span className="donewhat">
              <Name item={f} title={f.title} taskId={f.task_id} />
              <FinishedLine where={on ? finishedWhere(f) : 'Not done'} tags={tagsShown(f.tags, filter)} colourOf={tagColour} />
              {f.work.map((w) => (
                <span key={w.block.id} className="donesub small quiet" data-block={w.block.id}>
                  <i className={`sw ${SWATCH[w.kind]}`} aria-hidden="true" />
                  {`${range(w)} · ${formatMinutes(w.minutes)}`}
                </span>
              ))}
            </span>
          </li>
        ))}
      </Group>
      {worked.length > 0 && <Group title="Time worked">{worked.map(work)}</Group>}
      {done.unmarked.length > 0 && (
        <Group title="Not marked yet">
          {done.unmarked.map((u) => (
            <li key={u.block.id} className="donerow unmarked" data-block={u.block.id} tabIndex={-1}>
              <span className="donetime">{formatTime(u.block.start, u.zone)}</span>
              <span className="donemark" aria-hidden="true">
                <i className={`sw ${SWATCH[u.kind]}`} />
              </span>
              <span className="donewhat">
                <Name item={u} title={u.block.title ?? ''} taskId={u.block.task_id} />
                <span className="small quiet">{`${where(u)}, ${phone ? `until ${formatTime(u.block.end, u.zone)}` : range(u)}`}</span>
              </span>
              <Button size="compact" type="button" aria-label={`Mark how it went: ${u.block.title ?? 'this block'}`} onClick={() => setMarking(u.block.id)}>
                Mark how it went
              </Button>
            </li>
          ))}
        </Group>
      )}
      {asked && <MissedSheet blocks={[asked.block]} onClose={() => setMarking(null)} />}
    </div>
  );
}
