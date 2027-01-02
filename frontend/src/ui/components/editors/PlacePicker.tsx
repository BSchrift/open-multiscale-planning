// The one list of places a task can go: a closing project's, opened from its row in the close dialog, and a captured
// one's, opened from Send to (PlaceField) or Make it a…. On desktop it's a popover under the row or field, or over it
// where there's no room below, and on phone a sheet named for the task or the field, as Belongs to's.
// Search is a combobox over the list, focused on desktop. Nothing is lit as it opens: the arrows or typing light a row,
// and the place the row has now is ticked, the only one selected. A closing project's list keeps Mark done at its head and
// Delete at its foot, with the places scrolling between; at the accessibility text sizes the two would leave the places no
// room, so there all of it scrolls. Picking a place closes the list and gives focus back to the row; Esc closes just the
// list. Typing finds each word from a word's start (core/search.ts).

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties, KeyboardEvent, ReactNode } from 'react';
import { matcher } from '../../../core/search';
import { useLargeText } from '../../app/largeText';
import { useApp } from '../../app/store';
import { Icon } from '../ds/Icon';
import { count, drawn, mark, optionId, RowName, SearchList, step } from '../SearchList';
import type { Choice, ChoiceGroup } from '../SearchList';
import { Sheet } from '../Sheet';
import { useDialogFocus } from '../useDialogFocus';
import { giveBack } from '../giveBack';
import './close.css';

export interface PlaceOption {
  key: string;
  /** Its full name, as the row shows it once chosen and as search matches it: "Build the garden shed, Lay the base". */
  label: string;
  /** Its name in the list, under its project or its goal's heading, if shorter. */
  shown?: string;
  /** What a screen reader hears, if not its label: "Lay the base, in Build the garden shed". */
  said?: string;
  /** A project's mark before it, or in line with its project's name, or the check mark Mark done's buttons have. */
  kind?: 'project' | 'milestone' | 'done';
  /** Its project's key, for a milestone. */
  under?: string;
  /** When its project is, such as This stretch, after its name. A milestone under its project leaves it to the project. */
  when?: string | undefined;
  /** Red, as Delete is. */
  danger?: boolean;
}

export interface PlaceGroup {
  key: string;
  label?: string;
  pinned?: 'head' | 'foot';
  options: readonly PlaceOption[];
}

export function PlacePicker(props: {
  /** The task's name, or the bulk button's, naming the list. */
  label: string;
  anchor: HTMLElement | null;
  /** Where on the screen it hangs from, if not its anchor's right end. */
  at?: { x: number; y: number } | undefined;
  groups: readonly PlaceGroup[];
  value: string | null;
  onChoose(key: string): void;
  onClose(): void;
}) {
  const { layout } = useApp();
  const phone = layout === 'phone';
  const large = useLargeText();
  const listId = useId();
  const [q, setQ] = useState('');
  const [at, setAt] = useState<number | null>(null);
  const typed = q.trim();
  const m = matcher(q);
  // A milestone found without its project is named in full.
  const groups: ChoiceGroup[] = props.groups
    .map((g) => {
      const found = g.options.filter((o) => m.test([o.label]));
      return {
        key: g.key,
        ...(g.label ? { label: g.label } : {}),
        ...(g.pinned ? { pinned: g.pinned } : {}),
        choices: found.map((o) => choice(o, typed, !o.under || found.some((p) => p.key === o.under))),
      };
    })
    .filter((g) => g.choices.length);
  const choices = drawn(groups).flatMap((g) => g.choices);
  const lit = at ?? (typed ? step(choices, -1, 1) : -1);

  const close = () => {
    giveBack(props.anchor);
    props.onClose();
  };
  const choose = (c: Choice | undefined) => {
    if (!c) return;
    giveBack(props.anchor);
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
      // Held down, it's still the Enter that opened this.
      if (lit >= 0 && !event.repeat) choose(choices[lit]);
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
      <Sheet label={props.label} tall className={`pksheet plsheet${large ? ' whole' : ''}`} onClose={close}>
        {body}
      </Sheet>
    );
  }
  return (
    <Hanging label={props.label} anchor={props.anchor} at={props.at} onClose={close}>
      {body}
    </Hanging>
  );
}

function choice(o: PlaceOption, typed: string, under: boolean): Choice {
  const when = o.under && under ? undefined : o.when;
  return {
    key: o.key,
    said: [under ? (o.said ?? o.label) : o.label, when].filter(Boolean).join(', '),
    className: [o.kind === 'milestone' ? 'ind' : '', o.kind === 'done' ? 'did' : '', o.danger ? 'del' : ''].filter(Boolean).join(' '),
    body: (
      <RowName mark={o.kind === 'done' ? <Icon name="done" size={16} /> : o.kind === 'project' && <span className="projmark" />} end={when}>
        {mark(under ? (o.shown ?? o.label) : o.label, typed)}
      </RowName>
    ),
  };
}

/** Its width on desktop, as close.css has it: a name keeps the room it had before its project's when. */
const WIDTH = 400;

/**
 * Fixed under its row's right edge, so the dialog's own scrolling can't clip it, or over the row when there's more room
 * above. Placed as it opens, then moved over the row once its height is known, before it's drawn.
 */
function Hanging(props: { label: string; anchor: HTMLElement | null; at?: { x: number; y: number } | undefined; onClose(): void; children: ReactNode }) {
  const ref = useDialogFocus<HTMLDivElement>(props.onClose);
  const { anchor, onClose } = props;
  const wide = WIDTH * useApp().text;
  const [style, setStyle] = useState<CSSProperties>(() => {
    const r = anchor?.getBoundingClientRect();
    const { x, y } = props.at ?? { x: (r?.right ?? 0) - wide, y: (r?.bottom ?? 0) + 4 };
    return r ? { top: y, left: Math.max(8, Math.min(x, innerWidth - wide - 8)) } : {};
  });
  useLayoutEffect(() => {
    const r = anchor?.getBoundingClientRect();
    const el = ref.current;
    if (!r || !el) return;
    const below = innerHeight - (props.at?.y ?? r.bottom + 4) - 8;
    const above = r.top - 12;
    if (el.offsetHeight > below && above > below) setStyle((s) => ({ ...s, top: undefined, bottom: innerHeight - r.top + 4, maxHeight: above }));
    else setStyle((s) => ({ ...s, maxHeight: below }));
  }, [anchor, ref]);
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
