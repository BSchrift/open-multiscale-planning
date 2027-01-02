// The tag filter: one slot, in the same place on every screen it acts on (docs/design.md). At rest a quiet Filter button,
// shown once you have a tag, and on One offs before that too. With tags chosen, the button holds their pills, then Show all and the count. It's one menu
// button in both states, opening the picker: a popover under it on desktop, the Tags sheet on phone, where ticking a tag
// changes the screen behind at once. The count is also polite status text, which each screen's title points at with
// aria-describedby. The filter lasts on this device until Show all or the day changes (useTagFilter), and every screen
// matches its rows with matchesFilter, in the rows it already has.

import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode, RefObject } from 'react';
import { cachedTagList, heldTagList } from '../../../core/queries';
import { suggestTags } from '../../../core/tags';
import type { TagColour, TagFilter as Filter } from '../../../core/tags';
import type { LocalDate } from '../../../core/types';
import { useOptionalNav } from '../../app/nav';
import { PaneShown, useApp, useQuery, useStickyState, useToday } from '../../app/store';
import { Sheet } from '../Sheet';
import { useKeepIn } from '../keepIn';
import { useDialogFocus } from '../useDialogFocus';
import { Button } from './Button';
import { Segmented } from './Controls';
import { TagChooser } from './TagChooser';
import type { TagGroup } from './TagChooser';
import { TagPill } from './TagPill';

/** What the filter and Settings › Tags say to someone with no tags. */
export const NO_TAGS_YET = "No tags yet. Type # and a word in Capture, or add one in a task's Tags.";

const joiner = (filter: Filter) => (filter.match === 'all' ? 'and' : 'or');
/** The chosen tags as the button names them: "#errands or #work". */
export const tagsNamed = (filter: Filter) => filter.tags.map((tag) => `#${tag}`).join(` ${joiner(filter)} `);

/** What an empty result says where the list would be: "Nothing in the Inbox is tagged #errands." */
export function nothingTagged(where: string, filter: Filter): string {
  return `Nothing in ${where} is tagged ${tagsNamed(filter)}.`;
}

/** Someone typing, or working in a dialog, whose keys Alt+T would take. */
const busy = () =>
  !!document.querySelector('[aria-modal="true"]') ||
  !!document.activeElement?.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="dialog"]');

let slots = 0;
/** Whether the screen showing has the filter's slot, so Capture opened over it starts with the tags it shows. */
export const filterShown = () => slots > 0;

export function TagFilter(props: {
  filter: Filter | null;
  onChange(filter: Filter | null): void;
  /** Every tag on this device: the tag list's names. With none, and none chosen, the slot draws nothing, unless `always`. */
  known: readonly string[];
  /** Shown with no tags too, where opening it says how to add one. */
  always?: boolean;
  /** How many of this screen's items have each tag (hereCounts): a list's rows, or a calendar's blocks in view. */
  here: ReadonlyMap<string, number>;
  /** The items showing and all of them, for "3 of 7"; Process gives its place, "1 of 3". */
  shown: number;
  total: number;
  /** What a calendar counts: "5 of 22 blocks". */
  unit?: string | undefined;
  colourOf(tag: string): TagColour;
  phone: boolean;
  /** The status text's id, which the screen's title points at with aria-describedby. */
  statusId: string;
  /** Said once, when the filter turned itself off: useTagFilter's notice. */
  notice?: string | null | undefined;
  /** Manage tags, at the picker's foot: Settings › Tags unless given. */
  onManage?(): void;
}) {
  const { filter, known, phone } = props;
  const nav = useOptionalNav();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  // Show all was pressed: the status says so until a tag is chosen again.
  const [cleared, setCleared] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);

  // A tab left stays mounted, its slot out of sight, so only a page showing counts.
  const seen = useContext(PaneShown) ?? true;
  useEffect(() => {
    if (!seen) return;
    slots++;
    return () => void slots--;
  }, [seen]);

  // Closing the picker returns focus to the button, whatever opened it.
  useEffect(() => {
    if (wasOpen.current && !open && (!document.activeElement || document.activeElement === document.body)) button.current?.focus();
    wasOpen.current = open;
  }, [open]);

  // Alt+T opens it, matched on the key, since on a Mac ⌥T types †. Never while typing or in a dialog, Process included,
  // where Alt+T adds tags, nor from a screen hidden behind another, nor while the slot draws nothing.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.code !== 'KeyT' || !event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
      if (event.repeat || event.defaultPrevented || busy() || !wrap.current || wrap.current.closest('[aria-hidden="true"]')) return;
      event.preventDefault();
      setOpen(true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  if (!known.length && !filter && !props.always) return null;

  const unit = props.unit ? ` ${props.unit}` : '';
  const count = `${props.shown} of ${props.total}${unit}`;
  const status = props.notice
    ? props.notice
    : filter
      ? filter.tags.length === 1
        ? `Showing only tag ${filter.tags[0]}, ${count}`
        : `Showing tags ${filter.tags.join(` ${joiner(filter)} `)}, ${count}`
      : cleared
        ? `Showing all ${props.total}${unit}`
        : '';

  const change = (next: Filter | null) => {
    setCleared(!next);
    props.onChange(next);
  };
  const toggle = (tag: string) => {
    const tags = filter?.tags ?? [];
    const next = tags.includes(tag) ? tags.filter((t) => t !== tag) : [...tags, tag];
    change(next.length ? { tags: next, match: filter?.match ?? 'any' } : null);
  };
  const showAll = () => {
    change(null);
    setOpen(false);
    button.current?.focus();
  };
  const close = () => {
    setOpen(false);
    setQ('');
  };

  // The button's pills: two joined on desktop, then "or 2 more"; on phone the first, then "or 1 more", so the slot
  // keeps one line.
  const pill = (tag: string) => <TagPill key={tag} tag={tag} colour={props.colourOf(tag)} />;
  let held = null;
  if (filter) {
    const two = !phone && filter.tags.length === 2;
    held = (
      <>
        {pill(filter.tags[0]!)}
        {two ? (
          <>
            <span className="tagjoin">{joiner(filter)}</span>
            {pill(filter.tags[1]!)}
          </>
        ) : (
          filter.tags.length > 1 && <span className="tagjoin">{`${joiner(filter)} ${filter.tags.length - 1} more`}</span>
        )}
      </>
    );
  }

  return (
    <div className="tagslot">
      <div ref={wrap} className="tagslotwrap">
        <Button
          ref={button}
          // Beside One offs' Add on phone it's drawn as that is.
          variant={props.always && phone && !filter ? 'secondary' : 'quiet'}
          size="compact"
          pills={!!filter}
          className="tagfilterbtn"
          type="button"
          {...(filter ? {} : { icon: 'filter' as const })}
          iconEnd="chevron-down"
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-keyshortcuts="Alt+T"
          label={filter ? `Filter by tag, showing ${filter.tags.length === 1 ? 'only ' : ''}${tagsNamed(filter)}` : 'Filter by tag, showing all'}
          title="Show only a tag (⌥T)"
          onClick={() => (open ? close() : setOpen(true))}
        >
          {held ?? 'Filter'}
        </Button>
        {open && (
          <Picker
            {...props}
            q={q}
            onSearch={setQ}
            onToggle={toggle}
            onMatch={(match) => filter && change({ ...filter, match })}
            onShowAll={showAll}
            onClose={close}
            onManage={
              props.onManage ??
              (nav
                ? () => {
                    close();
                    nav.closeOverlay();
                    nav.go('settings', { page: 'tags' });
                  }
                : undefined)
            }
            wrap={wrap}
          />
        )}
      </div>
      {filter && (
        <Button variant="quiet" size="compact" icon="close" type="button" onClick={showAll}>
          Show all
        </Button>
      )}
      {(filter || props.notice) && (
        <span className="tagcount" aria-hidden="true">
          {props.notice ?? count}
        </span>
      )}
      <span id={props.statusId} className="sr" aria-live="polite">
        {status}
      </span>
    </div>
  );
}

const here = (n: number | undefined) => (n ? `${n} here` : 'none here');

function Picker(props: {
  filter: Filter | null;
  known: readonly string[];
  here: ReadonlyMap<string, number>;
  total: number;
  colourOf(tag: string): TagColour;
  phone: boolean;
  onManage?(): void;
  q: string;
  onSearch(q: string): void;
  onToggle(tag: string): void;
  onMatch(match: Filter['match']): void;
  onShowAll(): void;
  onClose(): void;
  wrap: RefObject<HTMLDivElement | null>;
}) {
  const { filter, phone, onClose, wrap } = props;
  const chosen = filter?.tags ?? [];
  // A chosen tag stays listed, ticked, while its last item goes.
  const names = [...new Set([...props.known, ...chosen])];
  const found = new Set(suggestTags(props.q, names.map((tag) => ({ tag, n: 0 }))).map((t) => t.tag));
  const row = (tag: string) => ({ tag, said: `#${tag}, ${here(props.here.get(tag))}`, count: here(props.here.get(tag)), checked: chosen.includes(tag) });
  const byName = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  // Tags with items here first, by count; then Elsewhere, A to Z, which can be chosen too, since the filter carries on.
  const groups: TagGroup[] = [
    { key: 'here', rows: names.filter((t) => found.has(t) && props.here.get(t)).sort((a, b) => props.here.get(b)! - props.here.get(a)! || byName(a, b)).map(row) },
    { key: 'elsewhere', label: 'Elsewhere', rows: names.filter((t) => found.has(t) && !props.here.get(t)).sort(byName).map(row) },
  ];

  const body = !names.length ? (
    <p className="quiet tagpicknone">{NO_TAGS_YET}</p>
  ) : (
    <TagChooser groups={groups} q={props.q} onSearch={props.onSearch} onToggle={props.onToggle} colourOf={props.colourOf} phone={phone}>
      {chosen.length > 1 && (
        <div className="tagmatch">
          <span aria-hidden="true">Match</span>
          <Segmented<Filter['match']> label="Match" options={[['any', 'Any'], ['all', 'All']]} value={filter!.match} onChange={props.onMatch} />
        </div>
      )}
      <button type="button" className="tagall" aria-label={`Show all, ${props.total} here`} onClick={props.onShowAll}>
        Show all{' '}
        <span className="tagcount">{props.total} here</span>
      </button>
    </TagChooser>
  );
  const foot = props.onManage && names.length > 0 && (
    <div className="tagpickfoot">
      <Button variant="link" type="button" onClick={props.onManage}>
        Manage tags
      </Button>
    </div>
  );

  if (phone) {
    return (
      <Sheet label="Tags" tall={names.length > 0} className="tagpicker" onClose={onClose}>
        {body}
        {foot}
      </Sheet>
    );
  }
  return (
    <Popover label="Show only a tag" wrap={wrap} onClose={onClose}>
      {body}
      {foot}
    </Popover>
  );
}

/** The picker on desktop, hung under the button. A press outside it, the button aside, closes it. */
function Popover(props: { label: string; wrap: RefObject<HTMLDivElement | null>; onClose(): void; children: ReactNode }) {
  const ref = useDialogFocus<HTMLDivElement>(props.onClose);
  useKeepIn(ref);
  const { wrap, onClose } = props;
  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (!wrap.current?.contains(event.target as Node)) onClose();
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [wrap, onClose]);
  return (
    <div ref={ref} className="tagpicker" role="dialog" aria-label={props.label} tabIndex={-1}>
      {props.children}
    </div>
  );
}

interface Stored extends Filter {
  /** The day it was chosen: it ends when the day does. */
  day: LocalDate;
}

/** The stored filter while it's today's and names tags, or null. Each tag is text, as a chip draws it. */
export function liveOf(stored: unknown, today: string): Stored | null {
  const s = stored as Partial<Stored> | null;
  return s && s.day === today && Array.isArray(s.tags) && s.tags.length > 0 && s.tags.every((t) => typeof t === 'string') ? (s as Stored) : null;
}

/**
 * The tag filter, kept on this device and never synced: every screen showing the slot shares it, until Show all or the
 * day changes. Given the tag list, a chosen tag no item has any more leaves it; with none left the filter turns off,
 * and the notice says so once. The tag list keeps a renamed tag's old name until its last item is renamed, so a rename
 * arriving over two pages of a pull doesn't flicker the filter off.
 */
/**
 * The tags a screen's tag filter offers, with how many have each, which never hold the screen up: read once the screen's
 * own data is in, which `ready` says, and then only after a change to tags (queries.cachedTagList). Tags already read
 * are there from the first frame. Undefined until read, which useTagFilter takes as not known yet.
 */
export function useFilterTags(ready: boolean): { tags: { tag: string; n: number }[]; known: string[] } | undefined {
  const { db } = useApp();
  const read = useQuery(async (sql) => (ready ? cachedTagList(sql) : undefined), [ready]).data;
  const tags = read ?? heldTagList(db);
  return useMemo(() => tags && { tags, known: tags.map((t) => t.tag) }, [tags]);
}

/** The tags renamed here since the app opened, old name to new. */
const renamed = new Map<string, string>();
/**
 * Said as a rename made here is saved, and the other way round on its Undo. A screen's tag list can be read before the
 * filter has the new name, or, hidden behind another, not until it shows again: either way the filter follows the tag.
 * With null the name goes nowhere, as when it's deleted, or a merge is undone and both are tags again.
 */
export function tagRenamed(from: string, to: string | null): void {
  // What was renamed to this one goes on with it, and nowhere once it's deleted.
  for (const [old, now] of renamed) {
    if (now !== from) continue;
    if (to === null) renamed.delete(old);
    else renamed.set(old, to);
  }
  renamed.delete(from);
  if (to === null) return;
  renamed.delete(to);
  renamed.set(from, to);
}

export function useTagFilter(known?: readonly string[]): { filter: Filter | null; setFilter(filter: Filter | null): void; notice: string | null } {
  const today = useToday();
  const [stored, setStored] = useStickyState<Stored | null>('tagFilter', null);
  const [notice, setNotice] = useState<string | null>(null);
  const live = liveOf(stored, today);

  useEffect(() => {
    if (!known || !live) return;
    // A list still with the old name was read before the rename, so the new one is no stranger to it.
    const older = (tag: string) => [...renamed].some(([from, to]) => to === tag && known.includes(from));
    const now = live.tags.map((tag) => (known.includes(tag) || older(tag) ? tag : (renamed.get(tag) ?? tag)));
    const kept = [...new Set(now)].filter((tag) => known.includes(tag) || older(tag));
    if (kept.join(' ') === live.tags.join(' ')) return;
    if (kept.length) return setStored({ ...live, tags: kept });
    setStored(null);
    setNotice(`No item has ${tagsNamed(live)} any more, so every item shows again.`);
  }, [known, live, setStored]);

  const setFilter = useCallback(
    (next: Filter | null) => {
      setNotice(null);
      setStored(next?.tags.length ? { tags: next.tags, match: next.match, day: today } : null);
    },
    [setStored, today],
  );
  const filter = useMemo<Filter | null>(() => live && { tags: live.tags, match: live.match === 'all' ? 'all' : 'any' }, [live]);
  return { filter, setFilter, notice };
}
