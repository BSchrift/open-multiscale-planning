// The Tags field: an item's tags in the popups, Process and Capture's Add details (docs/design.md). With none it's one
// Add tag line, as dates have + End date. With tags, they're removable pills, then:
// - on desktop, a field to add one, built as Belongs to's search is: the list opens under it as you type, the tags that
//   have the letters with their counts and New tag last, the first lit. Enter adds the lit row; a comma or a space adds
//   the word as typed, never the lit row, so typing ho and a space fast never gives #home. In the empty field Backspace
//   or ← chooses the last pill, and a second Backspace or Delete removes it. Tab only moves focus.
// - on phone, Add tag, which opens the Tags sheet: every tag, a tap on a row toggling it.
// It refuses an 11th tag, saying so, since setTags would throw on it. What changed is said politely, as "tag errands",
// since VoiceOver reads the # aloud.

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import { tagList } from '../../../core/queries';
import { MAX_TAGS, normalTag, suggestTags } from '../../../core/tags';
import type { TagColour } from '../../../core/tags';
import { useApp } from '../../app/store';
import { optionId, SearchList } from '../SearchList';
import type { Choice } from '../SearchList';
import { Sheet } from '../Sheet';
import { Button } from './Button';
import { Icon } from './Icon';
import { AS_TYPED, TagChooser, tagRows } from './TagChooser';
import type { TagRow } from './TagChooser';
import { TagPill } from './TagPill';

const TOO_MANY = `${MAX_TAGS} tags is the most`;
const NEW = '\u0000new';
const items = (n: number) => (n === 1 ? '1 item' : `${n} items`);
const counted = (n: number) => (n === 1 ? '1 tag' : `${n} tags`);

/**
 * The tag list for a Tags field, read once when someone first reaches the field rather than as its screen opens or
 * redraws, so it adds no read to a screen's change path (docs/performance.md). Until then, and while it reads, it's
 * empty: the field still shows the item's own tags and offers New tag.
 */
export function useTagList(): { known: readonly { tag: string; n: number }[]; load(): void } {
  const { db } = useApp();
  const [known, setKnown] = useState<readonly { tag: string; n: number }[]>([]);
  const asked = useRef(false);
  const load = useCallback(() => {
    if (asked.current) return;
    asked.current = true;
    tagList(db).then(setKnown, (error: unknown) => {
      // The next reach tries again; meanwhile the field works without suggestions.
      asked.current = false;
      console.error('Tag list failed', error);
    });
  }, [db]);
  return { known, load };
}

export function TagField(props: {
  tags: readonly string[];
  onChange(tags: string[]): void;
  /** Every tag on this device, with how many items have it: the tag list. */
  known: readonly { tag: string; n: number }[];
  colourOf(tag: string): TagColour;
  phone: boolean;
}) {
  const { tags, known, phone } = props;
  // Once shown, the field stays, so removing the last tag leaves you where you type.
  const [shown, setShown] = useState(tags.length > 0);
  const [q, setQ] = useState('');
  // The lit row, from the first; the pill chosen with Backspace; what was said last.
  const [at, setAt] = useState(0);
  const [chosen, setChosen] = useState<number | null>(null);
  const [said, setSaid] = useState('');
  const [full, setFull] = useState(false);
  const [sheet, setSheet] = useState(false);
  const inputId = useId();
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);
  const add = useRef<HTMLButtonElement>(null);
  const pills = useRef<HTMLDivElement>(null);
  // Where focus goes once the change has drawn: a pill's remove button, by place, Add tag, or the field.
  const focusNext = useRef<number | 'add' | 'input' | null>(null);

  useEffect(() => {
    const to = focusNext.current;
    if (to === null) return;
    focusNext.current = null;
    if (to === 'input') input.current?.focus();
    else if (to === 'add') add.current?.focus();
    else pills.current?.querySelectorAll<HTMLButtonElement>('.tagx')[to]?.focus();
  });

  const put = (text: string) => {
    const tag = normalTag(text);
    if (!tag) return false;
    if (tags.includes(tag)) return true;
    if (tags.length >= MAX_TAGS) {
      setFull(true);
      setSaid(TOO_MANY);
      return false;
    }
    props.onChange([...tags, tag]);
    setSaid(`Added tag ${tag}, ${counted(tags.length + 1)}`);
    return true;
  };
  /** Removes a pill. After it, the next pill, else the one before, else where you add one. */
  const remove = (i: number, after: 'select' | 'focus' | 'stay') => {
    const next = tags.filter((_, k) => k !== i);
    props.onChange(next);
    setFull(false);
    setSaid(`Removed tag ${tags[i]}, ${counted(next.length)}`);
    const to = i < next.length ? i : next.length ? i - 1 : null;
    if (after === 'select') {
      setChosen(to);
      focusNext.current = 'input';
    } else if (after === 'focus') {
      focusNext.current = to ?? 'add';
    }
  };

  const typed = q.trim();
  const choices = tagChoices(typed, known, tags, props.colourOf);
  const open = choices.length > 0;
  const lit = Math.min(at, choices.length - 1);
  const take = (c: Choice | undefined) => {
    if (c && put(c.key === NEW_TAG ? typed : c.key)) {
      setQ('');
      setAt(0);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.altKey || event.metaKey || event.ctrlKey) return;
    const { key } = event;
    if (chosen !== null) {
      if (key === 'Backspace' || key === 'Delete') {
        event.preventDefault();
        if (!event.repeat) remove(chosen, 'select');
      } else if (key === 'ArrowLeft') {
        event.preventDefault();
        setChosen(Math.max(0, chosen - 1));
      } else if (key === 'ArrowRight') {
        event.preventDefault();
        setChosen(chosen + 1 < tags.length ? chosen + 1 : null);
      } else if (key !== 'Shift' && key !== 'Tab') {
        // Typing goes back to the field.
        setChosen(null);
      }
      return;
    }
    const atStart = event.currentTarget.selectionStart === 0 && event.currentTarget.selectionEnd === 0;
    if ((key === 'Backspace' || key === 'ArrowLeft') && atStart && tags.length) {
      // A held Backspace stops at the pills.
      if (event.repeat) return;
      event.preventDefault();
      setChosen(tags.length - 1);
    } else if (key === 'ArrowDown' || key === 'ArrowUp') {
      if (!open) return;
      event.preventDefault();
      setAt((lit + (key === 'ArrowDown' ? 1 : -1) + choices.length) % choices.length);
    } else if (key === 'Enter' && open) {
      // Adds the lit row rather than saving the popup.
      event.preventDefault();
      take(choices[lit]);
    } else if (key === ',' || key === ' ') {
      event.preventDefault();
      if (typed && put(typed)) setQ('');
    } else if (key === 'Escape' && open) {
      // The list closes; what holds the field stays open.
      event.stopPropagation();
      event.nativeEvent.stopImmediatePropagation();
      setQ('');
    }
  };

  const live = (
    <span className="sr tagfieldsaid" aria-live="polite">
      {said}
    </span>
  );
  const note = full && <span className="fieldhelp">{TOO_MANY}</span>;

  if (phone) {
    return (
      <div className="tagfieldsec">
        <span>Tags</span>
        {tags.length > 0 && (
          <div ref={pills} className="tagfieldpills">
            {tags.map((tag, i) => (
              <TagPill key={tag} tag={tag} colour={props.colourOf(tag)} onRemove={() => remove(i, 'focus')} whole />
            ))}
          </div>
        )}
        <Button ref={add} variant="quiet" icon="plus" type="button" onClick={() => setSheet(true)}>
          Add tag
        </Button>
        {note}
        {live}
        {sheet && (
          <TagSheet
            tags={tags}
            known={known}
            colourOf={props.colourOf}
            onClose={() => setSheet(false)}
            onToggle={(tag) => {
              const i = tags.indexOf(tag);
              if (i < 0) return put(tag);
              remove(i, 'stay');
              return false;
            }}
          >
            {note}
          </TagSheet>
        )}
      </div>
    );
  }

  if (!shown) {
    return (
      <div className="tagfieldsec">
        <Button
          ref={add}
          variant="quiet"
          size="compact"
          icon="plus"
          type="button"
          onClick={() => {
            setShown(true);
            focusNext.current = 'input';
          }}
        >
          Add tag
        </Button>
        {live}
      </div>
    );
  }

  return (
    <div className="tagfieldsec">
      <label htmlFor={inputId}>Tags</label>
      {/* A press on the box between pills goes to where you type. */}
      <div
        ref={pills}
        className="tagfield"
        onMouseDown={(event) => {
          if (event.target !== event.currentTarget) return;
          event.preventDefault();
          input.current?.focus();
        }}
      >
        {tags.map((tag, i) => (
          <TagPill key={tag} tag={tag} colour={props.colourOf(tag)} selected={chosen === i} onRemove={() => remove(i, 'select')} whole />
        ))}
        <input
          ref={input}
          id={inputId}
          role="combobox"
          aria-expanded={open}
          aria-autocomplete="list"
          aria-controls={open ? listId : undefined}
          aria-activedescendant={open ? optionId(listId, lit) : undefined}
          autoComplete="off"
          {...AS_TYPED}
          enterKeyHint="done"
          value={q}
          onChange={(event) => {
            setQ(event.target.value.replace(/[\s,]/g, ''));
            setAt(0);
            setChosen(null);
          }}
          onKeyDown={onKeyDown}
          onBlur={() => setChosen(null)}
        />
      </div>
      {open && <SearchList id={listId} label="Tags" groups={[{ key: 'all', choices }]} lit={lit} onChoose={take} />}
      {note}
      {live}
    </div>
  );
}

/** The key of the list's New tag row, which adds the word as typed. */
export const NEW_TAG = NEW;

/**
 * The rows under a field where a tag is typed: the tags that have the letters, by how many items have them, each with its
 * count, then New tag with the pill it will get when no item has the word as a tag. Tags in `have` are left out.
 */
export function tagChoices(typed: string, known: readonly { tag: string; n: number }[], have: readonly string[], colourOf: (tag: string) => TagColour): Choice[] {
  const fresh = normalTag(typed);
  const found = typed ? suggestTags(typed, known).filter((t) => !have.includes(t.tag)) : [];
  const choices: Choice[] = found.map((t) => ({
    key: t.tag,
    said: `#${t.tag}, ${items(t.n)}`,
    className: 'tagopt',
    body: (
      <>
        <TagPill tag={t.tag} colour={colourOf(t.tag)} />
        <span className="tagcount">{items(t.n)}</span>
      </>
    ),
  }));
  if (fresh && !have.includes(fresh) && !known.some((t) => t.tag === fresh)) {
    choices.push({
      key: NEW,
      said: `New tag #${fresh}`,
      className: 'tagopt',
      body: (
        <>
          <Icon name="plus" size={16} />
          <span>New tag</span>
          <TagPill tag={fresh} colour={colourOf(fresh)} />
        </>
      ),
    });
  }
  return choices;
}

/**
 * The Tags sheet on phone: a search over every tag, each a row with a checkmark where the item has it, a tap toggling it,
 * and New tag for a name no item has. Done, a swipe down or a tap outside closes it. onToggle says whether it added the
 * tag, which clears the search.
 */
export function TagSheet(props: {
  tags: readonly string[];
  known: readonly { tag: string; n: number }[];
  colourOf(tag: string): TagColour;
  onToggle(tag: string): boolean;
  onClose(): void;
  /** Between the search and the list, such as why a tag wasn't added. */
  children?: ReactNode;
}) {
  const { tags, onClose } = props;
  const [q, setQ] = useState('');
  const fresh = normalTag(q.trim());
  const rows: TagRow[] = tagRows(props.known, tags, q).map((t) => ({ tag: t.tag, said: `#${t.tag}, ${items(t.n)}`, count: items(t.n), checked: t.checked }));
  if (fresh && !rows.some((r) => r.tag === fresh)) rows.push({ tag: fresh, said: `New tag #${fresh}`, count: '', checked: false, fresh: true });
  return (
    <Sheet label="Tags" tall className="tagsheet" onClose={onClose}>
      <div className="tagsheethead">
        <h2>Tags</h2>
        <Button variant="quiet" type="button" onClick={onClose}>
          Done
        </Button>
      </div>
      <TagChooser groups={[{ key: 'all', rows }]} q={q} onSearch={setQ} colourOf={props.colourOf} phone whole onToggle={(tag) => props.onToggle(tag) && setQ('')}>
        {props.children}
      </TagChooser>
    </Sheet>
  );
}
