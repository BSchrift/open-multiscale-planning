// Notes: the things saved from the Inbox to look up or remember, never to do. Led by a search over titles, descriptions
// and tags that ignores case and accents, reads #word as a tag and underlines what matched; then every note by month,
// newest first, 100 at a time; then Recently deleted, closed, where a deleted note waits 30 days. The tag filter's slot
// after the title, or on phone beside + Note, shows only the notes with the chosen tags, and the search looks among those.
// A note opens in its popup, and + Note opens a blank one. Nothing here is counted, badged or due. Notes come from + Note,
// a project's Add note, and Process, which saves an Inbox item as one.

import { useEffect, useId, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { addDays, formatDate, localDate, today } from '../../../core/dates';
import { restore } from '../../../core/memos';
import { matcher } from '../../../core/search';
import { deletedNotes, notesList } from '../../../core/queries';
import type { NoteRow } from '../../../core/queries';
import { getSettings } from '../../../core/records';
import { colourOf, hereCounts, matchesFilter, tagsShown } from '../../../core/tags';
import { recorded } from '../../../core/undo';
import { useDrawn } from '../../app/drawn';
import type { ScreenProps } from '../../app/registry';
import { useApp, useMutation, useQuery } from '../../app/store';
import { useToast } from '../../components/Toast';
import { useFocusLanding } from '../../components/useFocusLanding';
import { Button, Fold, Icon, nothingTagged, TagFills, TagFilter, useFilterTags, useTagFilter } from '../../components/ds';
import { useHomeNames } from './HomePicker';
import { NoteRowButton } from './NoteList';
import { NewNote, NotePopup } from './NotePopup';
import '../../components/addhead.css';
import './notes.css';

const PAGE = 100;
/** How long after typing stops the count is spoken. */
const SAY_MS = 400;

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

const monthOf = (date: string, thisYear: string) => {
  const name = new Date(`${date.slice(0, 7)}-01T00:00:00Z`).toLocaleString('en-US', { month: 'long', timeZone: 'UTC' });
  return date.slice(0, 4) === thisYear ? name : `${name} ${date.slice(0, 4)}`;
};

export default function Screen(props: ScreenProps) {
  const { layout } = props;
  const phone = layout === 'phone';
  const { clock } = useApp();
  const toast = useToast();
  const ids = { search: useId(), help: useId(), all: useId(), deleted: useId(), status: useId() };
  const data = useQuery(async (sql) => {
    const [notes, settings] = await Promise.all([notesList(sql), getSettings(sql)]);
    return { notes, settings };
  }, []).data;
  const notes = data?.notes;
  useDrawn('nav.notes', !!data);
  const tags = useFilterTags(!!data)?.known;
  const known = tags ?? [];
  const { filter, setFilter, notice } = useTagFilter(tags);
  const names = useHomeNames();
  const deleted = useQuery((sql) => deletedNotes(sql), []).data ?? [];
  const [query, setQuery] = useState('');
  const [said, setSaid] = useState('');
  const [shown, setShown] = useState(PAGE);
  const [binOpen, setBinOpen] = useState(false);
  const [open, setOpen] = useState<{ id: string; opener: HTMLElement | null } | null>(null);
  const [adding, setAdding] = useState(false);
  const addRef = useRef<HTMLButtonElement>(null);
  const land = useFocusLanding();
  const added = useRef<string | null>(null);
  const firstNew = useRef<string | null>(null);
  const rows = useRef(new Map<string, HTMLButtonElement>());
  const bring = useMutation(async (w, id: string) => recorded(w.sql, await restore(w, id)));

  const term = query.trim();
  // The typed tags are why a note is found, so its row leaves them out, and only the other words are underlined.
  const m = matcher(term, known);
  const tagged = notes?.filter((n) => matchesFilter(n.tags, filter)) ?? [];
  const hits = tagged.filter((n) => m.test([n.title, n.body], n.tags));
  const listed = hits.slice(0, shown);
  const more = hits.length - listed.length;

  // The count is spoken once typing stops, from one place outside the list.
  useEffect(() => {
    if (!term) return;
    const timer = setTimeout(() => setSaid(hits.length ? `${plural(hits.length, 'note')} ${hits.length === 1 ? 'matches' : 'match'} “${term}”` : `No notes match “${term}”.`), SAY_MS);
    return () => clearTimeout(timer);
  }, [term, hits.length]);
  // Show 100 more takes focus to the first row it adds.
  useEffect(() => {
    const id = firstNew.current;
    if (!id) return;
    firstNew.current = null;
    rows.current.get(id)?.focus();
  });

  const search = (text: string) => {
    setQuery(text);
    setShown(PAGE);
    if (!text.trim()) setSaid('');
  };
  // A note just added is brought into sight, after focus is back on + Note. A tag filter or a search that would hide it ends.
  useEffect(() => {
    const id = added.current;
    const note = id && !adding && notes?.find((n) => n.id === id);
    if (!note) return;
    if (!matchesFilter(note.tags, filter)) return setFilter(null);
    if (term && !hits.includes(note)) return search('');
    added.current = null;
    const row = rows.current.get(note.id);
    // Low on the screen it's under the toast, and on phone the tab bar.
    if (row && row.getBoundingClientRect().bottom > window.innerHeight * 0.7) row.scrollIntoView({ block: 'center' });
  });
  const onSearchKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Escape' || !query) return;
    // Clears the search rather than leaving the page.
    event.preventDefault();
    event.stopPropagation();
    search('');
    setSaid('Showing all notes');
  };
  const restoreNote = async (note: NoteRow) => {
    const done = await bring.run(note.id);
    if (!done) return;
    toast.show(`Restored ${note.title}.`, { step: { name: 'Restore', subject: { type: 'memo', id: note.id }, ...done }, focusUndo: true });
  };

  const thisYear = today(clock).slice(0, 4);
  const tagColour = (tag: string) => colourOf(tag, data?.settings ?? {});
  const shownTags = (note: NoteRow) => tagsShown(note.tags, filter).filter((tag) => !m.query.tags.includes(tag));
  const opener = (note: NoteRow) => (el: HTMLButtonElement) => setOpen({ id: note.id, opener: el });
  const rowRef = (id: string) => (el: HTMLButtonElement | null) => void (el ? rows.current.set(id, el) : rows.current.delete(id));
  const list = (items: readonly NoteRow[]) => (
    <ul className="card nlist">
      {items.map((note) => (
        <li key={note.id}>
          <NoteRowButton
            note={note}
            term={m.query.words.join(' ')}
            homes={names}
            today={today(clock)}
            tags={shownTags(note)}
            colourOf={tagColour}
            onOpen={opener(note)}
            rowRef={rowRef(note.id)}
          />
        </li>
      ))}
    </ul>
  );
  // By month of saving, newest first, each a heading of its own.
  const months: { label: string; items: NoteRow[] }[] = [];
  for (const note of listed) {
    const label = note.saved_on ? monthOf(note.saved_on, thisYear) : 'Earlier';
    const last = months.at(-1);
    if (last?.label === label) last.items.push(note);
    else months.push({ label, items: [note] });
  }
  const text = phone ? 'small' : undefined;
  const slotted = known.length > 0 || !!filter;
  const title = <h1 aria-describedby={slotted ? ids.status : undefined}>Notes</h1>;
  const add = (
    <Button ref={addRef} icon="plus" label="Add note" type="button" onClick={() => setAdding(true)}>
      Note
    </Button>
  );
  const slot = (
    <TagFilter
      filter={filter}
      onChange={setFilter}
      known={known}
      here={hereCounts((notes ?? []).map((n) => n.tags))}
      shown={tagged.length}
      total={notes?.length ?? 0}
      colourOf={tagColour}
      phone={phone}
      statusId={ids.status}
      notice={notice}
    />
  );

  return (
    <div className={phone ? 'stack notespage' : 'wrap stack notespage'}>
      {phone ? (
        <>
          {title}
          <div className="row addhead">
            {add}
            {slot}
          </div>
        </>
      ) : (
        <div className="notestitle">
          {title}
          {slot}
          {add}
        </div>
      )}
      <div className="notesearchwrap" role="search">
        <div className="notesearch">
          <Icon name="search" />
          <TagFills value={query} colourOf={(tag) => (known.includes(tag) ? tagColour(tag) : null)} fieldClass="notesearchfield">
            <input
              id={ids.search}
              className="notesearchfield tagfillsfield"
              type="search"
              aria-label="Search notes"
              aria-describedby={ids.help}
              placeholder="Search notes"
              autoComplete="off"
              value={query}
              onChange={(event) => search(event.target.value)}
              onKeyDown={onSearchKey}
            />
          </TagFills>
        </div>
        <p id={ids.help} className="small quiet">
          Finds words and #tags in titles, descriptions and tags, ignoring case and accents.
        </p>
      </div>
      <p className={`quiet${phone ? ' small' : ''}`}>Things to look up or remember.</p>
      <div className="sr" role="status" aria-live="polite">
        {said}
      </div>
      {notes && notes.length === 0 && (
        <p className={text}>No notes yet.</p>
      )}
      {term ? (
        <section className="stack8" aria-label="Search results">
          <p className={text}>{hits.length ? `${plural(hits.length, 'note')} ${hits.length === 1 ? 'matches' : 'match'} “${term}”` : `No notes match “${term}”.`}</p>
          {listed.length > 0 && list(listed)}
        </section>
      ) : filter && notes && notes.length > 0 && tagged.length === 0 ? (
        <p className={text}>{nothingTagged('Notes', filter)}</p>
      ) : (
        notes &&
        notes.length > 0 && (
          <section className="stack8" aria-labelledby={ids.all}>
            <h2 id={ids.all}>
              All notes
            </h2>
            {months.map((m) => (
              <div key={m.label} className="stack8">
                <h3 className="nmonth">{m.label}</h3>
                {list(m.items)}
              </div>
            ))}
          </section>
        )
      )}
      {more > 0 && (
        <div>
          <Button
            size="compact"
            type="button"
            onClick={() => {
              firstNew.current = hits[shown]?.id ?? null;
              setShown(shown + PAGE);
            }}
          >
            {`Show ${Math.min(PAGE, more)} more`}
          </Button>
        </div>
      )}
      {deleted.length > 0 && (
        <div className="card nbin">
          <button className="ndisc" type="button" aria-expanded={binOpen} aria-controls={ids.deleted} onClick={() => setBinOpen(!binOpen)}>
            <Icon name={binOpen ? 'chevron-down' : 'chevron-right'} size={16} />
            <span className="strong">Recently deleted</span>
            <span className="small quiet">{deleted.length}</span>
          </button>
          <Fold open={binOpen} id={ids.deleted}>
            <ul className="nlist">
              {deleted.map((note) => {
                const day = note.deleted_at ? localDate(note.deleted_at, clock.zone()) : today(clock);
                return (
                  <li key={note.id} className="nrow ngone">
                    <span className="nmark">
                      <Icon name="note" />
                    </span>
                    <span className="nwhat">
                      <span className="ntitle">{note.title}</span>
                      <span className="nmeta">{`Deleted ${formatDate(day)} · gone after ${formatDate(addDays(day, 30))}`}</span>
                    </span>
                    <Button size="compact" type="button" aria-label={`Restore ${note.title}`} onClick={() => void restoreNote(note)}>
                      Restore
                    </Button>
                  </li>
                );
              })}
            </ul>
          </Fold>
        </div>
      )}
      {adding && data && (
        <NewNote
          tags={filter?.tags ?? []}
          settings={data.settings}
          added={(id) => (added.current = id)}
          close={() => {
            land(() => addRef.current, { back: true });
            setAdding(false);
          }}
        />
      )}
      {open && (
        <NotePopup
          id={open.id}
          close={(refocus = true) => {
            const back = open.opener;
            setOpen(null);
            // Back to the row that opened it, after Save or Cancel. A note deleted or made a task has left the list, and
            // its toast's Undo takes focus.
            if (refocus) requestAnimationFrame(() => back?.isConnected && back.focus());
          }}
        />
      )}
    </div>
  );
}
