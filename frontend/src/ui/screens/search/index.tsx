// Search, from anywhere (the full-text search spec): one field, Tasks, Notes and Done as chips, then what matches in
// groups, best first (core/search.ts), with the words typed in bold and, where the match isn't in a title, the line
// it's on. Each group shows its best five and Show all; a chip, or Show all, shows one kind fifty at a time. Choosing a
// row opens it where it opens elsewhere: a task in its popup and a note in its, both over Search, which comes back with
// the same row lit when they close; a goal, project or practice on its page. On desktop it's a dialog near the top,
// built like Capture's. On phone it's a page of its own, the tab bar's circle lit, with its field low above the tab bar
// by the thumb, and nothing lit until a key is used; the keyboard's Search key opens the first row.

import { useContext, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { FocusEvent, KeyboardEvent, ReactNode } from 'react';
import { backlogGoal, isBacklog } from '../../../core/backlog';
import { today } from '../../../core/dates';
import { tagList } from '../../../core/queries';
import { getRecords, getSettings } from '../../../core/records';
import { readQuery, searchList } from '../../../core/search';
import type { Group, Hit, Place, SearchKind } from '../../../core/search';
import { colourOf } from '../../../core/tags';
import { useLargeText } from '../../app/largeText';
import { AreaScreen } from '../../app/Shell';
import { PaneShown, useNav } from '../../app/nav';
import { useApp, useQuery } from '../../app/store';
import type { ScreenProps } from '../../app/registry';
import { AnswerBadge, Chip, Icon, TagFills, TagPills } from '../../components/ds';
import { LOOK } from '../../components/ds/Block';
import { mark, optionId, SearchList, step } from '../../components/SearchList';
import type { Choice, ChoiceGroup } from '../../components/SearchList';
import { useDialogFocus } from '../../components/useDialogFocus';
import { NotePopup } from '../notes/NotePopup';
import { useHomes } from '../notes/HomePicker';
import { countWords, resultRows } from './rows';
import type { PlaceInfo, ResultRow } from './rows';
import './search.css';

/** Each group's rows with nothing chosen; one kind shows this many at a time. */
const BEST = 5;
const PAGE = 50;
/** The status is said once typing has paused this long. */
const SAY_MS = 500;
/** Page Up and Page Down move the lit row this far. */
const PAGE_ROWS = 10;

const CHIPS: readonly (readonly [SearchKind, string])[] = [
  ['task', 'Tasks'],
  ['note', 'Notes'],
  ['done', 'Done'],
];
const HEADINGS: Record<Group['kind'], string> = { task: 'Tasks', note: 'Notes', done: 'Done', place: 'Goals and projects' };
/** A group's Show all, as "Show all 6 done". */
const ALL_WORDS: Record<Group['kind'], (n: number) => string> = {
  task: (n) => `Show all ${n} tasks`,
  note: (n) => `Show all ${n} notes`,
  done: (n) => `Show all ${n} done`,
  place: (n) => `Show all ${n} goals and projects`,
};
const NONE: readonly string[] = [];

interface Shown {
  kind: Group['kind'];
  total: number;
  rows: ResultRow[];
}

type Opened = { task: string } | { note: string } | null;

export default function SearchScreen(props: ScreenProps) {
  const { db, clock } = useApp();
  const nav = useNav();
  const [typed, setTyped] = useState('');
  const [kind, setKind] = useState<Group['kind'] | null>(null);
  const [pages, setPages] = useState(1);
  const phone = props.layout === 'phone';
  const big = useLargeText() ? ' big' : '';
  // The lit row; on phone none until a key is used.
  const [at, setAt] = useState(phone ? -1 : 0);
  const start = phone ? -1 : 0;
  const [opened, setOpened] = useState<Opened>(null);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();

  const homes = useHomes();
  const places = useMemo(() => (homes ?? []).flatMap((o): Place[] => (o.home ? [{ id: o.home.id, type: o.home.type, title: o.label }] : [])), [homes]);
  const placeInfo = useMemo(() => new Map((homes ?? []).flatMap((o): [string, PlaceInfo][] => (o.home ? [[o.home.id, { title: o.label, type: o.type, when: o.when }]] : []))), [homes]);
  // The tags someone has, read when the first # is typed, as Capture does.
  const tagged = /[#＃]/.test(typed);
  const known = useQuery(async (sql) => (tagged ? (await tagList(sql)).map((t) => t.tag) : NONE), [tagged]).data ?? NONE;
  const settings = useQuery((sql) => getSettings(sql), []).data;
  const query = useMemo(() => readQuery(typed, known), [typed, known]);

  const found = useQuery(
    async (sql) => {
      if (!query.words.length && !query.tags.length) return null;
      const list = searchList(db);
      await list.ready();
      const groups = list.find(typed, known, places);
      const counts = { task: 0, note: 0, done: 0, places: [] as PlaceInfo[] };
      for (const g of groups) {
        if (g.kind === 'place') counts.places = g.hits.flatMap((h) => placeInfo.get(h.id) ?? []);
        else counts[g.kind] = g.hits.length;
      }
      // Only the rows on screen are read again, for their words as written.
      const shown = groups.filter((g) => !kind || g.kind === kind).map((g) => ({ kind: g.kind, total: g.hits.length, hits: g.hits.slice(0, kind ? PAGE * pages : BEST) }));
      const hits = shown.flatMap((g) => g.hits);
      const taskIds = [...new Set(hits.flatMap((h) => (h.kind === 'task' || h.kind === 'done' ? [h.of ?? h.id] : [])))];
      const tasks = await getRecords(sql, 'task', taskIds);
      const notes = await getRecords(sql, 'memo', hits.filter((h) => h.kind === 'note').map((h) => h.id));
      const homeIds = [...new Set([...tasks.map((t) => t.project_id ?? ''), ...notes.map((n) => n.home?.id ?? '')].filter(Boolean))];
      const goalIds = [...homeIds.filter((id) => isBacklog({ id })).map((id) => backlogGoal({ id })), ...homeIds];
      const names = new Map<string, string>();
      for (const type of ['project', 'objective', 'practice'] as const) {
        for (const r of await getRecords(sql, type, type === 'objective' ? goalIds : homeIds)) names.set(r.id, r.title);
      }
      const records = { tasks: new Map(tasks.map((t) => [t.id, t])), notes: new Map(notes.map((n) => [n.id, n])), places: placeInfo, names };
      const result: Shown[] = shown.map((g) => ({ kind: g.kind, total: g.total, rows: resultRows(g.hits, records, query, clock.zone(), today(clock)) }));
      return { groups: result, counts };
    },
    [typed, known, places, placeInfo, kind, pages],
  );
  const data = found.data;

  // The rows, then each group's Show all, or Show 50 more for one kind, as options the arrows reach.
  const groups: ChoiceGroup[] = (data?.groups ?? []).map((g) => {
    const choices: Choice[] = g.rows.map((r) => ({ key: r.key, said: r.said, body: <RowBody row={r} typed={typed} colourOf={(t) => colourOf(t, settings ?? {})} /> }));
    const more = kind ? g.total - g.rows.length : g.total > g.rows.length ? g.total : 0;
    if (more > 0) {
      const words = kind ? `Show ${Math.min(PAGE, more)} more` : ALL_WORDS[g.kind](g.total);
      choices.push({ key: `all:${g.kind}`, said: words, className: 'srall', body: <span>{words}</span> });
    }
    return { key: g.kind, label: HEADINGS[g.kind], choices };
  });
  const choices = groups.flatMap((g) => g.choices);
  const lit = at < 0 ? -1 : Math.min(at, choices.length - 1);
  const empty = !query.words.length && !query.tags.length;
  const none = !empty && data !== undefined && !choices.length;
  const status = data ? countWords(data.counts) : '';

  // What a screen reader hears, once typing pauses: the counts, or that nothing matches.
  const [heard, setHeard] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setHeard(empty ? '' : status), SAY_MS);
    return () => clearTimeout(timer);
  }, [status, empty]);

  // iOS moves a page to put the field that takes focus in the middle of the room over the keyboard, though it's in full
  // view, unless the page asks it not to. A tap's own focus can't ask, so on phone a tap focuses it the same way.
  const focusField = () => input.current?.focus({ preventScroll: true });
  // Back from a task's or a note's popup, the field has focus again, with the same row lit; on phone, so it is each time
  // the page shows, with the keyboard up.
  const shown = useContext(PaneShown);
  useEffect(() => {
    if (!opened && shown !== false) focusField();
  }, [opened, shown]);

  // On phone the list goes when the app does, so it holds no memory in the background; Search builds it again.
  useEffect(() => {
    if (!phone) return;
    const onHide = () => document.visibilityState === 'hidden' && searchList(db).drop();
    document.addEventListener('visibilitychange', onHide);
    return () => document.removeEventListener('visibilitychange', onHide);
  }, [phone, db]);

  // Esc clears what's typed, then closes; never while an input method is composing.
  const typedRef = useRef(typed);
  typedRef.current = typed;
  useEffect(() => {
    const field = input.current;
    if (!field) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (event.isComposing) return event.stopPropagation();
      if (typedRef.current) {
        event.stopPropagation();
        setTyped('');
        setKind(null);
        setAt(start);
      }
    };
    field.addEventListener('keydown', onKey);
    return () => field.removeEventListener('keydown', onKey);
  }, []);

  const choose = (choice: Choice | undefined) => {
    if (!choice) return;
    if (choice.key.startsWith('all:')) {
      if (kind) setPages(pages + 1);
      else {
        setKind(choice.key.slice(4) as Group['kind']);
        setPages(1);
        setAt(phone ? -1 : 0);
      }
      return;
    }
    const row = data?.groups.flatMap((g) => g.rows).find((r) => r.key === choice.key);
    if (!row) return;
    const hit: Hit = row.hit;
    if (hit.kind === 'note') return setOpened({ note: hit.id });
    if (hit.kind !== 'place') return setOpened({ task: hit.of ?? hit.id });
    props.close();
    if (row.mark === 'project') nav.go('plan', isBacklog({ id: hit.id }) ? { backlog: backlogGoal({ id: hit.id }) } : { project: hit.id });
    else nav.go('plan', { show: hit.id });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.altKey || event.metaKey || event.ctrlKey || event.nativeEvent.isComposing || !choices.length) return;
    const to = (i: number) => {
      event.preventDefault();
      setAt(Math.max(0, Math.min(choices.length - 1, i)));
    };
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') to(step(choices, lit, event.key === 'ArrowDown' ? 1 : -1));
    else if (event.key === 'Home') to(0);
    else if (event.key === 'End') to(choices.length - 1);
    else if (event.key === 'PageDown') to(lit + PAGE_ROWS);
    else if (event.key === 'PageUp') to(lit - PAGE_ROWS);
    else if (event.key === 'Enter') {
      event.preventDefault();
      // With nothing lit, as on phone, the first row.
      choose(choices[Math.max(0, lit)]);
    }
  };

  const typedTags = new Set(query.tags);
  const field = (
    <TagFills value={typed} fieldClass="capinput srinput" colourOf={(t) => (typedTags.has(t) ? colourOf(t, settings ?? {}) : null)}>
      <input
        ref={input}
        className="capinput srinput tagfillsfield"
        autoFocus={!phone}
        onMouseDown={(event) => {
          if (!phone || event.currentTarget === document.activeElement) return;
          event.preventDefault();
          focusField();
        }}
        role="combobox"
        aria-label="Search"
        aria-expanded={choices.length > 0}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={choices.length && lit >= 0 ? optionId(listId, lit) : undefined}
        autoComplete="off"
        spellCheck={false}
        enterKeyHint="search"
        placeholder="Search tasks, notes and done"
        value={typed}
        onChange={(event) => {
          setTyped(event.target.value);
          setPages(1);
          setAt(start);
        }}
        onKeyDown={onKeyDown}
      />
    </TagFills>
  );

  const close = props.close;
  const popup =
    opened && 'task' in opened ? (
      <AreaScreen area="task" params={{ task: opened.task }} presentation="overlay" close={() => setOpened(null)} />
    ) : opened && 'note' in opened ? (
      <NotePopup
        id={opened.note}
        close={() => {
          setOpened(null);
          focusField();
        }}
      />
    ) : null;

  const chips = (
    <Chips
      kind={kind && kind !== 'place' ? kind : null}
      onKind={(k) => {
        setKind(k);
        setPages(1);
        setAt(start);
        focusField();
      }}
    />
  );
  const results = choices.length > 0 && <SearchList id={listId} label="Search results" groups={groups} lit={lit} onChoose={choose} />;
  const nothing = none && <p className="srnone">{`No matches for “${typed.trim()}”`}</p>;
  // Mounted empty from the start, as a live region that arrives already filled can go unread.
  const said = (
    <span className="sr" role="status">
      {heard}
    </span>
  );

  if (phone) {
    return (
      <div className={`srpage${big}`}>
        <h1>Search</h1>
        {chips}
        {!empty && (results || nothing) && <div className="card srcard">{results || nothing}</div>}
        <div className={`srdock${big}`} role="search" onFocus={dockFocused} onBlur={dockBlurred}>
          <div className="srfield">
            <Icon name="search" />
            {field}
          </div>
        </div>
        {said}
        {popup}
      </div>
    );
  }

  return (
    <>
      <div className="capoverlay sroverlay" style={opened ? { display: 'none' } : undefined} onMouseDown={(e) => e.target === e.currentTarget && close()}>
        <SearchDialog onClose={close}>
          <div className="srfield">
            <Icon name="search" size={16} />
            {field}
          </div>
          {chips}
          {!empty && (
            <div className="srresults">
              {results}
              {nothing}
            </div>
          )}
          <div className="capfoot">
            <span className="srstatus" aria-hidden="true">
              {!empty && choices.length > 0 ? status : ''}
            </span>
            {said}
            <span className="row capkeys">
              <button className="capact" type="button" onClick={close}>
                <kbd className="keycap" aria-hidden="true">
                  esc
                </kbd>
                Close
              </button>
              {choices.length > 0 && (
                <button className="capact ready" type="button" onClick={() => choose(choices[Math.max(0, lit)])}>
                  <kbd className="keycap" aria-hidden="true">
                    ↵
                  </kbd>
                  Open
                </button>
              )}
            </span>
          </div>
        </SearchDialog>
      </div>
      {popup}
    </>
  );
}

/**
 * Whether the docked field is typed in, which holds it and the tab bar above the keyboard (shell.css), until a frame after
 * it lets go: a tap takes focus from the field as it begins, and what it's on mustn't have moved by its end.
 */
const dockFocused = (event: FocusEvent<HTMLElement>) => void (event.currentTarget.dataset.typing = '');
const dockBlurred = ({ currentTarget: dock }: FocusEvent<HTMLElement>) =>
  requestAnimationFrame(() => {
    if (!dock.contains(document.activeElement)) delete dock.dataset.typing;
  });

function SearchDialog(props: { onClose(): void; children: ReactNode }) {
  const ref = useDialogFocus<HTMLDivElement>(props.onClose);
  return (
    <div ref={ref} className="capsheet srsheet" role="dialog" aria-modal="true" aria-label="Search" tabIndex={-1}>
      {props.children}
    </div>
  );
}

/** Tasks, Notes and Done: one tab stop, the arrows moving between them. None chosen shows everything. */
function Chips(props: { kind: SearchKind | null; onKind(kind: SearchKind | null): void }) {
  const [focus, setFocus] = useState(0);
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const by = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (!by) return;
    event.preventDefault();
    const next = (focus + by + CHIPS.length) % CHIPS.length;
    setFocus(next);
    refs.current[next]?.focus();
  };
  return (
    <div className="srchips" role="toolbar" aria-label="Show only" onKeyDown={onKeyDown}>
      {CHIPS.map(([k, label], i) => (
        <Chip
          key={k}
          ref={(el) => void (refs.current[i] = el)}
          pressed={props.kind === k}
          tabIndex={i === focus ? 0 : -1}
          onFocus={() => setFocus(i)}
          onClick={() => props.onKind(props.kind === k ? null : k)}
        >
          {label}
        </Chip>
      ))}
    </div>
  );
}

const DOTS = { project: LOOK.project, oneoff: LOOK.one_off } as const;

/** A row: its mark on the title's line, the title with the words typed in bold, the meta line, then the match's line. */
function RowBody(props: { row: ResultRow; typed: string; colourOf: Parameters<typeof TagPills>[0]['colourOf'] }) {
  const { row, typed } = props;
  const dot = row.mark === 'project' || row.mark === 'oneoff' ? DOTS[row.mark] : null;
  return (
    <>
      <span className="srmark" aria-hidden="true">
        {dot ? (
          <span className={`pkkind k-${dot}`} />
        ) : row.mark === 'done' || row.mark === 'cancelled' ? (
          <AnswerBadge answer={row.mark === 'done' ? 'done' : 'notdone'} />
        ) : (
          <Icon name={row.mark === 'note' ? 'note' : row.mark === 'inbox' ? 'inbox' : 'goals'} size={16} />
        )}
      </span>
      <span className="pkmain">
        <span className="pktitle">{mark(row.title, typed)}</span>
        {row.context && row.hit.kind === 'note' && <span className="srctx">{mark(row.context, typed)}</span>}
        <span className="pkmeta srmeta">
          {row.meta.join(' · ')}
          {row.tags.length > 0 && <TagPills tags={row.tags} colourOf={props.colourOf} size="caption" />}
        </span>
        {row.context && row.hit.kind !== 'note' && <span className="srctx">{mark(row.context, typed)}</span>}
      </span>
    </>
  );
}
