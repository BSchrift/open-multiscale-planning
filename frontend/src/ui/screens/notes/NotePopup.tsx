// A note's popup, laid out as a task's: its name as a heading, then Belongs to, Show it on Today on, Tags, Description
// and Attachments, a line on where notes are kept, and Delete note…, Cancel and Save. Delete note asks first, then acts at
// once, as attachments do, which are added and removed as they go with Undo, as on a task. Tags save with Save, under its one Undo. Belongs to is a search over goals,
// projects and practices, with Notes on its own first and Inbox, which makes the note a task again on Save, last: under
// the field on desktop, in a sheet on phone.

import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { formatDate } from '../../../core/dates';
import { addNote, deleteNote, editNote, recordedNote, toTask } from '../../../core/memos';
import type { NoteEdit } from '../../../core/memos';
import { getRecord, getSettings } from '../../../core/records';
import type { Writer } from '../../../core/records';
import { colourOf, setTags, tagsOf } from '../../../core/tags';
import type { TagChange } from '../../../core/tags';
import type { Memo, Settings } from '../../../core/types';
import { recorded } from '../../../core/undo';
import { useApp, useMutation, useQuery, useToday } from '../../app/store';
import { Attachments } from '../../components/attachments/Attachments';
import { useLeave } from '../../components/editors/useLeave';
import { NotesField } from '../../components/notes/NotesField';
import { useToast } from '../../components/Toast';
import { Button, Icon, TagField, useTagList } from '../../components/ds';
import '../task/task.css';
import './notes.css';
import { PopupShell } from '../task/PopupShell';
import { HomeList } from './HomePicker';
import { homeKey, useHomes } from './homes';
import type { HomeOption } from './homes';
import { SheetHead } from '../../components/Sheet';

const ON_ITS_OWN: HomeOption = { key: 'own', label: 'Notes', type: 'On its own', home: null };
/** Takes Delete note off a note that isn't made yet. */
const NOTHING_TO_DELETE: object = { remove: undefined };
const INBOX: HomeOption = { key: 'inbox', label: 'Inbox', type: 'Make it a task', home: null, inbox: true };

/** close's refocus is false once the note has left where it was opened from, as after Delete note, for Undo to take focus. */
export function NotePopup(props: { id: string; close(refocus?: boolean): void }) {
  const { id, close } = props;
  // With the settings, for its tags' colours.
  const data = useQuery(async (sql) => ({ memo: await getRecord(sql, 'memo', id), settings: await getSettings(sql) }), [id]).data;
  const memo = data?.memo;
  const loaded = data !== undefined;
  // Deleted, here or on another device, it has nothing left to show.
  const gone = loaded && (!memo || !!memo.deleted_at);
  useEffect(() => {
    if (gone) close(false);
  }, [gone, close]);
  if (!memo || gone) return null;
  return <Popup key={id} memo={memo} settings={data.settings} close={close} />;
}

/**
 * A blank note for a home, or on its own, which Save makes. Until then there's nothing to delete, to attach to or to make
 * a task of, so those aren't in it, and closed with nothing typed it leaves nothing. tags: those it starts with, as a tag
 * filter's.
 */
export function NewNote(props: { home?: HomeOption; tags?: readonly string[]; settings: Settings; close(): void; added?(id: string): void }) {
  const { home = ON_ITS_OWN, tags = [] } = props;
  const [memo] = useState<Memo>({ id: '', title: '', home: home.home, tags: [...tags] });
  return <Popup memo={memo} settings={props.settings} close={props.close} adding={home} added={props.added} />;
}

function Popup(props: { memo: Memo; settings: Settings; close(refocus?: boolean): void; adding?: HomeOption; added?: ((id: string) => void) | undefined }) {
  const { memo, close, adding } = props;
  const { layout, clock } = useApp();
  const toast = useToast();
  const phone = layout === 'phone';
  const [title, setTitle] = useState(memo.title);
  const homes = useHomes();
  const day = useToday();
  const homeAt = homeKey(memo.home);
  const [belongs, setBelongs] = useState<HomeOption | null>(null);
  const [picking, setPicking] = useState(false);
  const [showOn, setShowOn] = useState(memo.show_on ?? '');
  const [body, setBody] = useState(memo.body ?? '');
  // Its tags as it opened and as they are here. Tags this app can't read, such as an encrypted space's, get no field.
  const [openedTags] = useState(() => tagsOf(memo.tags));
  const [tags, setTagsHere] = useState(openedTags);
  const tagsReadable = memo.tags == null || Array.isArray(memo.tags);
  const known = useTagList();
  const [error, setError] = useState('');
  const belongsRef = useRef<HTMLButtonElement>(null);
  const ids = { belongs: useId(), value: useId() };
  // Tags go on and off by name, so a tag changed on another device while the popup was open stays as that left it.
  const retag = async (w: Writer, change: TagChange | null, id = memo.id) => (change ? (await setTags(w, 'memo', id, change)).writes : []);
  // Each comes back with what it wrote, for the undo history.
  const save = useMutation(async (w, fields: NoteEdit, change: TagChange | null) => {
    const tagged = await retag(w, change);
    const edited = Object.keys(fields).length ? await editNote(w, memo.id, fields) : { writes: [] };
    return recorded(w.sql, { writes: [...edited.writes, ...tagged] });
  });
  const add = useMutation(async (w) => {
    const made = await addNote(w, { title: name, body: bodyValue, home: current.home, show_on: showOn || null }, clock);
    await retag(w, tags.length ? { add: tags, remove: [] } : null, made.id);
    return { id: made.id, undo: await recordedNote(w.sql, made) };
  });
  // The tags as edited go with it, since toTask carries the note's.
  const makeTask = useMutation(async (w, fields: { title: string; body: string | null }, change: TagChange | null) => {
    const tagged = await retag(w, change);
    const made = await toTask(w, memo.id, fields, clock);
    return recorded(w.sql, { writes: [...made.reverse.writes, ...tagged] });
  });
  const remove = useMutation(async (w) => recorded(w.sql, await deleteNote(w, memo.id, clock)));
  const subject = { type: 'memo' as const, id: memo.id };

  const name = title.trim();
  const bodyValue = body.trim() ? body : null;
  // Where it is now: its home, or Notes on its own when it has none, or one that's finished or gone.
  const current: HomeOption = belongs ?? homes?.find((o) => o.key === homeAt) ?? adding ?? ON_ITS_OWN;
  const toInbox = current.inbox === true;
  const last = adding ? [] : [INBOX];
  const edits: NoteEdit = {
    ...(name !== memo.title ? { title: name } : {}),
    ...(bodyValue !== (memo.body || null) ? { body: bodyValue } : {}),
    ...(belongs && !toInbox && belongs.key !== homeAt ? { home: belongs.home } : {}),
    ...((showOn || null) !== (memo.show_on ?? null) ? { show_on: showOn || null } : {}),
  };
  const added = tags.filter((tag) => !openedTags.includes(tag));
  const removed = openedTags.filter((tag) => !tags.includes(tag));
  const tagChange: TagChange | null = added.length || removed.length ? { add: added, remove: removed } : null;
  const changed = Object.keys(edits).length > 0 || !!tagChange || toInbox;
  const { saveRef, leave } = useLeave(changed, close, setError);
  const closePicking = () => {
    setPicking(false);
    requestAnimationFrame(() => belongsRef.current?.focus());
  };
  const choose = (option: HomeOption) => {
    setBelongs(option);
    setError('');
    closePicking();
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!name) return setError('Give it a title.');
    if (toInbox) {
      const made = await makeTask.run({ title: name, body: bodyValue }, tagChange);
      if (!made) return;
      close(false);
      // The note leaves the list it was in, so focus moves to Undo rather than the page.
      toast.show(`Moved ${name} to your Inbox.`, { step: { name: 'Save', subject, ...made }, focusUndo: true });
      return;
    }
    if (adding) {
      const made = await add.run();
      if (!made) return;
      props.added?.(made.id);
      close();
      toast.show(`Added ${name}.`, { step: { name: 'Add note', words: `Added note ${name}.`, subject: { type: 'memo', id: made.id }, ...made.undo } });
      return;
    }
    if (!changed) return close();
    const saved = await save.run(edits, tagChange);
    if (!saved) return;
    close();
    toast.show(`Saved ${name}.`, { step: { name: 'Save', subject, ...saved } });
  };

  const deleteIt = async () => {
    const removed = await remove.run();
    if (!removed) return;
    close(false);
    toast.show(`Deleted ${memo.title}.`, { step: { name: 'Delete', subject, ...removed }, focusUndo: true });
  };

  const share = !adding && typeof navigator.share === 'function' && (
    <Button size="compact" type="button" onClick={() => void navigator.share({ title: name, text: bodyValue ? `${name}\n\n${bodyValue}` : name }).catch(() => undefined)}>
      Share…
    </Button>
  );

  return (
    <PopupShell
      label={adding ? 'Add note' : `Note: ${memo.title}`}
      name={title}
      rename={(value) => {
        setTitle(value);
        setError('');
      }}
      leave={leave}
      close={() => close()}
      className="notepop"
      onClose={() => (picking ? closePicking() : leave())}
      // On phone, Belongs to searches in the sheet itself, full height, its field at the top, and the × goes back.
      before={
        picking &&
        phone &&
        homes && (
          <div className="nbelongsview stack8">
            <SheetHead title="Belongs to" onClose={closePicking} />
            <HomeList label="Belongs to" homes={homes} first={[ON_ITS_OWN]} last={last} value={current.key} onChoose={choose} onCancel={closePicking} />
          </div>
        )
      }
      hideForm={picking && phone}
      top={<p className="small quiet">{adding ? 'New note' : memo.saved_on ? `Note · saved ${formatDate(memo.saved_on)}` : 'Note'}</p>}
      error={error}
      remove={{ label: 'Delete note…', what: memo.title, busy: remove.pending, run: deleteIt }}
      save={{ ref: saveRef, submit }}
      {...(adding ? NOTHING_TO_DELETE : {})}
    >
      <div className="popfield">
        <span id={ids.belongs}>Belongs to</span>
        {picking && !phone && homes ? (
          <div className="nbelongs">
            <HomeList label="Belongs to" homes={homes} first={[ON_ITS_OWN]} last={last} value={current.key} onChoose={choose} onCancel={closePicking} />
          </div>
        ) : (
          <button
            ref={belongsRef}
            className="pkfield"
            type="button"
            aria-haspopup={phone ? 'dialog' : 'listbox'}
            aria-expanded={phone ? undefined : false}
            aria-labelledby={`${ids.belongs} ${ids.value}`}
            onClick={() => setPicking(true)}
          >
            <Icon name="search" size={16} />
            <span className="pkval" id={ids.value}>
              <span className="strong">{current.label}</span>
              {current.type && (
                <>
                  {' '}
                  <span className="pkgoal">· {current.type}</span>
                </>
              )}
            </span>
          </button>
        )}
      </div>
      {!toInbox && (
        <label className="popfield">
          <span>
            Show it on Today on <span className="quiet">(optional)</span>
          </span>
          <input className="field" type="date" min={day} value={showOn} onChange={(event) => setShowOn(event.target.value)} />
        </label>
      )}
      {tagsReadable && (
        // The tag list is read on first reaching the field, by pointer or by Tab.
        <div onFocus={known.load} onPointerDown={known.load}>
          <TagField tags={tags} onChange={setTagsHere} known={known.known} colourOf={(tag) => colourOf(tag, props.settings)} phone={phone} />
        </div>
      )}
      <NotesField value={body} onChange={setBody} />
      {!adding && <Attachments memoId={memo.id} />}
      {share && <div className="row">{share}</div>}
      <p className="small quiet">
        Notes are stored on your devices and, once you sign in, on Amazon Web Services, encrypted there but not end to end. Use a password manager
        for passwords and codes.
      </p>
    </PopupShell>
  );
}
