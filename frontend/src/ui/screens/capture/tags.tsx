// Tags typed in a task's title: Capture's line, the forms that add a task, and a task being renamed (useTitleTags). A # at
// the start of a word, then a letter, starts a tag word: while the caret is in one, a list under the field offers the
// tags with its letters and their counts, then New tag, nothing lit until ↓. The word becomes a tag only if someone has
// that tag or it was picked as New tag, and then its pill's fill is drawn behind its letters as it's typed (TagFills);
// the tags at the end of the line leave the title (captureTags), so for someone with no tags a title works as it always
// has. Once the line has a #word, the Saves as line under it says what Enter saves.
// In Capture (useCaptureTags), tags that aren't in the text come from Add details' Tags field, or on phone from + Tag
// beside Add details, which opens the Tags sheet; the Saves as line shows them as removable pills. Opened over a screen
// showing the tag filter, Capture starts with the tags it shows there, unless it came from outside the app, as the
// Capture control does.

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { ComponentProps, KeyboardEvent, ReactNode, RefObject } from 'react';
import { captureTags } from '../../../core/captureTags';
import { captureTitle } from '../../../core/captureTitle';
import { getSettings } from '../../../core/records';
import { colourOf, MAX_TAGS, tagWords } from '../../../core/tags';
import type { TagColour } from '../../../core/tags';
import { useQuery } from '../../app/store';
import { Button } from '../../components/ds/Button';
import { NEW_TAG, tagChoices, TagField, useTagList } from '../../components/ds/TagField';
import { TagFills } from '../../components/ds/TagFills';
import { filterShown, useTagFilter } from '../../components/ds/TagFilter';
import { TagPill, TagPills } from '../../components/ds/TagPill';
import { TagSheet } from '../../components/ds/TagSheet';
import { useOver } from '../../components/useDialogFocus';
import { count, optionId, SearchList } from '../../components/SearchList';
import type { Choice } from '../../components/SearchList';
import './tags.css';

const TOO_MANY = `${MAX_TAGS} tags is the most`;

/** What a title's line takes from the tags: CaptureLine's own props. */
interface LineTags {
  /** A tag word's fill, or none for a #word that won't be a tag. */
  fills(tag: string): TagColour | null;
  input: RefObject<HTMLInputElement | null>;
  onCaret(at: number | null): void;
  onComposing(composing: boolean): void;
  onKeyDownCapture(event: KeyboardEvent<HTMLInputElement>): void;
  describedBy: string | undefined;
}

export type TitleTags = ReturnType<typeof useTitleTags>;

/** The tags typed in a title, and what it saves without them. */
export function useTitleTags(o: {
  text: string;
  type(text: string): void;
  /** The tags it has besides the ones typed, which take room too. */
  other?: readonly string[];
  /** Shows those on the Saves as line as removable pills, for a form with no Tags field of its own in view. */
  remove?(tag: string): void;
  /** Whether a tag picked besides was refused, for being past the most. */
  full?: boolean;
  /** Words picked as New tag before, as Undo gives them back. */
  picked?: readonly string[] | undefined;
}) {
  const { text, other = [] } = o;
  const list = useTagList();
  // Words picked as New tag, which are tags from then on.
  const [picked, setPicked] = useState<readonly string[]>(o.picked ?? []);
  const [caret, setCaret] = useState<number | null>(null);
  const [composing, setComposing] = useState(false);
  // The lit row, for the line and word it was lit in, so each change to the word starts with none lit; and the list Esc
  // closed, until the word changes.
  const [lit, setLit] = useState({ key: '', at: -1 });
  const [shut, setShut] = useState('');
  const input = useRef<HTMLInputElement | null>(null);
  const ids = { list: useId(), saves: useId() };

  // The tag list is read on the first # typed, so it never holds up a form's opening or a key (docs/performance.md).
  const hashed = /[#＃]/.test(text);
  useEffect(() => {
    if (hashed) list.load();
  }, [hashed, list.load]);
  const names = useMemo(() => list.known.map((t) => t.tag), [list.known]);
  const kept = o.remove ? other : [];
  const wanted = names.length > 0 || kept.length > 0;
  const settings = useQuery((sql) => (wanted ? getSettings(sql) : Promise.resolve(null)), [wanted]).data;
  const colour = (tag: string) => colourOf(tag, settings ?? {});

  const read = (line: string) => captureTags(line, names, picked, other);
  const typed = read(text);
  const tags = [...typed.tags, ...other.filter((tag) => !typed.tags.includes(tag))];
  const title = captureTitle(typed.title) ?? '';

  // The list, while the caret is in a tag word that isn't being composed.
  const word = composing || caret === null ? undefined : tagWords(text).find((w) => caret > w.start && caret <= w.end);
  const key = word ? `${word.start}:${text}` : '';
  const others = word ? [...picked, ...other, ...typed.tags.filter((tag) => tag !== word.tag)] : [];
  const choices: Choice[] = word && key !== shut ? tagChoices(text.slice(word.start + 1, word.end), list.known, others, colour) : [];
  const open = choices.length > 0;
  const at = lit.key === key ? Math.min(lit.at, choices.length - 1) : -1;

  // The tag goes in place of the word as an edit of the field, so the field's own undo takes it back, with a space after
  // it. After this key's or click's updates, so React takes the field's new value as it takes typing.
  const complete = (choice: Choice) => {
    if (!word) return;
    const tag = choice.key === NEW_TAG ? word.tag : choice.key;
    if (choice.key === NEW_TAG) setPicked((all) => [...all, tag]);
    const spaced = /^\s/.test(text.slice(word.end));
    const put = `#${tag}${spaced ? '' : ' '}`;
    const end = word.start + put.length + (spaced ? 1 : 0);
    const field = input.current;
    queueMicrotask(() => {
      field?.focus();
      field?.setSelectionRange(word.start, word.end);
      if (!field || !document.execCommand?.('insertText', false, put)) o.type(`${text.slice(0, word.start)}${put}${text.slice(word.end)}`);
      field?.setSelectionRange(end, end);
      setCaret(end);
    });
  };

  /**
   * The keys the list takes while it's open, ahead of the search's: whether it took this one. Enter completes the tag
   * word with the lit row, and a second one saves; with none lit it's the form's, and saves, as ever.
   */
  const onKeys = (event: KeyboardEvent<HTMLInputElement>): boolean => {
    if (!open || event.altKey || event.metaKey || event.ctrlKey || event.nativeEvent.isComposing) return false;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const n = choices.length;
      const down = event.key === 'ArrowDown';
      setLit({ key, at: at < 0 ? (down ? 0 : n - 1) : (at + (down ? 1 : -1) + n) % n });
      return true;
    }
    if (event.key !== 'Enter' || at < 0) return false;
    event.preventDefault();
    complete(choices[at]!);
    return true;
  };
  // Esc closes the list and leaves the form open, the next one cancelling: taken before the dialog's own Esc hears it.
  const onKeyDownCapture = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Escape' || !open) return;
    event.preventDefault();
    event.stopPropagation();
    setShut(key);
  };
  useOver(input, () => setShut(key), open);

  // What a screen reader hears in the field's live text once typing pauses: how many tags match while the list is open,
  // and, once, each word as it becomes a tag, until the next key.
  const told = useRef(new Set<string>());
  const [willBe, setWillBe] = useState('');
  const tagsKey = typed.tags.join(' ');
  useEffect(() => {
    const tag = typed.tags.find((t) => !told.current.has(t));
    if (tag) told.current.add(tag);
    setWillBe(tag ? `${tag} will be a tag` : '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tagsKey, text]);
  const said = [open ? count(choices.length) : '', willBe].filter(Boolean).join('. ');

  const shown = tagWords(text).length > 0 || kept.length > 0;
  const nameless = !title && typed.tags.length > 0;
  const full = typed.over || !!o.full;
  const words = nameless ? 'Give it a name as well as its tags.' : title ? `Saves as “${title}”` : '';
  const tagsSaid = tags.length ? `tags: ${tags.join(', ')}` : '';
  const says = [nameless ? words : title ? `Saves as ${title}` : '', tagsSaid, full ? TOO_MANY : ''].filter(Boolean).join(', ');
  // What Enter saves, once the line has a #word or there's a tag besides. The field is described by a hidden copy, so the
  // remove buttons are never read as part of it.
  const saves: ReactNode = shown && (
    <div className="capsaves">
      {words && <span>{words}</span>}
      <TagPills tags={typed.tags} colourOf={colour} size="meta" />
      {kept
        .filter((tag) => !typed.tags.includes(tag))
        .map((tag) => (
          <TagPill key={tag} tag={tag} colour={colour(tag)} onRemove={() => o.remove!(tag)} whole />
        ))}
      {full && <span className="capsavesnote">{TOO_MANY}</span>}
      <span id={ids.saves} hidden>
        {says}
      </span>
    </div>
  );

  return {
    /** The title Enter saves: the line without the tags at its end. */
    title: typed.title,
    /** The name in a line, as title is of this one. */
    titleOf: (line: string) => read(line).title,
    /** Whether the line is only tags, so there's no title to save. */
    nameless,
    /** The tags typed, then the others. */
    tags,
    /** Those as a new task's fields. */
    fields: tags.length ? { tags } : {},
    /** Every tag on this device, once read, and what reads it. */
    known: list.known,
    picked,
    load: list.load,
    colour,
    line: { fills: (tag) => (typed.tags.includes(tag) ? colour(tag) : null), input, onCaret: setCaret, onComposing: setComposing, onKeyDownCapture, describedBy: shown ? ids.saves : undefined } satisfies LineTags,
    /** Whether the list of tags is open, in place of the tasks found, and what makes the field its combobox while it is. */
    open,
    combo: open
      ? { role: 'combobox', autoComplete: 'off', 'aria-expanded': true, 'aria-autocomplete': 'list' as const, 'aria-controls': ids.list, ...(at >= 0 ? { 'aria-activedescendant': optionId(ids.list, at) } : {}) }
      : undefined,
    onKeys,
    list: open && <SearchList id={ids.list} label="Tags" groups={[{ key: 'tags', choices }]} lit={at} onChoose={complete} />,
    /** What the field's live text says in place of how many tasks match, while there's something to say about tags. */
    said,
    saves,
  };
}

/**
 * A title being changed, and the tags typed in it. Until it's typed in it's as it was, so opening it never makes a tag of
 * a #word it has, as from a share. other is the tags the item has, or null for ones this app can't read, which are never
 * written over: a #word is then text.
 */
export function useTitleEdit(was: string, other: readonly string[] | null) {
  const [title, setTitle] = useState(was);
  const [typed, setTyped] = useState(false);
  const type = (text: string) => {
    setTitle(text);
    setTyped(true);
  };
  const reads = typed && other !== null;
  const tags = useTitleTags({ text: reads ? title : '', type, other: other ?? [] });
  return {
    title,
    /** Changes it other than by typing, such as to tidy it. */
    setTitle,
    type,
    tags,
    /** What it saves. */
    name: reads ? tags.title : title.trim(),
  };
}

/** The tags that aren't all in the text: those picked besides it, and the words picked as New tag. */
export interface ExtraTags {
  extra: readonly string[];
  picked: readonly string[];
}

export function useCaptureTags(o: { text: string; type(text: string): void; phone: boolean; untagged: boolean; was?: ExtraTags | undefined }) {
  const { phone } = o;
  const { filter } = useTagFilter();
  // The tags that aren't in the text, as Capture opened with the filter's and as picked since.
  const [extra, setExtra] = useState<string[]>(() => (o.was ? [...o.was.extra] : !o.untagged && filter && filterShown() ? filter.tags : []));
  const [sheet, setSheet] = useState(false);
  const [full, setFull] = useState(false);
  const remove = (tag: string) => {
    setExtra((all) => all.filter((t) => t !== tag));
    setFull(false);
  };
  const typed = useTitleTags({ text: o.text, type: o.type, other: extra, remove, full, picked: o.was?.picked });
  const { tags, known, load, colour } = typed;

  // On phone the tag list is read once Capture has drawn, for + Tag, so it never holds up Capture's opening.
  useEffect(() => {
    if (!phone) return;
    let timer = 0;
    const frame = requestAnimationFrame(() => (timer = window.setTimeout(load)));
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, [phone, load]);

  const toggle = (tag: string) => {
    if (extra.includes(tag)) {
      remove(tag);
      return false;
    }
    if (tags.length >= MAX_TAGS) {
      setFull(true);
      return false;
    }
    setExtra((all) => [...all, tag]);
    return true;
  };

  return {
    ...typed,
    /** For Undo to give back. */
    extra: { extra, picked: typed.picked } satisfies ExtraTags,
    /** On phone, beside Add details once someone has a tag: + Tag, which opens the Tags sheet. */
    plusTag: phone && known.length > 0 && (
      <>
        <Button variant="quiet" icon="plus" type="button" onClick={() => setSheet(true)}>
          Tag
        </Button>
        {sheet && (
          <TagSheet tags={extra} known={known} colourOf={colour} onClose={() => setSheet(false)} onToggle={toggle}>
            {full && <span className="fieldhelp">{TOO_MANY}</span>}
          </TagSheet>
        )}
      </>
    ),
    /** Add details' Tags field, for the tags that aren't in the text. The tag list is read on first reaching it. */
    field: (
      <div onFocus={load} onPointerDown={load}>
        <TagField tags={extra} onChange={setExtra} known={known} colourOf={colour} phone={phone} />
      </div>
    ),
  };
}

/**
 * A title's line, Capture's first: its field, as given, with the fill of each tag word that will be a tag drawn behind its
 * letters (TagFills), the caret and composing reported for the list, and the Saves as line describing it.
 */
export function CaptureLine({ tags, ref, className = '', onChange, ...field }: ComponentProps<'input'> & { tags: LineTags }) {
  const own = tags.input;
  const refs = useCallback(
    (el: HTMLInputElement | null) => {
      own.current = el;
      if (typeof ref === 'function') ref(el);
      else if (ref) ref.current = el;
    },
    [own, ref],
  );
  const caret = (el: HTMLInputElement) => tags.onCaret(el.selectionStart === el.selectionEnd ? el.selectionEnd : null);
  return (
    <TagFills value={String(field.value ?? '')} colourOf={tags.fills} fieldClass={className}>
      <input
        {...field}
        ref={refs}
        className={`${className} tagfillsfield`}
        aria-describedby={[field['aria-describedby'], tags.describedBy].filter(Boolean).join(' ') || undefined}
        onChange={(event) => {
          onChange?.(event);
          caret(event.currentTarget);
        }}
        onSelect={(event) => caret(event.currentTarget)}
        onKeyDownCapture={tags.onKeyDownCapture}
        onCompositionStart={() => tags.onComposing(true)}
        onCompositionEnd={() => tags.onComposing(false)}
      />
    </TagFills>
  );
}
