// A note's popup, laid out as a task's: its name as a heading, then Belongs to, Show it on Today on, Tags, Description
// and Attachments, a line on where notes are kept, and Delete note…, Cancel and Save. Delete note asks first, then acts at
// once, as attachments do, which are added and removed as they go with Undo, as on a task. Tags save with Save, under its one Undo. Belongs to is a search over goals,
// projects and practices, with Notes on its own first and Inbox, which makes the note a task again on Save, last: under
// the field on desktop, in a sheet on phone.

import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { formatDate, nowInstant } from '../../../core/dates';
import { withFiles } from '../../../core/files';
import { addNote, deleteNote, editNote, toTask } from '../../../core/memos';
import type { NoteEdit } from '../../../core/memos';
import type { RecordWrite } from '../../../core/plan';
import { getRecord, getSettings, newId } from '../../../core/records';
import type { Writer } from '../../../core/records';
import { colourOf, setTags, tagsOf } from '../../../core/tags';
import type { TagChange } from '../../../core/tags';
import type { Memo, Settings } from '../../../core/types';
import { recorded } from '../../../core/undo';
import { handOn, useFileDrop } from '../../app/FileDrop';
import type { Dropped } from '../../app/FileDrop';
import { followUnsaved } from '../../app/heldFiles';
import { useApp, useMutation, useQuery, useToday } from '../../app/store';
import { Attachments, DraftAttachments, keepBytes, MAX_PER_TASK, recordOf, useCanAttach } from '../../components/attachments/Attachments';
import type { NewAttachment } from '../../components/attachments/Attachments';
import { useLeave } from '../../components/editors/useLeave';
import { NotesField } from '../../components/notes/NotesField';
import { useToast } from '../../components/Toast';
import { Button, Icon, TagField, useTagList } from '../../components/ds';
import '../task/task.css';
import './notes.css';
import { PopupShell } from '../task/PopupShell';
import { HomeList, homeKey, useHomes } from './HomePicker';
import type { HomeOption } from './HomePicker';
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
 * A blank note for a home, which Save makes. Until then there's nothing to delete or to make a task of, so those aren't in
 * it, nor are attachments until a file is let go over it. Closed with nothing typed or added, it leaves nothing.
 */
export function NewNote(props: { home: HomeOption; settings: Settings; close(): void }) {
  const [memo] = useState<Memo>({ id: '', title: '', home: props.home.home });
  return <Popup memo={memo} settings={props.settings} close={props.close} adding={props.home} />;
}

function Popup(props: { memo: Memo; settings: Settings; close(refocus?: boolean): void; adding?: HomeOption }) {
  const { memo, close, adding } = props;
  const { layout, clock, platform } = useApp();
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
  const add = useMutation(async (w, change: TagChange | null, files: readonly (readonly [string, NewAttachment])[]) => {
    const made = await addNote(w, { title: name, body: bodyValue, home: current.home, show_on: showOn || null }, clock);
    await retag(w, change, made.id);
    for (const [id, a] of files) await w.create('attachment', { memo_id: made.id, ...recordOf(a) }, id);
    const gone = files.map(([id]): RecordWrite => ({ type: 'attachment', id, fields: { deleted_at: nowInstant(clock) } }));
    return { id: made.id, undo: await recorded(w.sql, { writes: [...gone, ...made.reverse.writes] }) };
  });
  // A new note's files, let go over the window, which go in with it as Save makes it. Until one is, it shows none.
  const [drafts, setDrafts] = useState<NewAttachment[]>([]);
  const [dropped, setDropped] = useState<Dropped | null>(null);
  const [attaching, setAttaching] = useState(false);
  const attaches = useCanAttach();
  // Those as they are now, for a Save that waited for one still being read, which goes in too.
  const draftsNow = useRef(drafts);
  const putDrafts = (change: (all: readonly NewAttachment[]) => NewAttachment[]) => setDrafts((draftsNow.current = change(draftsNow.current)));
  const [reading, setReading] = useState<readonly Promise<boolean>[]>([]);
  const readingNow = useRef(reading);
  const onReading = (_: string, added: Promise<boolean>) => {
    setReading((readingNow.current = [...readingNow.current, added]));
    void added.then(() => setReading((readingNow.current = readingNow.current.filter((r) => r !== added))));
  };
  // The tags as edited go with it, since toTask carries the note's.
  const makeTask = useMutation(async (w, fields: { title: string; body: string | null }, change: TagChange | null) => {
    const tagged = await retag(w, change);
    const made = await toTask(w, memo.id, fields, clock);
    followUnsaved(memo.id, made.taskId);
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
  const changed = Object.keys(edits).length > 0 || !!tagChange || toInbox || drafts.length + reading.length > 0;
  const { saveRef, leave } = useLeave(changed, close, setError);
  const [saving, setSaving] = useState(false);
  const savingNow = useRef(false);
  const takeDrop = (dropped: Dropped) => {
    const { dropped: handed, added } = handOn(dropped);
    if (added) onReading(dropped.files[0]!.name, added);
    setAttaching(true);
    setDropped(handed);
  };
  useFileDrop(adding ? { on: 'note', at: saveRef, take: attaches && !saving && drafts.length < MAX_PER_TASK ? takeDrop : null } : null);
  const closePicking = () => {
    setPicking(false);
    requestAnimationFrame(() => belongsRef.current?.focus());
  };
  const choose = (option: HomeOption) => {
    setBelongs(option);
    setError('');
    closePicking();
  };

  const addIt = async () => {
    while (readingNow.current.length) if (!(await Promise.all(readingNow.current)).every(Boolean)) return undefined;
    const files = draftsNow.current.map((a) => [newId(clock), a] as const);
    return withFiles(files.map(([id]) => id), async () => {
      for (const [id, a] of files) {
        const why = await keepBytes(platform.files, id, a);
        if (why) return void setError(`${why} Try again.`);
      }
      return add.run(tagChange, files);
    });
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
      if (savingNow.current) return;
      savingNow.current = true;
      setSaving(true);
      const made = await addIt().finally(() => (setSaving(false), (savingNow.current = false)));
      if (!made) return;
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
      {attaching && <DraftAttachments on="note" drafts={drafts} onChange={putDrafts} off={saving} onReading={onReading} dropped={dropped} onTaken={() => setDropped(null)} />}
      {share && <div className="row">{share}</div>}
      <p className="small quiet">
        Notes are stored on your devices and, once you sign in, on Amazon Web Services, encrypted there but not end to end. Use a password manager
        for passwords and codes.
      </p>
    </PopupShell>
  );
}
