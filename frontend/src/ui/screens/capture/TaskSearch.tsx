// The search of the tasks you have that Capture's field is, for Capture and for the forms that add a task to one place:
// Pick's + Task and + One off, a project's Add task and a goal backlog's Add task. The field is a combobox whose list
// starts on the new task, lit, which Enter adds as ever, then the tasks that match under where they live, practices
// last; the arrows move the lit row and Enter or a click on a task opens it instead. Once typing pauses, a screen reader
// hears how many match. A row can carry a second cell, such as Pick's week chip; the list is then a grid, and Left and
// Right reach the chip.
// In a form, the list drops over the fields from under Title while Title has focus and what's typed matches, with the
// form's own place first; Esc closes it before the form. Picking a task opens its popup over the form, which stays, with
// the page behind inert; when the popup closes, focus is back in Title, the text kept and the new task lit again.
// Every other title of a task is the same field without the search (TitleField), as each takes tags (tags.tsx), whose list
// takes the tasks' place while the caret is in a tag word.

import { startTransition, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ComponentProps, KeyboardEvent } from 'react';
import { flushSync } from 'react-dom';
import { MAX_TITLE } from '../../../core/captureTitle';
import { projectWhens } from '../../../core/projectWhen';
import { openTasks } from '../../../core/queries';
import { listRecords } from '../../../core/records';
import { useNav, useOverlay } from '../../app/nav';
import { useQuery } from '../../app/store';
import { LOOK } from '../../components/ds/Block';
import { Icon } from '../../components/ds/Icon';
import { cellId, count, isGrid, mark, optionId, SearchList, step } from '../../components/SearchList';
import type { Choice, ChoiceGroup } from '../../components/SearchList';
import { openFindable, search } from './existing';
import { CaptureLine } from './tags';
import type { TitleTags } from './tags';
import type { FoundTask, TaskFinder } from '.';

/**
 * The most tasks the search draws, after the new task: enough to find one by a few letters, while a letter or two on
 * years of tasks, which can match hundreds, draws no more, so typing stays quick. Typing on narrows it.
 */
const MAX_SHOWN = 20;
/** How long after a letter its matches are looked for, if no other comes: a quick typist's keys are 80 ms apart or more. */
const LOOK_MS = 50;
/** How long typing pauses before a screen reader hears the count, so it isn't talked over by each key's. */
const SAY_MS = 500;
const NEW = 'new';

/** A chip beside a task in the list, such as Pick's week chip: what it shows and says, and what a tap does, if anything. */
export interface FoundChip {
  text: string;
  said: string;
  /** Already in: tinted, and not a button. */
  on?: boolean;
  oneOff?: boolean;
  /** Text after a plus icon, as Pick's time button shows it. */
  plus?: boolean;
  run?(): void;
}

/**
 * What the finder last looked for, and with what tasks: what's typed is looked for once its letter is drawn and no key has
 * come for LOOK_MS, and only while none waits, as five years of tasks take a slowed-down phone longer than the gap between
 * two keys. Not while busy, so a save never waits for it. now looks at once.
 */
export function useLook(finder: TaskFinder | undefined, typed: string, busy: boolean): { find: TaskFinder['find'] | undefined; typed: string; now(): void } {
  const find = finder?.find;
  const [look, setLook] = useState({ find, typed });
  const start = useRef(finder?.start);
  start.current = finder?.start;
  useEffect(() => {
    if (!find || busy) return;
    let timer = 0;
    const frame = requestAnimationFrame(() => {
      timer = window.setTimeout(() => {
        start.current?.();
        startTransition(() => setLook({ find, typed }));
      }, LOOK_MS);
    });
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, [find, typed, busy]);
  return { ...look, now: () => flushSync(() => setLook({ find, typed })) };
}

/**
 * The open tasks and active practices you have, and picking one opens it in its popup. first is the heading listed
 * first, a form's own place; here goes to the task's popup, which lists that place first in Belongs to.
 */
export function useOwnFinder(options: { first?: string; here?: string } = {}): TaskFinder {
  const { openOverlay } = useNav();
  // Read at the first pause once the field has drawn, so years of open tasks hold up neither its opening nor a key.
  const [started, setStarted] = useState(false);
  const start = useCallback(() => setStarted(true), []);
  // In one read, so the page draws once for them all: what was typed in the meantime waited for each.
  const read = useQuery(
    (sql, clock) =>
      started ? Promise.all([openTasks(sql), listRecords(sql, 'project'), listRecords(sql, 'objective'), listRecords(sql, 'practice'), projectWhens(sql, clock)]) : Promise.resolve(undefined),
    [started],
  ).data;
  // Put together by the first look at it, which waits for a pause in the typing.
  const found = useMemo(() => {
    let made: ReturnType<typeof openFindable> | undefined;
    return () => {
      const [tasks, projects, goals, practices, whens] = read ?? [[], [], [], []];
      return (made ??= openFindable(tasks, projects, goals.filter((g) => g.state !== 'archived'), practices, whens));
    };
  }, [read]);
  const find = useCallback((typed: string) => search(found(), typed, options.first), [found, options.first]);
  return {
    start,
    find,
    pick: async (key) => {
      const x = found().other.find((f) => f.key === key);
      if (x) openOverlay(x.kind === 'practice' ? 'practice' : 'task', x.kind === 'practice' ? { practice: key } : options.here ? { task: key, here: options.here } : { task: key });
      return !!x;
    },
  };
}

/**
 * The list and the field's part in it. active: whether matches are found, only while the list can show; show: whether
 * it shows, given how many match. Choosing the new task runs onNew, and a task onPick, with its row lit.
 */
export function useTaskSearch(o: {
  finder: TaskFinder | undefined;
  /** What's typed, trimmed. */
  typed: string;
  active: boolean;
  show(total: number): boolean;
  /** What's typed is being saved, so what matches it is no longer looked for. */
  busy?: boolean;
  /** The new task's row, before what's typed: "New Inbox task". */
  newWords: string;
  /** The name in what's typed, which the new task's row shows, if some of it isn't, as the tags at the end of Capture's. */
  named?: ((typed: string) => string) | undefined;
  onNew(): void;
  onPick(key: string): void;
  chip?: ((key: string) => FoundChip | undefined) | undefined;
  /** What the live region says, given what it says of how many match, such as Capture's offers after it. */
  said?: ((matched: string) => string) | undefined;
}) {
  const { finder, typed } = o;
  const listId = useId();
  // The lit row, by its place in the list: the new task's, at the top, until the arrows move it. In a grid, on its chip.
  const [lit, setLit] = useState(0);
  const [onCell, setOnCell] = useState(false);
  // The list is what the last look found, its new task named as then, until the next is done: a key draws none of it.
  const look = useLook(finder, typed, !!o.busy);
  const sought = look.typed;
  const find = finder && o.active ? look.find : undefined;
  const matches = useMemo(() => find?.(sought) ?? [], [find, sought]);
  const total = matches.reduce((n, g) => n + g.tasks.length, 0);
  const shown = !!finder && o.active && o.show(total);
  const taskChoice = (t: FoundTask): Choice => {
    const chip = o.chip?.(t.key);
    return {
      key: t.key,
      said: [t.title, t.where, t.meta, t.hint].filter(Boolean).join(', '),
      off: t.off,
      body: (
        <>
          <span className={`pkkind k-${LOOK[t.kind]}`} aria-hidden="true" />
          <span className="pkmain">
            <span className="pktitle">{mark(t.title, sought)}</span>
            <span className="pkmeta">{t.meta}</span>
          </span>
          {t.hint && !t.off && <span className={`pktag${t.quiet ? ' mute' : ''}`}>{t.hint}</span>}
        </>
      ),
      ...(chip && {
        cell: {
          said: chip.said,
          body: (
            <span className={`tp${chip.on ? ' on' : ''}${chip.oneOff ? ' oo' : ''}`}>
              {chip.plus && <Icon name="plus" size={16} />}
              {chip.text}
            </span>
          ),
          ...(chip.run && { run: chip.run }),
        },
      }),
    };
  };
  const named = o.named ? o.named(sought) : sought;
  const newText = named ? `${o.newWords}: ${named}` : o.newWords;
  const groups = useMemo((): ChoiceGroup[] => {
    if (!shown) return [];
    let room = MAX_SHOWN;
    const drawn = matches.flatMap((g) => {
      const tasks = g.tasks.slice(0, room);
      room -= tasks.length;
      return tasks.length ? [{ ...g, tasks }] : [];
    });
    return [
      { key: NEW, choices: [{ key: NEW, said: newText, className: 'pknew', body: <span>{newText}</span> }] },
      ...drawn.map((g) => ({ key: g.label, label: g.label, choices: g.tasks.map(taskChoice) })),
    ];
    // taskChoice changes only with what's sought, which changes the matches, and with the chips.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, matches, newText, o.chip]);
  const choices = groups.flatMap((g) => g.choices);
  const at = Math.max(0, Math.min(lit, choices.length - 1));
  const grid = isGrid(groups);
  const cell = onCell && !!choices[at]?.cell;
  const light = (i: number) => {
    setLit(i);
    setOnCell(false);
  };
  const choose = (key: string) => {
    if (key === NEW) return o.onNew();
    light(choices.findIndex((c) => c.key === key));
    o.onPick(key);
  };
  /** The arrows and Enter while the list shows; whether it took the key. */
  const onKeys = (event: KeyboardEvent<HTMLInputElement>): boolean => {
    // An arrow right after a letter goes into what matches it, so it's looked for first.
    if ((sought !== typed || look.find !== finder?.find) && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      look.now();
      return latest.current.onKeys(event);
    }
    if (!shown || event.altKey || event.metaKey || event.ctrlKey || event.nativeEvent.isComposing) return false;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      light(step(choices, at, event.key === 'ArrowDown' ? 1 : -1));
      return true;
    }
    // Left and Right move the caret, but on a task's row in a grid they go between the task and its chip.
    const right = event.key === 'ArrowRight';
    if (grid && at > 0 && (right || event.key === 'ArrowLeft') && (right ? !cell && !!choices[at]!.cell : cell)) {
      event.preventDefault();
      setOnCell(right);
      return true;
    }
    if (event.key === 'Enter' && at > 0) {
      event.preventDefault();
      if (cell) choices[at]!.cell!.run?.();
      else choose(choices[at]!.key);
      return true;
    }
    return false;
  };
  const latest = useRef({ onKeys, choose });
  latest.current = { onKeys, choose };
  // What a screen reader hears of the list, once typing pauses: how many match, and how many of them are drawn.
  const matched = shown && typed ? (total > MAX_SHOWN ? `${count(total)}, first ${MAX_SHOWN} shown` : count(total)) : '';
  const said = o.said ? o.said(matched) : matched;
  const [heard, setHeard] = useState('');
  useEffect(() => {
    if (!said) {
      setHeard('');
      return;
    }
    const timer = setTimeout(() => setHeard(said), SAY_MS);
    return () => clearTimeout(timer);
  }, [said]);
  const combo = finder && {
    role: 'combobox',
    autoComplete: 'off',
    'aria-expanded': shown,
    'aria-autocomplete': 'list' as const,
    ...(grid ? { 'aria-haspopup': 'grid' as const } : {}),
    ...(shown ? { 'aria-controls': listId, 'aria-activedescendant': cell ? cellId(listId, at) : optionId(listId, at) } : {}),
  };
  const rows = useMemo(
    () =>
      shown && (
        <SearchList id={listId} label="A new task or one you have" groups={groups} lit={at} cell={cell} onChoose={(c) => latest.current.choose(c.key)}>
          {/* The count is the live region's to say, so this isn't a row a screen reader steps onto. */}
          {total > MAX_SHOWN && (
            <div className="pkempty" aria-hidden="true">
              {`${total - MAX_SHOWN} more`}
            </div>
          )}
        </SearchList>
      ),
    [shown, listId, groups, at, cell, total],
  );
  const list = (
    <>
      {rows}
      {/* Mounted empty from the start, as a live region that arrives already filled can go unread. */}
      <span className="sr" aria-live="polite">
        {heard}
      </span>
    </>
  );
  /** Where a task's row is drawn, to scroll it into view. */
  const rowOf = (key: string) => {
    const i = choices.findIndex((c) => c.key === key);
    return i < 0 ? null : document.getElementById(optionId(listId, i));
  };
  return { shown, total, combo, list, onKeys, light, rowOf };
}

/** The search a form's Title is, of the tasks you have. */
export interface TitleSearch {
  /** The place the form adds to: its heading in the list, and its value in Belongs to. */
  group: string;
  place: string;
  /** The new task's row: "New task", or "New one off". */
  newWords: string;
  chip?: ((key: string) => FoundChip | undefined) | undefined;
}

/**
 * A task's title, wherever one is typed outside Capture: its field, with what it saves and the list of tags under it, and
 * with find a search of the tasks you have, whose new task adds it. The rest is the input's own, such as its name or the
 * form's error tied to it.
 */
export function TitleField({
  tags,
  find: search,
  wrapClassName = '',
  label,
  labelClassName,
  value,
  onChange,
  ...input
}: Omit<ComponentProps<'input'>, 'value' | 'onChange' | 'ref'> & {
  tags: TitleTags;
  find?: TitleSearch | undefined;
  /** The field's wrapper's class, and its label's: each form lays out its fields its own way. */
  wrapClassName?: string;
  label?: string;
  labelClassName?: string;
  value: string;
  onChange(value: string): void;
}) {
  const id = useId();
  const find = useFormSearch({ text: value, tags, search, onNew: () => tags.line.input.current?.form?.requestSubmit() });
  return (
    <div className={`${wrapClassName} findfield`}>
      {label && (
        <label className={labelClassName} htmlFor={id}>
          {label}
        </label>
      )}
      <CaptureLine
        tags={tags.line}
        id={id}
        className="field"
        maxLength={MAX_TITLE}
        value={value}
        {...input}
        {...find.field}
        onFocus={(event) => {
          input.onFocus?.(event);
          find.focus(true);
        }}
        onBlur={() => find.focus(false)}
        onKeyDown={(event) => {
          input.onKeyDown?.(event);
          find.onKeys(event);
        }}
        onChange={(event) => {
          onChange(event.target.value);
          find.typing();
        }}
      />
      {tags.saves}
      {tags.list}
      {find.list}
    </div>
  );
}

/**
 * Title's lists in a form: the tags', and with search the tasks', its place's heading listed first, and that place first
 * in Belongs to in the popup of one it opens. onNew adds the new task, as the form's Add does.
 */
function useFormSearch(o: { text: string; tags: TitleTags; search: TitleSearch | undefined; onNew(): void }) {
  const { tags, search } = o;
  const own = useOwnFinder(search && { first: search.group, here: search.place });
  const finder = search && own;
  const overlay = useOverlay();
  const ref = tags.line.input;
  const [focused, setFocused] = useState(false);
  // Esc closes the list until the next key.
  const [closed, setClosed] = useState(false);
  // The task whose popup it opened, while that's up.
  const [away, setAway] = useState<string | null>(null);
  const up = !!away && !!overlay;
  const typed = o.text.trim();
  const s = useTaskSearch({
    finder,
    typed,
    active: !!typed && !closed && (focused || up) && !tags.open,
    // With nothing to list it closes, so the form is as it was.
    show: (total) => total > 0,
    newWords: search?.newWords ?? '',
    named: tags.titleOf,
    onNew: o.onNew,
    onPick: (key) => {
      setAway(key);
      void finder?.pick(key);
    },
    chip: search?.chip,
    said: (matched) => tags.said || matched,
  });
  const listing = s.shown || tags.open;

  // While the popup is up, what's behind it is inert, as VoiceOver doesn't reliably keep to aria-modal: the page and
  // the form's own sheet. Undone as the popup goes, before its focus handling gives focus back to Title.
  useLayoutEffect(() => {
    const sheet = ref.current?.closest('.sheet');
    if (!up) return;
    const behind = [
      ...document.querySelectorAll<HTMLElement>('[data-layout] > .mainarea, [data-layout] > .tabs, [data-layout] > .fab'),
      ...(sheet ? [sheet, ...(sheet.previousElementSibling?.matches('.scrim') ? [sheet.previousElementSibling] : [])] : []),
    ];
    for (const element of behind) element.setAttribute('inert', '');
    return () => {
      for (const element of behind) element.removeAttribute('inert');
    };
  }, [up]);
  // While a list shows, the form and its sheet are marked, so on phone it takes the place of the form's other fields
  // (searchlist.css). A :has() there would be checked on every form and sheet the app opens.
  useLayoutEffect(() => {
    const form = ref.current?.form;
    if (!listing || !form) return;
    const marked = [form, ...(form.parentElement?.matches('.sheet') ? [form.parentElement] : [])];
    for (const element of marked) element.setAttribute('data-finding', '');
    return () => {
      for (const element of marked) element.removeAttribute('data-finding');
    };
  }, [listing]);
  // The popup closed: back in Title with the caret at the end, so typing goes on, the new task lit, so Enter adds, and
  // the task's row in view. Unless focus went elsewhere, such as to a toast's Undo.
  useEffect(() => {
    if (!away || overlay) return;
    setAway(null);
    s.light(0);
    const field = ref.current;
    if (!field || (document.activeElement && document.activeElement !== document.body && document.activeElement !== field)) return;
    field.focus();
    field.setSelectionRange(field.value.length, field.value.length);
    requestAnimationFrame(() => s.rowOf(away)?.scrollIntoView?.({ block: 'nearest' }));
  }, [away, overlay]);

  // Opened low on the page, as Pick's form at a card's foot often is, the list is scrolled into view whole, and again as
  // it grows: it can open on a practice alone, before the open tasks, read a frame later, arrive.
  useEffect(() => {
    const id = listing && ref.current?.getAttribute('aria-controls');
    if (id) document.getElementById(id)?.scrollIntoView?.({ block: 'nearest' });
  }, [listing, s.total]);

  // Esc closes the tasks' list before the form. A listener of its own, as the form's sheet or popover catches Esc before React
  // would; with no list, Esc goes on to the form.
  useEffect(() => {
    const field = ref.current;
    if (!field || !s.shown) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      setClosed(true);
    };
    field.addEventListener('keydown', onKey);
    return () => field.removeEventListener('keydown', onKey);
  }, [s.shown]);

  return {
    list: s.list,
    field: tags.combo ?? s.combo,
    focus: (on: boolean) => {
      setFocused(on);
      // The tags' list goes as the tasks' does, so neither stays over the fields once you're in them.
      if (!on) tags.line.onCaret(null);
    },
    onKeys: (event: KeyboardEvent<HTMLInputElement>) => void (tags.onKeys(event) || s.onKeys(event)),
    /** For the field's onChange: a key reopens what Esc closed, and lights the new task again. */
    typing: () => {
      setClosed(false);
      s.light(0);
    },
  };
}
