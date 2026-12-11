// Tags at capture. In Capture's line a # at the start of a word, then a letter, starts a tag word: while the caret is in
// one, a list under the field offers the tags with its letters and their counts, then New tag, nothing lit until ↓. The
// word becomes a tag only if someone has that tag or it was picked as New tag, and then its pill's fill is drawn behind
// its letters as it's typed (TagFills); the tags at the end of the line leave the title (captureTags), so for someone
// with no tags Capture works as it always has. Once the line has a #word, the Saves as line under it says what Enter
// saves. Tags that aren't in the text come from Add details' Tags field, or on phone from + Tag beside Add details,
// which opens the Tags sheet; the Saves as line shows them as removable pills. Opened over a screen showing the tag
// filter, Capture starts with the tags it shows there, unless it came from outside the app, as the Capture control does.

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { ComponentProps, KeyboardEvent, ReactNode, RefObject } from 'react';
import { captureTags } from '../../../core/captureTags';
import { captureTitle } from '../../../core/captureTitle';
import { perf } from '../../../core/perf';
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
import { count, optionId, SearchList } from '../../components/SearchList';
import type { Choice } from '../../components/SearchList';
import './tags.css';

/** How long typing pauses before a screen reader hears how many tags match, as for the tasks found. */
const SAY_MS = 500;
const TOO_MANY = `${MAX_TAGS} tags is the most`;

/** What Capture's line takes from the tags: CaptureLine's own props. */
interface LineTags {
  /** A tag word's fill, or none for a #word that won't be a tag. */
  fills(tag: string): TagColour | null;
  input: RefObject<HTMLInputElement | null>;
  onCaret(at: number | null): void;
  onComposing(composing: boolean): void;
  onKeyDownCapture(event: KeyboardEvent<HTMLInputElement>): void;
  describedBy: string | undefined;
}

export function useCaptureTags(o: { text: string; type(text: string): void; phone: boolean; untagged: boolean; save(): void }) {
  const { text, phone } = o;
  const list = useTagList();
  const { filter } = useTagFilter();
  // The tags that aren't in the text, as Capture opened with the filter's and as picked since.
  const [extra, setExtra] = useState<string[]>(() => (!o.untagged && filter && filterShown() ? filter.tags : []));
  // Words picked as New tag, which are tags from then on.
  const [picked, setPicked] = useState<string[]>([]);
  const [caret, setCaret] = useState<number | null>(null);
  const [composing, setComposing] = useState(false);
  // The lit row, for the line and word it was lit in, so each change to the word starts with none lit; and the list Esc
  // closed, until the word changes.
  const [lit, setLit] = useState({ key: '', at: -1 });
  const [shut, setShut] = useState('');
  const [sheet, setSheet] = useState(false);
  const [full, setFull] = useState(false);
  const input = useRef<HTMLInputElement | null>(null);
  const ids = { list: useId(), saves: useId() };

  // The tag list is read on the first # typed, and on phone once Capture has drawn, for + Tag, so it never holds up
  // Capture's opening or a key (docs/performance.md).
  const hashed = /[#＃]/.test(text);
  useEffect(() => {
    if (hashed) list.load();
  }, [hashed, list.load]);
  useEffect(() => {
    if (!phone) return;
    let timer = 0;
    const frame = requestAnimationFrame(() => (timer = window.setTimeout(list.load)));
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, [phone, list.load]);
  const names = useMemo(() => list.known.map((t) => t.tag), [list.known]);
  const wanted = names.length > 0 || extra.length > 0;
  const settings = useQuery((sql) => (wanted ? getSettings(sql) : Promise.resolve(null)), [wanted]).data;
  const colour = (tag: string) => colourOf(tag, settings ?? {});

  const typed = captureTags(text, names, picked, extra);
  const tags = [...typed.tags, ...extra.filter((tag) => !typed.tags.includes(tag))];
  const title = captureTitle(typed.title) ?? '';

  // The list, while the caret is in a tag word that isn't being composed.
  const word = composing || caret === null ? undefined : tagWords(text).find((w) => caret > w.start && caret <= w.end);
  const key = word ? `${word.start}:${text}` : '';
  const others = word ? [...picked, ...extra, ...typed.tags.filter((tag) => tag !== word.tag)] : [];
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

  /** The keys the list takes while it's open, ahead of the search's: whether it took this one. */
  const onKeys = (event: KeyboardEvent<HTMLInputElement>): boolean => {
    if (!open || event.altKey || event.metaKey || event.ctrlKey || event.nativeEvent.isComposing) return false;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const n = choices.length;
      const down = event.key === 'ArrowDown';
      setLit({ key, at: at < 0 ? (down ? 0 : n - 1) : (at + (down ? 1 : -1) + n) % n });
      return true;
    }
    if (event.key === 'Enter') {
      // A lit row completes its tag word, and a second Enter saves; with none lit, Enter saves, as ever.
      event.preventDefault();
      if (at >= 0) complete(choices[at]!);
      else {
        perf.start('capture.save', event.timeStamp);
        o.save();
      }
      return true;
    }
    return false;
  };
  // Esc closes the list and leaves Capture open, the next one cancelling: taken before the dialog's own Esc hears it.
  const onKeyDownCapture = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Escape' || !open) return;
    event.preventDefault();
    event.stopPropagation();
    setShut(key);
  };

  // What a screen reader hears in Capture's live text once typing pauses: how many tags match while the list is open,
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
  const [heard, setHeard] = useState('');
  useEffect(() => {
    if (!said) return setHeard('');
    const timer = setTimeout(() => setHeard(said), SAY_MS);
    return () => clearTimeout(timer);
  }, [said]);

  const kept = extra.filter((tag) => !typed.tags.includes(tag));
  const remove = (tag: string) => {
    setExtra((all) => all.filter((t) => t !== tag));
    setFull(false);
  };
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
  const shown = tagWords(text).length > 0 || extra.length > 0;
  const nameless = !title && typed.tags.length > 0;
  const words = nameless ? 'Give it a name as well as its tags.' : title ? `Saves as “${title}”` : '';
  const tagsSaid = tags.length ? `tags: ${tags.join(', ')}` : '';
  const says = [nameless ? words : title ? `Saves as ${title}` : '', tagsSaid, typed.over || full ? TOO_MANY : ''].filter(Boolean).join(', ');
  // What Enter saves, once the line has a #word or there's a tag besides. The field is described by a hidden copy, so the
  // remove buttons are never read as part of it.
  const saves: ReactNode = shown && (
    <div className="capsaves">
      {words && <span>{words}</span>}
      <TagPills tags={typed.tags} colourOf={colour} size="meta" />
      {kept.map((tag) => (
        <TagPill key={tag} tag={tag} colour={colour(tag)} onRemove={() => remove(tag)} whole />
      ))}
      {(typed.over || full) && <span className="capsavesnote">{TOO_MANY}</span>}
      <span id={ids.saves} hidden>
        {says}
      </span>
    </div>
  );

  return {
    /** The title Enter saves: the line without the tags at its end. */
    title: typed.title,
    /** The tags the new task gets, typed and picked. */
    fields: tags.length ? { tags } : {},
    line: { fills: (tag) => (typed.tags.includes(tag) ? colour(tag) : null), input, onCaret: setCaret, onComposing: setComposing, onKeyDownCapture, describedBy: shown ? ids.saves : undefined } satisfies LineTags,
    /** Whether the list of tags is open, in place of the tasks found, and what the field points at while it is. */
    open,
    combo: { 'aria-controls': ids.list, ...(at >= 0 ? { 'aria-activedescendant': optionId(ids.list, at) } : {}) },
    onKeys,
    list: open && <SearchList id={ids.list} label="Tags" groups={[{ key: 'tags', choices }]} lit={at} onChoose={complete} />,
    /** What Capture's live text says instead of its own, while there's something to say about tags. */
    heard: said ? heard : null,
    saves,
    /** On phone, beside Add details once someone has a tag: + Tag, which opens the Tags sheet. */
    plusTag: phone && names.length > 0 && (
      <>
        <Button variant="quiet" icon="plus" type="button" onClick={() => setSheet(true)}>
          Tag
        </Button>
        {sheet && (
          <TagSheet tags={extra} known={list.known} colourOf={colour} onClose={() => setSheet(false)} onToggle={toggle}>
            {full && <span className="fieldhelp">{TOO_MANY}</span>}
          </TagSheet>
        )}
      </>
    ),
    /** Add details' Tags field, for the tags that aren't in the text. The tag list is read on first reaching it. */
    field: (
      <div onFocus={list.load} onPointerDown={list.load}>
        <TagField tags={extra} onChange={setExtra} known={list.known} colourOf={colour} phone={phone} />
      </div>
    ),
  };
}

/**
 * Capture's line: its name field, as given, with the fill of each tag word that will be a tag drawn behind its letters
 * (TagFills), the caret and composing reported for the list, and the Saves as line describing it.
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
        aria-describedby={tags.describedBy}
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
