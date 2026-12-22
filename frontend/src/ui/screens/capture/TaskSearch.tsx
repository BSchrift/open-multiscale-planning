// The search of the tasks you have that Capture's field is, for Capture and for the forms that add a task to one place:
// Pick's + Task and + One off, a project's Add task and a goal backlog's Add task. The field is a combobox whose list
// starts on the new task, lit, which Enter adds as ever, then the tasks that match under where they live, practices
// last; the arrows move the lit row and Enter or a click on a task opens it instead. Once typing pauses, a screen reader
// hears how many match. A row can carry a second cell, such as Pick's week chip; the list is then a grid, and Left and
// Right reach the chip.
// In a form, the list drops over the fields from under Title while Title has focus and what's typed matches, with the
// form's own place first; Esc closes it before the form. Picking a task opens its popup over the form, which stays, with
// the page behind inert; when the popup closes, focus is back in Title, the text kept and the new task lit again.

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, MutableRefObject } from 'react';
import { openTasks } from '../../../core/queries';
import { listRecords } from '../../../core/records';
import { useNav, useOverlay } from '../../app/nav';
import { useQuery } from '../../app/store';
import { LOOK } from '../../components/ds/Block';
import { grouped, KindSlot, rowMarks } from '../../components/ds/KindMock';
import type { Kind } from '../../components/ds/KindMock';
import { Icon } from '../../components/ds/Icon';
import { cellId, count, isGrid, mark, optionId, SearchList, step } from '../../components/SearchList';
import type { Choice, ChoiceGroup } from '../../components/SearchList';
import { openFindable, search } from './existing';
import type { FoundTask, TaskFinder } from '.';

/**
 * The most tasks the search draws, after the new task: enough to find one by a few letters, while a letter or two on
 * years of tasks, which can match hundreds, draws no more, so typing stays quick. Typing on narrows it.
 */
const MAX_SHOWN = 20;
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
 * The open tasks and active practices you have, and picking one opens it in its popup. first is the heading listed
 * first, a form's own place; here goes to the task's popup, which lists that place first in Belongs to.
 */
export function useOwnFinder(options: { first?: string; here?: string } = {}): TaskFinder {
  const { openOverlay } = useNav();
  // Read once the field has drawn, a frame after it opens, so years of open tasks never hold up its opening.
  const [drawn, setDrawn] = useState(false);
  useEffect(() => {
    let timer = 0;
    const frame = requestAnimationFrame(() => (timer = window.setTimeout(() => setDrawn(true))));
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, []);
  const tasks = useQuery((sql) => (drawn ? openTasks(sql) : Promise.resolve([])), [drawn]).data;
  const projects = useQuery((sql) => listRecords(sql, 'project'), []).data;
  const goals = useQuery((sql) => listRecords(sql, 'objective'), []).data;
  const practices = useQuery((sql) => listRecords(sql, 'practice'), []).data;
  const found = useMemo(
    () => openFindable(tasks ?? [], projects ?? [], goals?.filter((g) => g.state !== 'archived') ?? [], practices ?? []),
    [tasks, projects, goals, practices],
  );
  return {
    find: (typed) => search(found, typed, options.first),
    pick: async (key) => {
      const x = found.other.find((f) => f.key === key);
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
  /** The new task's row, before what's typed: "New Inbox task". */
  newWords: string;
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
  const matches = finder && o.active ? finder.find(typed) : [];
  const total = matches.reduce((n, g) => n + g.tasks.length, 0);
  const shown = !!finder && o.active && o.show(total);
  let room = MAX_SHOWN;
  const drawn = matches.flatMap((g) => {
    const tasks = g.tasks.slice(0, room);
    room -= tasks.length;
    return tasks.length ? [{ ...g, tasks }] : [];
  });
  const taskChoice = (t: FoundTask): Choice => {
    const chip = o.chip?.(t.key);
    return {
      key: t.key,
      said: [t.title, t.where, t.meta, t.tag].filter(Boolean).join(', '),
      off: t.off,
      body: (
        <>
          {/* Mock (kind marks): a and c lead each row with its kind's mark, in place of main's dot. */}
          {rowMarks || grouped ? <KindSlot kind={KIND_OF[t.kind] ?? 'project'} /> : <span className={`pkkind k-${LOOK[t.kind]}`} aria-hidden="true" />}
          <span className="pkmain">
            <span className="pktitle">{mark(t.title, typed)}</span>
            <span className="pkmeta">{t.meta}</span>
          </span>
          {t.tag && !t.off && <span className={`pktag${t.quiet ? ' mute' : ''}`}>{t.tag}</span>}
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
  const newText = typed ? `${o.newWords}: ${typed}` : o.newWords;
  const groups: ChoiceGroup[] = shown
    ? [
        { key: NEW, choices: [{ key: NEW, said: newText, className: 'pknew', body: <span>{newText}</span> }] },
        // Mock (kind marks, c): a heading that names a kind leads with its mark.
        ...drawn.map((g) => ({ key: g.label, label: g.label, ...(grouped && HEAD_KIND[g.label] ? { lead: <KindSlot kind={HEAD_KIND[g.label]!} /> } : {}), choices: g.tasks.map(taskChoice) })),
      ]
    : [];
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
  const list = finder && (
    <>
      {shown && (
        <SearchList id={listId} label="A new task or one you have" groups={groups} lit={at} cell={cell} onChoose={(c) => choose(c.key)}>
          {/* The count is the live region's to say, so this isn't a row a screen reader steps onto. */}
          {total > MAX_SHOWN && (
            <div className="pkempty" aria-hidden="true">
              {`${total - MAX_SHOWN} more`}
            </div>
          )}
        </SearchList>
      )}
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

export interface FindTitleProps {
  /** The field's wrapper's class, and its label's: each form lays out its fields its own way. */
  className: string;
  labelClassName?: string;
  value: string;
  onChange(value: string): void;
  autoFocus?: boolean;
  maxLength?: number;
  /** The place the form adds to: its heading in the list, and its value in Belongs to. */
  group: string;
  place: string;
  /** The new task's row: "New task", or "New one off". */
  newWords: string;
  chip?: ((key: string) => FoundChip | undefined) | undefined;
  inputRef?: MutableRefObject<HTMLInputElement | null>;
  /** Ties the form's error to Title, from useFieldError's field(). */
  tie?: { 'aria-invalid'?: true; 'aria-describedby'?: string };
}

/** An add form's Title, a search of the tasks you have, with its list under it. Choosing the new task adds it. */
export function FindTitle(props: FindTitleProps) {
  const id = useId();
  const find = useFormSearch({
    text: props.value,
    group: props.group,
    place: props.place,
    newWords: props.newWords,
    chip: props.chip,
    onNew: () => find.field.ref.current?.form?.requestSubmit(),
  });
  const { ref, ...field } = find.field;
  return (
    <div className={`${props.className} findfield`}>
      <label className={props.labelClassName} htmlFor={id}>
        Title
      </label>
      <input
        ref={(el) => {
          ref.current = el;
          if (props.inputRef) props.inputRef.current = el;
        }}
        id={id}
        className="field"
        autoFocus={props.autoFocus}
        maxLength={props.maxLength}
        value={props.value}
        {...props.tie}
        {...field}
        onChange={(event) => {
          props.onChange(event.target.value);
          find.typing();
        }}
      />
      {find.list}
    </div>
  );
}

/**
 * Title's search in a form that adds a task to one place. group is that place's heading in the list, listed first, and
 * place its value in the task popup's Belongs to, listed first there. onNew adds the new task, as the form's Add does.
 */

// Mock (kind marks): a task's or practice's kind as its mark draws it, and the headings that name a kind.
const KIND_OF: Record<string, Kind> = { project: 'project', one_off: 'oneoff', inbox: 'inbox', practice: 'practice' };
const HEAD_KIND: Record<string, Kind | undefined> = { Practices: 'practice', 'One offs': 'oneoff', Inbox: 'inbox' };
function useFormSearch(o: { text: string; group: string; place: string; newWords: string; onNew(): void; chip?: ((key: string) => FoundChip | undefined) | undefined }) {
  const finder = useOwnFinder({ first: o.group, here: o.place });
  const overlay = useOverlay();
  const ref = useRef<HTMLInputElement | null>(null);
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
    active: !!typed && !closed && (focused || up),
    // With nothing to list it closes, so the form is as it was.
    show: (total) => total > 0,
    newWords: o.newWords,
    onNew: o.onNew,
    onPick: (key) => {
      setAway(key);
      void finder.pick(key);
    },
    chip: o.chip,
  });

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
    const id = s.shown && ref.current?.getAttribute('aria-controls');
    if (id) document.getElementById(id)?.scrollIntoView?.({ block: 'nearest' });
  }, [s.shown, s.total]);

  // Esc closes the list before the form. A listener of its own, as the form's sheet or popover catches Esc before React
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
    shown: s.shown,
    list: s.list,
    field: {
      ref,
      ...s.combo,
      onFocus: () => setFocused(true),
      onBlur: () => setFocused(false),
      onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void s.onKeys(event),
    },
    /** For the field's onChange: a key reopens what Esc closed, and lights the new task again. */
    typing: () => {
      setClosed(false);
      s.light(0);
    },
  };
}
