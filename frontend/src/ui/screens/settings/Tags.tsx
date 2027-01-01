// Settings › Tags: every tag A to Z as its pill, with what has it on this device, its colour, and rename, merge and
// delete with Undo. A section after Keyboard on desktop; on phone, a Tags row in Settings opens it as a page. The list
// is read from the records (tagCounts), and the one thing stored is a colour someone picks, which goes with its tag.

import { useEffect, useId, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, RefObject } from 'react';
import { tagCounts } from '../../../core/queries';
import { getSettings, SETTINGS_ID } from '../../../core/records';
import type { Writer } from '../../../core/records';
import { colourOf, normalTag, pickTagColour, retag, TAG_COLOURS, undoRetag } from '../../../core/tags';
import type { TagColour, TagFilter } from '../../../core/tags';
import type { Layout } from '../../app/registry';
import { useNav } from '../../app/nav';
import { useMutation, useQuery } from '../../app/store';
import { Button } from '../../components/ds/Button';
import { DeleteQuestion } from '../../components/ds/DeleteQuestion';
import { Icon } from '../../components/ds/Icon';
import { TagPill } from '../../components/ds/TagPill';
import { NO_TAGS_YET, tagRenamed, useTagFilter } from '../../components/ds/TagFilter';
import { Sheet } from '../../components/Sheet';
import { useToast } from '../../components/Toast';
import { useKeepIn } from '../../components/keepIn';
import { useOver } from '../../components/useDialogFocus';

interface Counted {
  tag: string;
  tasks: number;
  notes: number;
}

const COLOUR_NAME = Object.fromEntries(TAG_COLOURS.map((c) => [c, c[0]!.toUpperCase() + c.slice(1)])) as Record<TagColour, string>;

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
/** "12 tasks, 1 note", or with and: "12 tasks and 1 note". */
function counted(tasks: number, notes: number, join = ', '): string {
  return [tasks ? plural(tasks, 'task') : '', notes ? plural(notes, 'note') : ''].filter(Boolean).join(join);
}

/** The filter with from renamed to; null when it doesn't hold from. */
function carried(filter: TagFilter | null, from: string, to: string): TagFilter | null {
  if (!filter?.tags.includes(from)) return null;
  return { ...filter, tags: [...new Set(filter.tags.map((tag) => (tag === from ? to : tag)))] };
}

/** Desktop: the Tags section, after Keyboard. */
export function TagsSection() {
  const id = useId();
  return (
    <section className="stack8" aria-labelledby={id}>
      <h2 id={id}>Tags</h2>
      <TagList phone={false} />
    </section>
  );
}

/** Phone: the row in Settings that opens Settings › Tags. */
export function TagsRow() {
  const nav = useNav();
  return (
    <div className="card morelist tagsrow">
      <button className="projbtn morerow" type="button" onClick={() => nav.go('settings', { page: 'tags' })}>
        <span>Tags</span>
        <Icon name="chevron-right" className="chev" />
      </button>
    </div>
  );
}

/** Settings › Tags as a page: the phone's, and where the tag filter's Manage tags goes. */
export function TagsPage(props: { layout: Layout }) {
  // Opened from a button on the page underneath, which is hidden now, so focus starts at this page's heading.
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus({ preventScroll: true }), []);
  return (
    <div className={props.layout === 'phone' ? 'stack settings' : 'wrap stack32 settings'}>
      <h1 ref={heading} tabIndex={-1}>
        Tags
      </h1>
      <TagList phone={props.layout === 'phone'} />
    </div>
  );
}

interface Editing {
  tag: string;
  value: string;
  error?: string;
  /** The tag it would merge into, once asked. */
  merge?: Counted;
}

function TagList(props: { phone: boolean }) {
  const { phone } = props;
  const toast = useToast();
  const { data } = useQuery(async (sql) => {
    const [tags, settings] = await Promise.all([tagCounts(sql), getSettings(sql)]);
    return { tags, settings };
  }, []);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [colourFor, setColourFor] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<Counted | null>(null);
  // The pen to focus once its row is drawn: after a rename, a cancel or an Undo.
  const [focusPen, setFocusPen] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const { filter, setFilter } = useTagFilter();
  const latestFilter = useRef(filter);
  latestFilter.current = filter;

  const doRetag = useMutation((w, from: string, to: string | null) => retag(w, from, to));
  const pick = useMutation((w, tag: string, colour: TagColour) => pickTagColour(w, tag, colour));

  useEffect(() => {
    if (!focusPen) return;
    const pen = list.current?.querySelector<HTMLElement>(`[data-pen="${CSS.escape(focusPen)}"]`);
    if (!pen) return;
    pen.focus();
    setFocusPen(null);
  }, [focusPen, data]);

  if (!data) return null;
  const { tags, settings } = data;
  if (!tags.length) return <p className={phone ? 'small quiet' : 'quiet'}>{NO_TAGS_YET}</p>;

  const cancel = (tag: string) => {
    setEditing(null);
    setFocusPen(tag);
  };

  const run = async (from: string, to: string | null, merge: boolean) => {
    // A rename made here carries the tag filter with it, and its Undo carries it back.
    const before = latestFilter.current;
    tagRenamed(from, to);
    const done = await doRetag.run(from, to);
    setEditing(null);
    if (!done) return;
    const after = to === null ? null : carried(before, from, to);
    if (after) setFilter(after);
    // A plan change can't hold a retag, so its undo runs undoRetag, which leaves anything changed since, and has no redo.
    const step = (name: string) => ({
      name,
      subject: { type: 'settings' as const, id: SETTINGS_ID },
      reverse: { writes: [] },
      wrote: [],
      apply: (w: Writer) => {
        if (merge) tagRenamed(from, null);
        else if (to !== null) tagRenamed(to, from);
        return undoRetag(w, done).then(() => null);
      },
      after: () => {
        if (after && JSON.stringify(latestFilter.current) === JSON.stringify(after)) setFilter(before);
        setFocusPen(from);
      },
    });
    if (to === null) toast.show(`Deleted #${from} from ${counted(done.tasks, done.notes, ' and ')}.`, { step: step('Delete tag'), focusUndo: true });
    else if (merge) toast.show(`Merged #${from} into #${to}.`, { step: step('Merge tags'), focusUndo: true });
    else {
      toast.show(`Renamed #${from} to #${to}.`, { step: step('Rename tag') });
      setFocusPen(to);
    }
  };

  const save = (edit: Editing) => {
    const to = normalTag(edit.value);
    if (!to) return setEditing({ ...edit, error: 'A tag starts with a letter, then letters, digits, - or _.', merge: undefined });
    if (to === edit.tag) return cancel(edit.tag);
    const existing = tags.find((t) => t.tag === to);
    if (existing) return setEditing({ ...edit, error: undefined, merge: existing });
    void run(edit.tag, to, false);
  };

  return (
    <div ref={list} className="card tagset">
      {tags.map((t) => (
        <TagRow
          key={t.tag}
          row={t}
          colour={colourOf(t.tag, settings)}
          phone={phone}
          editing={editing?.tag === t.tag ? editing : null}
          colourOpen={colourFor === t.tag}
          onEdit={() => setEditing({ tag: t.tag, value: t.tag })}
          onChange={(value) => setEditing({ tag: t.tag, value })}
          onSave={() => editing && save(editing)}
          onCancel={() => cancel(t.tag)}
          onMerge={(into) => void run(t.tag, into, true)}
          onDelete={() => setDeleting(t)}
          onColour={(open) => setColourFor(open ? t.tag : null)}
          onPick={(colour) => void pick.run(t.tag, colour)}
        />
      ))}
      {deleting && (
        <DeleteQuestion
          sheet
          what={`#${deleting.tag}`}
          onYes={() => {
            setDeleting(null);
            void run(deleting.tag, null, false);
          }}
          onCancel={() => setDeleting(null)}
        >
          <p>{`It comes off ${counted(deleting.tasks, deleting.notes, ' and ')}.`}</p>
        </DeleteQuestion>
      )}
    </div>
  );
}

function TagRow(props: {
  row: Counted;
  colour: TagColour;
  phone: boolean;
  editing: Editing | null;
  colourOpen: boolean;
  onEdit(): void;
  onChange(value: string): void;
  onSave(): void;
  onCancel(): void;
  onMerge(into: string): void;
  onDelete(): void;
  onColour(open: boolean): void;
  onPick(colour: TagColour): void;
}) {
  const { row, colour, phone, editing } = props;
  const { tag } = row;
  const said = useId();
  const field = useRef<HTMLInputElement>(null);
  const colourButton = useRef<HTMLButtonElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const size = phone ? undefined : ('compact' as const);

  useEffect(() => {
    if (editing) field.current?.focus();
    // Only as the field opens: focus stays in it through the question and its answers.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [!!editing]);

  const closeColour = () => {
    props.onColour(false);
    colourButton.current?.focus();
  };

  const onKey = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      props.onSave();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      props.onCancel();
    }
  };

  if (editing) {
    const merge = editing.merge;
    const describedBy = merge || editing.error ? said : undefined;
    return (
      <div className="tagsetrow editing" onKeyDown={(e) => e.key === 'Escape' && props.onCancel()}>
        <div className="tagsetmain stack8">
          <input
            ref={field}
            className="field"
            aria-label={`Rename tag ${tag}`}
            aria-describedby={describedBy}
            aria-invalid={editing.error ? true : undefined}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="done"
            value={editing.value}
            onChange={(e) => props.onChange(e.target.value)}
            onKeyDown={onKey}
          />
          {editing.error && (
            <p id={said} className="fielderr">
              {editing.error}
            </p>
          )}
          {/* Spoken politely as it appears, and the field's description while it shows. */}
          <p id={merge ? said : undefined} className="small" aria-live="polite">
            {merge &&
              `#${merge.tag} is already a tag, on ${counted(merge.tasks, merge.notes, ' and ')}. Put #${tag}'s ${counted(row.tasks, row.notes, ' and ')} with them? #${tag} goes.`}
          </p>
          {merge && (
            <div className="row">
              <Button size={size} type="button" onClick={props.onCancel}>
                Cancel
              </Button>
              <Button size={size} variant="primary" type="button" onClick={() => props.onMerge(merge.tag)}>
                Merge into #{merge.tag}
              </Button>
            </div>
          )}
        </div>
      </div>
    );
  }

  const name = COLOUR_NAME[colour];
  return (
    <div className="tagsetrow">
      <div className="tagsetmain">
        <TagPill tag={tag} colour={colour} whole />
        <span className="tagsetcount">{counted(row.tasks, row.notes)}</span>
      </div>
      <div ref={wrap} className="tagsetacts">
        <button
          ref={colourButton}
          type="button"
          className={`tagcolourbtn${props.colourOpen ? ' open' : ''}`}
          aria-label={`${name}, color for tag ${tag}`}
          aria-haspopup="menu"
          aria-expanded={props.colourOpen}
          onClick={() => props.onColour(!props.colourOpen)}
        >
          {name}
          <Icon name="chevron-down" size={16} />
        </button>
        <Button variant="icon" size={size} type="button" label={`Rename tag ${tag}`} icon="pen" data-pen={tag} onClick={props.onEdit} />
        <Button variant="icon" size={size} type="button" label={`Delete tag ${tag}`} icon="bin" onClick={props.onDelete} />
        {props.colourOpen && (
          <ColourMenu
            tag={tag}
            current={colour}
            phone={phone}
            wrap={wrap}
            onPick={(picked) => {
              if (picked !== colour) props.onPick(picked);
              closeColour();
            }}
            onClose={closeColour}
          />
        )}
      </div>
    </div>
  );
}

/**
 * The Colour menu: the eight as radio items, each the tag's pill beside its colour's name, the current one checked.
 * Screen readers hear only the names. Arrows move, Home and End jump, a first letter jumps to that colour, Return,
 * Space or a click picks and closes, and Esc or Tab closes; focus goes back to the button. A popover on desktop, a
 * sheet on phone, where a tap picks and closes.
 * shortcut: the Mac app shows this popover too, not macOS's own menu with a swatch and checkmark, since its native
 * menus take no checkmark or image yet; give showMenu a checked item and a swatch in the next Mac app release.
 */
function ColourMenu(props: { tag: string; current: TagColour; phone: boolean; wrap: RefObject<HTMLDivElement | null>; onPick(colour: TagColour): void; onClose(): void }) {
  const { tag, current, phone, wrap, onPick, onClose } = props;
  const menu = useRef<HTMLDivElement>(null);
  const items = () => [...(menu.current?.querySelectorAll<HTMLElement>('[role="menuitemradio"]') ?? [])];
  // On phone the sheet it's in says so.
  useOver(menu, onClose, !phone);
  const pop = useRef<HTMLDivElement>(null);
  useKeepIn(pop);

  useEffect(() => {
    items()[TAG_COLOURS.indexOf(current)]?.focus({ preventScroll: phone });
    // Only as it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // On desktop, a press outside it, the button aside, closes it.
  useEffect(() => {
    if (phone) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!wrap.current?.contains(event.target as Node)) onClose();
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [phone, wrap, onClose]);

  const onKey = (event: ReactKeyboardEvent) => {
    const all = items();
    const at = all.indexOf(document.activeElement as HTMLElement);
    const go = (i: number) => all[(i + all.length) % all.length]?.focus();
    if (event.key === 'ArrowDown') go(at + 1);
    else if (event.key === 'ArrowUp') go(at - 1);
    else if (event.key === 'Home') go(0);
    else if (event.key === 'End') go(all.length - 1);
    else if (event.key === 'Escape' || event.key === 'Tab') {
      event.stopPropagation();
      onClose();
    } else if (/^\p{L}$/u.test(event.key)) {
      // The next colour after this one that starts with the letter.
      const letter = event.key.toLowerCase();
      const next = [...TAG_COLOURS.keys()].map((k) => (at + 1 + k) % TAG_COLOURS.length).find((i) => TAG_COLOURS[i]!.startsWith(letter));
      if (next !== undefined) go(next);
    } else return;
    event.preventDefault();
  };

  const body = (
    <div ref={menu} role="menu" aria-label="Color" className="tagcolours" onKeyDown={onKey}>
      {!phone && (
        <div className="tagcolourshead" aria-hidden="true">
          Color
        </div>
      )}
      {TAG_COLOURS.map((colour) => {
        const on = colour === current;
        const tick = <Icon name="done" className="tagtick" />;
        return (
          <button key={colour} type="button" role="menuitemradio" aria-checked={on} tabIndex={-1} className={`tagcolour${on ? ' on' : ''}`} onClick={() => onPick(colour)}>
            {!phone && <span className="tagtickslot">{on && tick}</span>}
            <span aria-hidden="true">
              <TagPill tag={tag} colour={colour} whole />
            </span>
            <span className="tagcolourname">{COLOUR_NAME[colour]}</span>
            {phone && on && tick}
          </button>
        );
      })}
    </div>
  );

  if (!phone) return <div ref={pop} className="tagcolourpop">{body}</div>;
  return (
    <Sheet label="Color" className="tagcoloursheet" onClose={onClose}>
      {body}
    </Sheet>
  );
}
