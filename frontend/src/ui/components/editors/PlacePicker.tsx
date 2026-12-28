// The list of places a closing project's task can go, opened from its row in the close dialog: on desktop a popover
// under the row, or over it where there's no room below, and on phone a sheet named for the task, as Belongs to's.
// Search is a combobox over the list, focused on desktop. Nothing is lit as it opens: the arrows or typing light a row,
// and the place the row has now is ticked, the only one selected. Mark done and Delete stay pinned at the foot. Picking
// a place closes the list and gives focus back to the row; Esc closes just the list. Typing finds each word from a
// word's start (core/search.ts).

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties, KeyboardEvent, ReactNode } from 'react';
import { matcher } from '../../../core/search';
import { useApp } from '../../app/store';
import { Button } from '../ds/Button';
import { Icon } from '../ds/Icon';
import { count, mark, optionId, RowName, SearchList, step } from '../SearchList';
import type { Choice, ChoiceGroup } from '../SearchList';
import { Sheet } from '../Sheet';
import { useDialogFocus } from '../useDialogFocus';

export interface PlaceOption {
  key: string;
  /** Its full name, as the row shows it once chosen and as search matches it: "Build the garden shed, Lay the base". */
  label: string;
  /** Its name in the list, under its project, if shorter. */
  shown?: string;
  /** What a screen reader hears, if not its label: "Lay the base, in Build the garden shed". */
  said?: string;
  /** A project's mark before it, or in line with its project's name. */
  kind?: 'project' | 'milestone';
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
  pinned?: boolean;
  options: readonly PlaceOption[];
}

export function PlacePicker(props: {
  /** The task's name, or the bulk button's, naming the list. */
  label: string;
  anchor: HTMLElement | null;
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
  // A milestone found without its project is named in full.
  const groups: ChoiceGroup[] = props.groups
    .map((g) => {
      const found = g.options.filter((o) => m.test([o.label]));
      return {
        key: g.key,
        ...(g.label ? { label: g.label } : {}),
        ...(g.pinned ? { pinned: true } : {}),
        choices: found.map((o) => choice(o, typed, found.some((p) => p.key === o.under))),
      };
    })
    .filter((g) => g.choices.length);
  // In the order SearchList draws them: the pinned group last.
  const choices = [...groups.filter((g) => !g.pinned), ...groups.filter((g) => g.pinned)].flatMap((g) => g.choices);
  const lit = at ?? (typed ? step(choices, -1, 1) : -1);

  const close = () => {
    props.anchor?.focus();
    props.onClose();
  };
  const choose = (c: Choice | undefined) => {
    if (!c) return;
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
      <Sheet label={props.label} tall className="pksheet plsheet" onClose={close}>
        <div className="between">
          <h2>{props.label}</h2>
          <Button type="button" onClick={close}>
            Close
          </Button>
        </div>
        {body}
      </Sheet>
    );
  }
  return (
    <Hanging label={props.label} anchor={props.anchor} onClose={close}>
      {body}
    </Hanging>
  );
}

function choice(o: PlaceOption, typed: string, under: boolean): Choice {
  const when = under ? undefined : o.when;
  return {
    key: o.key,
    said: [under ? (o.said ?? o.label) : o.label, when].filter(Boolean).join(', '),
    className: [o.kind === 'milestone' ? 'ind' : '', o.danger ? 'del' : ''].filter(Boolean).join(' '),
    body: (
      <>
        {o.kind === 'project' && <span className="projmark" aria-hidden="true" />}
        <RowName end={when}>{mark(under ? (o.shown ?? o.label) : o.label, typed)}</RowName>
      </>
    ),
  };
}

/** Its width on desktop, as close.css has it: a name keeps the room it had before its project's when. */
const WIDTH = 400;

/**
 * Fixed under its row's right edge, so the dialog's own scrolling can't clip it, or over the row when there's more room
 * above. Placed as it opens, then moved over the row once its height is known, before it's drawn.
 */
function Hanging(props: { label: string; anchor: HTMLElement | null; onClose(): void; children: ReactNode }) {
  const ref = useDialogFocus<HTMLDivElement>(props.onClose);
  const { anchor, onClose } = props;
  const [style, setStyle] = useState<CSSProperties>(() => {
    const r = anchor?.getBoundingClientRect();
    return r ? { top: r.bottom + 4, left: Math.max(8, r.right - WIDTH) } : {};
  });
  useLayoutEffect(() => {
    const r = anchor?.getBoundingClientRect();
    const el = ref.current;
    if (!r || !el) return;
    const below = innerHeight - r.bottom - 12;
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
