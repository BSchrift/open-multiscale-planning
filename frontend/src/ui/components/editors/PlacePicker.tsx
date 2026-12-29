// The list of places a task can go, opened from its row in the close dialog or from a place field, such as Belongs to: on
// desktop a popover under it, or over it where there's no room below, and on phone a sheet named for the task or field.
// Search is a combobox over the list, focused on desktop. Nothing is lit as it opens: the arrows or typing light a row,
// and the place the row has now is ticked, the only one selected. Mark done and Delete stay pinned at the foot. Picking
// a place closes the list and gives focus back to the row; Esc closes just the list. Typing finds each word from a
// word's start (core/search.ts).

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties, KeyboardEvent, ReactNode } from 'react';
import { matcher } from '../../../core/search';
import { useApp } from '../../app/store';
import { Icon } from '../ds/Icon';
import { KindMark } from '../ds/Parts';
import { count, mark, optionId, SearchList, step } from '../SearchList';
import type { Choice, ChoiceGroup } from '../SearchList';
import { Sheet } from '../Sheet';
import { useDialogFocus } from '../useDialogFocus';
import './places.css';

/** Room under a field for its search and a few places. */
const ENOUGH = 240;

export interface PlaceOption {
  key: string;
  /** Its full name, as the row shows it once chosen and as search matches it: "Build the garden shed, Lay the base". */
  label: string;
  /** Its name in the list, under its project, if shorter. */
  shown?: string;
  /** What a screen reader hears, if not its label: "Lay the base, in Build the garden shed". */
  said?: string;
  /** Which mark leads it: a project's, One offs' or the Inbox's; a milestone is indented under its project instead. */
  kind?: 'project' | 'milestone' | 'oneoffs' | 'inbox';
  /** Red, as Delete is. */
  danger?: boolean;
  /** Why it can't be chosen here, such as a goal's own tasks for one that repeats. */
  off?: string | undefined;
  /** Set apart from the rest by a line under it. */
  split?: boolean;
}

export interface PlaceGroup {
  key: string;
  label?: string;
  pinned?: boolean;
  options: readonly PlaceOption[];
}

export function PlacePicker(props: {
  /** The task's name, or the bulk button's, naming the list. */
  label: string;
  anchor: HTMLElement | null;
  /** Hung from the anchor's start edge, at least as wide as it, as from a field, rather than from its end. */
  start?: boolean;
  groups: readonly PlaceGroup[];
  value: string | null;
  onChoose(key: string): void;
  onClose(): void;
}) {
  const { layout } = useApp();
  const phone = layout === 'phone';
  const listId = useId();
  const [q, setQ] = useState('');
  const [at, setAt] = useState<number | null>(null);
  const typed = q.trim();
  const m = matcher(q);
  // Typed, a milestone is named in full, since its project may not match.
  const groups: ChoiceGroup[] = props.groups
    .map((g) => ({
      key: g.key,
      ...(g.label ? { label: g.label } : {}),
      ...(g.pinned ? { pinned: true } : {}),
      choices: g.options.filter((o) => m.test([o.label])).map((o) => choice(o, typed)),
    }))
    .filter((g) => g.choices.length);
  // In the order SearchList draws them: the pinned group last.
  const choices = [...groups.filter((g) => !g.pinned), ...groups.filter((g) => g.pinned)].flatMap((g) => g.choices);
  const lit = at ?? (typed ? step(choices, -1, 1) : -1);

  const close = () => {
    props.anchor?.focus();
    props.onClose();
  };
  const choose = (c: Choice | undefined) => {
    if (!c || c.off) return;
    props.anchor?.focus();
    props.onChoose(c.key);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.altKey || event.metaKey || event.ctrlKey) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const down = event.key === 'ArrowDown';
      setAt(step(choices, lit < 0 ? (down ? -1 : choices.length) : lit, down ? 1 : -1));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (lit >= 0) choose(choices[lit]);
    }
  };

  const body = (
    <>
      <div className="plsearch">
        <Icon name="search" />
        <input
          className="field ssfield"
          role="combobox"
          aria-label="Search places"
          aria-expanded="true"
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={lit >= 0 ? optionId(listId, lit) : undefined}
          autoComplete="off"
          autoFocus={!phone}
          enterKeyHint="go"
          placeholder="Search"
          value={q}
          onChange={(event) => {
            setQ(event.target.value);
            setAt(null);
          }}
          onKeyDown={onKeyDown}
        />
        {typed && (
          <span className="sr" aria-live="polite">
            {count(choices.length)}
          </span>
        )}
      </div>
      <SearchList id={listId} label="Places" groups={groups} lit={lit} current={props.value} onChoose={choose}>
        {typed && !choices.length && <div className="pkempty">{`Nothing matches “${typed}”.`}</div>}
      </SearchList>
    </>
  );

  if (phone) {
    return (
      <Sheet title={props.label} tall className="pksheet plsheet" onClose={close}>
        {body}
      </Sheet>
    );
  }
  return (
    <Hanging label={props.label} anchor={props.anchor} start={props.start} onClose={close}>
      {body}
    </Hanging>
  );
}

function choice(o: PlaceOption, typed: string): Choice {
  const text = typed ? o.label : (o.shown ?? o.label);
  return {
    key: o.key,
    said: typed ? o.label : (o.said ?? o.label),
    off: o.off,
    className: [!typed && o.kind === 'milestone' ? 'ind' : '', o.danger ? 'del' : '', o.split ? 'pksplit' : ''].filter(Boolean).join(' '),
    body: (
      <>
        {o.kind && o.kind !== 'milestone' && <KindMark kind={o.kind === 'oneoffs' ? 'oneoff' : o.kind} />}
        <span className="grow">{mark(text, typed)}</span>
      </>
    ),
  };
}

/**
 * Fixed under its row's right edge, or its field's left, so the dialog's own scrolling can't clip it, or over it when
 * there's more room above. Placed as it opens, then moved over the row once its height is known, before it's drawn.
 */
function Hanging(props: { label: string; anchor: HTMLElement | null; start?: boolean | undefined; onClose(): void; children: ReactNode }) {
  const ref = useDialogFocus<HTMLDivElement>(props.onClose);
  const { anchor, onClose } = props;
  const [style, setStyle] = useState<CSSProperties>(() => {
    const r = anchor?.getBoundingClientRect();
    if (!r) return {};
    return { top: r.bottom + 4, ...(props.start ? { left: r.left, width: Math.max(300, r.width) } : { left: Math.max(8, r.right - 300) }) };
  });
  useLayoutEffect(() => {
    const r = anchor?.getBoundingClientRect();
    const el = ref.current;
    if (!r || !el) return;
    const below = innerHeight - r.bottom - 12;
    const above = r.top - 12;
    // From a field it opens under it, its places scrolling, unless there's hardly any room.
    const up = props.start ? below < ENOUGH && above > below : el.offsetHeight > below && above > below;
    if (up) setStyle((s) => ({ ...s, top: undefined, bottom: innerHeight - r.top + 4, maxHeight: above }));
    else setStyle((s) => ({ ...s, maxHeight: below }));
  }, [anchor, ref, props.start]);
  // A press outside closes it, but not one on its own row, whose click closes it.
  const shut = useRef(onClose);
  shut.current = onClose;
  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!ref.current?.contains(target) && !anchor?.contains(target)) shut.current();
    };
    // Tab stays in here: the dialog around it would otherwise take it to its own first control.
    const el = ref.current;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Tab') event.stopPropagation();
    };
    document.addEventListener('pointerdown', onPointerDown);
    el?.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      el?.removeEventListener('keydown', onKey);
    };
  }, [ref, anchor]);
  return (
    <div ref={ref} className="panel popover plpop" role="dialog" aria-label={props.label} tabIndex={-1} style={style}>
      {props.children}
    </div>
  );
}
