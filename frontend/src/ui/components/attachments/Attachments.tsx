// A task's or a note's attachments in its popup: links, and photos and files kept in private storage. Each is a row with
// its state and Remove, with Undo in the toast. A web address in the task's name or description is offered first, to add
// as a link. Add link, Add photo and Add file sit under them, with the storage used under those. Photos and files are
// offered only where the server stores them and this app may reach its storage: signed in, on a server with attachments,
// and not on a Mac app from before them.

import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import { protocol } from '@multiscale/config';
import { formatBytes, linkName, MAX_LINK, storageFull, tooLarge, usageLine, webAddress } from '../../../core/attachments';
import { formatTime, nowInstant } from '../../../core/dates';
import { OpenError, withFiles } from '../../../core/files';
import { FILE_ACCEPT, FILE_TYPES, fileName, fileType, HEAD_BYTES } from '../../../core/fileTypes';
import type { UploadState, Usage } from '../../../core/files';
import { answerOffer } from '../../../core/linkOffers';
import type { FoundLink } from '../../../core/linkOffers';
import type { RecordWrite } from '../../../core/plan';
import { memoAttachments, taskAttachments } from '../../../core/queries';
import { newId } from '../../../core/records';
import { isSignedIn, syncStatus } from '../../../core/sync';
import type { Attachment } from '../../../core/types';
import { recorded } from '../../../core/undo';
import { downloadFile } from '../../../platform/download';
import type { FileStore } from '../../../platform/types';
import { useDrawn } from '../../app/drawn';
import { useDrawNow } from '../../app/drawNow';
import { useFileDrop } from '../../app/FileDrop';
import type { Dropped } from '../../app/FileDrop';
import { addAgain, forgetUnsaved, holdUnsaved, onUnsaved, tryUnsaved, unsavedOf } from '../../app/heldFiles';
import type { KeptFile, PickedFile } from '../../app/heldFiles';
import { useApp, useMutation, useQuery } from '../../app/store';
import { Sheet } from '../Sheet';
import { useToast } from '../Toast';
import { LinkOffer, useLinkOffer } from './LinkOffer';
import { photoName, sha256Base64, shrinkPhoto } from './photo';
import './attachments.css';
import { Button } from '../ds/Button';
import { Icon } from '../ds/Icon';
import type { IconName } from '../ds/Icon';
import { useFieldError } from '../ds/Controls';

const MAX_FILE = protocol.attachments.maxFileBytes;
export const MAX_PER_TASK = protocol.attachments.maxPerTask;

/** Whether photos and files may be added here, before the server is asked whether it stores them. */
export function useCanAttach(): boolean {
  const { platform, sync } = useApp();
  const status = useQuery(syncStatus, [], { status: true }).data;
  return !!status && isSignedIn(status) && !!sync && !platform.filesBlocked;
}

/** Whether this device can add photos and files, and the storage used when the server has said. */
export function useStorage(): { offered: boolean; usage: Usage | null; known: boolean } {
  const { sync } = useApp();
  const signedIn = useCanAttach();
  // undefined until asked; null where the server has no attachments.
  const [usage, setUsage] = useState<Usage | null | undefined>(undefined);
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    if (!signedIn || !sync) return;
    let live = true;
    sync.files.usage().then(
      (u) => live && setUsage(u),
      // Offline, it can't say: what's added now uploads once back online.
      () => live && setOffline(true),
    );
    return () => void (live = false);
  }, [signedIn, sync]);
  const known = usage !== undefined || offline;
  return { offered: signedIn && known && usage !== null, usage: usage ?? null, known };
}

/**
 * A photo, file or link ready to add, from the Add choices. Its bytes are here in the page, or in this device's store under
 * the id given, as one is that Undo took back.
 */
export type NewAttachment =
  | { kind: 'link'; name: string; url: string }
  | { kind: 'photo' | 'file'; name: string; bytes: ArrayBuffer | string; size: number; type: string; sha256: string };

/** The record fields for a new attachment, and the bytes to keep for it. */
export const recordOf = (a: NewAttachment): Omit<Attachment, 'id' | 'task_id' | 'memo_id'> =>
  a.kind === 'link' ? { kind: 'link', name: a.name, url: a.url } : { kind: a.kind, name: a.name, size: a.size, type: a.type, sha256: a.sha256 };

/** Keeps a new photo's or file's bytes on this device until they upload, inside withFiles. Answers what to say if it can't. */
export async function keepBytes(files: FileStore, id: string, a: NewAttachment): Promise<string | undefined> {
  if (a.kind === 'link') return undefined;
  try {
    const file = typeof a.bytes === 'string' ? await files.get(a.bytes) : new Blob([a.bytes], { type: a.type });
    if (!file) throw new Error('Its bytes are gone');
    await files.put(id, file);
    return undefined;
  } catch (error) {
    console.error('Keeping a file failed', error);
    return (error as { name?: unknown } | null)?.name === 'QuotaExceededError' ? `Couldn't save ${a.name}: this device is out of space.` : `Couldn't save ${a.name}.`;
  }
}

async function stored(kind: PickedFile['kind'], name: string, source: Blob, type: string): Promise<PickedFile | string> {
  if (source.size > MAX_FILE) return tooLarge(source.size, MAX_FILE);
  // Its bytes as they are now, in the page: a file from the picker only points at one that can change, or go, before it
  // uploads, and WebKit holds a Blob's outside the page, where they're lost while an iPhone sleeps.
  const bytes = await source.arrayBuffer();
  return { kind, name, bytes, size: bytes.byteLength, type, sha256: await sha256Base64(bytes) };
}

/** A photo from the system's picker, ready to add, or why it can't be. */
async function readPhoto(file: File): Promise<PickedFile | string> {
  try {
    return await stored('photo', photoName(file), await shrinkPhoto(file), 'image/jpeg');
  } catch {
    return "That photo couldn't be read. Try another.";
  }
}

/** A file from the system's picker, ready to add, or why it can't be. An image goes in as a photo, where it can be read as one. */
async function readFile(file: File): Promise<PickedFile | string> {
  try {
    const type = fileType(file.name, new Uint8Array(await file.slice(0, HEAD_BYTES).arrayBuffer()));
    if (!type) return "This type of file can't be added.";
    const photo = type.startsWith('image/') ? await readPhoto(file) : null;
    return photo && typeof photo !== 'string' ? photo : await stored('file', fileName(file.name, type), file, type);
  } catch {
    return "That file couldn't be read. Try another.";
  }
}

/** A file that isn't saved, with Try again, or once only its name is left, Dismiss. */
function NotSaved(props: { name: string; why: string; act(): void; again?: boolean | 'later' | 'now' }) {
  const { name, why, act, again = false } = props;
  return (
    <p className="small attachalert" role="alert">
      {why}{' '}
      {again !== 'later' && (
        <button className="link small" type="button" aria-label={again ? `Try again to save ${name}` : `Dismiss ${name}`} disabled={again === 'now'} onClick={act}>
          {again ? 'Try again' : 'Dismiss'}
        </button>
      )}
    </p>
  );
}

/**
 * Add link, which opens its fields at once, and Add photo and Add file, which open the system's pickers at once, with
 * the storage used under them. It checks a photo or file against the file cap and the quota before it's added, and says
 * why when it isn't.
 *
 * `subject` is the id of the task or note they go on at once. Capture's, which has none yet, go on as it saves.
 */
function AddAttachment(props: {
  count: number;
  on: 'task' | 'note';
  subject?: string;
  onAdd(a: NewAttachment): Promise<unknown>;
  start?: 'link' | 'photo' | 'file' | undefined;
  /** What was let go over the window before this was open, where its caller takes it (FileDrop.tsx). Null for none yet. */
  dropped?: Dropped | null | undefined;
  onTaken?: (() => void) | undefined;
  /** No photo or file can be picked now, as while what's here is saved. */
  off?: boolean;
  /** One has been picked, and is being read, as a large photo takes a moment to shrink. Resolves to whether it was added. */
  onReading?(name: string, added: Promise<boolean>): void;
}) {
  const { layout } = useApp();
  const { subject = '' } = props;
  const { offered, usage, known } = useStorage();
  const [linking, setLinking] = useState(props.start === 'link');
  const [problem, setProblem] = useState('');
  const problemId = useId();
  const pickers = { photo: useRef<HTMLInputElement>(null), file: useRef<HTMLInputElement>(null) };
  const linkButton = useRef<HTMLButtonElement>(null);
  // Opened for a photo or file, its button takes focus once it's there, a press from the system's picker, unless focus
  // has moved on from the popup itself by then.
  const startButton = useRef<HTMLButtonElement>(null);
  const started = useRef(false);
  useEffect(() => {
    if (started.current || !startButton.current) return;
    started.current = true;
    if (!document.activeElement || document.activeElement.matches('body, [role="dialog"]')) startButton.current.focus();
  }, [offered]);
  // What was added, for a screen reader, whose focus stays on the button. The last one takes the buttons away, so focus
  // goes to the line that says why.
  const [added, setAdded] = useState('');
  const limit = useRef<HTMLParagraphElement>(null);
  const atLimit = props.count >= MAX_PER_TASK;
  // Those there, and those on their way to being: another lot can be let go before the first is in.
  const tally = useRef({ count: props.count, coming: 0 });
  const was = tally.current;
  if (props.count !== was.count) tally.current = { count: props.count, coming: Math.max(0, was.coming - Math.max(0, props.count - was.count)) };
  const limitLine = `A ${props.on} can have up to ${MAX_PER_TASK} attachments.`;
  useEffect(() => {
    if (atLimit && added) limit.current?.focus();
  }, [atLimit]);
  const onAdd = async (a: NewAttachment) => {
    setAdded('');
    const done = (await props.onAdd(a)) !== false;
    if (done) setAdded(`Added ${a.name}.`);
    return done;
  };
  // Focus goes back to Add link once its fields close, so it's never left on the page behind the popup.
  const opened = useRef(false);
  useEffect(() => {
    if (!linking && opened.current) linkButton.current?.focus();
    opened.current = linking;
  }, [linking]);
  const btn = { size: 'compact' as const, className: 'attachadd' };
  const full = !!usage && usage.used >= usage.quota;
  const drawNow = useDrawNow();
  const addLink = async (a: NewAttachment) => {
    if (await onAdd(a)) setLinking(false);
    drawNow();
  };

  const unsaved = useSyncExternalStore(onUnsaved, () => unsavedOf(subject));
  const addStored = async (a: PickedFile) => {
    const done = await onAdd(a);
    drawNow();
    return done;
  };
  /**
   * One after another, each checked, and what was added said once. With several, what wasn't is named. Resolves to whether
   * all of them were.
   */
  const addAll = async (files: readonly File[], read: typeof readFile): Promise<boolean> => {
    setProblem('');
    setAdded('');
    const names: string[] = [];
    const refused: string[] = [];
    let used = usage?.used ?? 0;
    for (const file of files) {
      const room = tally.current.count + tally.current.coming < MAX_PER_TASK;
      if (room) tally.current.coming++;
      const a = room ? await read(file) : limitLine;
      const why = typeof a === 'string' ? a : usage && used + a.size > usage.quota ? storageFull(used, usage.quota) : '';
      if (typeof a === 'string' || why) {
        if (room) tally.current.coming--;
        refused.push(files.length > 1 ? `${file.name}: ${why}` : why);
        continue;
      }
      // One that couldn't be saved is held, and says so itself.
      if ((await props.onAdd(a)) === false) {
        tally.current.coming--;
        continue;
      }
      names.push(a.name);
      used += a.size;
    }
    if (names.length) setAdded(`Added ${new Intl.ListFormat('en').format(names)}.`);
    setProblem(refused.join(' '));
    drawNow();
    return names.length === files.length;
  };
  const start = (files: readonly File[], read: typeof readFile) => {
    const added = addAll(files, read);
    props.onReading?.(files[0]!.name, added);
    return added;
  };
  const choose = (read: typeof readFile) => (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) void start([file], read);
  };
  // Files let go over the window, here or before this opened, go the same way as those from Add file.
  const takeDropped = ({ files, why, done }: Dropped) => (why ? setProblem(why) : void start(files, readFile).then(done));
  const line = useRef<HTMLParagraphElement>(null);
  const { dropped, onTaken } = props;
  useFileDrop(dropped === undefined ? { on: props.on, at: line, take: offered && !atLimit && !full ? takeDropped : null } : null);
  const took = useRef<Dropped | null>(null);
  useEffect(() => {
    if (!dropped || !known || took.current === dropped) return;
    took.current = dropped;
    onTaken?.();
    if (offered) return takeDropped(dropped);
    setProblem(`Couldn't save ${dropped.files[0]?.name ?? 'it'}.`);
    dropped.done?.(false);
  }, [dropped, offered, known]);

  /** A button that opens the system's picker, and the picker's own field, which stays hidden. */
  const picker = (kind: 'photo' | 'file', label: string, accept: string, read: typeof readFile) => (
    <>
      <Button
        ref={props.start === kind ? startButton : undefined}
        {...btn}
        type="button"
        disabled={full || props.off}
        aria-describedby={problem ? problemId : undefined}
        onClick={() => pickers[kind].current?.click()}
      >
        <Icon name={kind} />
        {label}
      </Button>
      <input ref={pickers[kind]} hidden type="file" accept={accept} aria-label={label} onChange={choose(read)} />
    </>
  );

  return (
    <>
      <p ref={line} className="sr attachsaid" aria-live="polite">
        {added}
      </p>
      {problem && (
        <p className="fielderr" id={problemId} role="alert">
          {problem}
        </p>
      )}
      {unsaved.map(({ file, name, sha256, why, tries, trying }) => (
        <NotSaved
          key={`${sha256} ${tries}`}
          name={name}
          why={why}
          act={() => {
            // Focus goes on to Add link, before the line goes.
            linkButton.current?.focus();
            if (!file) return forgetUnsaved(subject, sha256);
            // It's held until it's saved.
            tryUnsaved(subject, sha256);
            void addStored(file);
          }}
          // At the limit, Try again waits for room, which the line under it says.
          again={!!file && (atLimit ? 'later' : trying ? 'now' : true)}
        />
      ))}
      {atLimit ? (
        <p ref={limit} className="small quiet" tabIndex={-1}>
          {limitLine}
        </p>
      ) : linking ? (
        <LinkForm onAdd={addLink} onCancel={() => setLinking(false)} />
      ) : (
        <>
          <div className="attachadds">
            <Button ref={linkButton} {...btn} type="button" onClick={() => setLinking(true)}>
              <Icon name="link" />
              Add link
            </Button>
            {offered && (
              <>
                {/* On iPhone the photo picker's own menu offers the camera and the library. */}
                {picker('photo', 'Add photo', 'image/*', readPhoto)}
                {/* An iPhone would ask library, camera or files first if images were offered here too. */}
                {picker('file', 'Add file', layout === 'phone' ? FILE_ACCEPT : `${FILE_ACCEPT},image/*`, readFile)}
              </>
            )}
          </div>
          {offered && usage && (
            <p className={`small quiet attachusage${full ? ' full' : ''}`}>
              {full ? (
                <>
                  {storageFull(usage.used, usage.quota)}
                  <br />
                  Removed files free their space after 30 days.
                </>
              ) : (
                `${usageLine(usage.used, usage.quota)}.`
              )}
            </p>
          )}
        </>
      )}
    </>
  );
}

export function Attachments(props: {
  /** The task they're on, or memoId, the note. */
  taskId?: string;
  memoId?: string;
  /** Told each change's exact reverse, for a caller that undoes them together, such as Process's card. */
  onWrite?(reverse: RecordWrite): void;
  /** With none yet, only the Add buttons, to sit in a row of other buttons. */
  inline?: boolean;
  /** The id of a heading the caller draws, such as a popover's, in place of its own. */
  labelledBy?: string;
  /** Opened to add one: a link's fields open at once, or Add photo or Add file takes focus. */
  start?: 'link' | 'photo' | 'file';
  /** Opened by files let go over its caller, which takes them itself (AddAttachment). */
  dropped?: Dropped | null;
  onTaken?(): void;
  /**
   * The task's name and description as saved, whose web addresses it offers as links first, one at a time, and what it
   * has answered. Taking one saves the link at once, and tells onTaken, for the name the popup is editing.
   */
  offer?: { title: string; notes: string | null | undefined; answered: readonly string[] | null | undefined; onTaken(found: FoundLink): void };
}) {
  const { taskId, memoId, onWrite, offer } = props;
  const { platform, clock } = useApp();
  const toast = useToast();
  const read = useQuery((sql) => (memoId ? memoAttachments(sql, memoId) : taskAttachments(sql, taskId ?? '')), [taskId, memoId]).data;
  const rows = read ?? [];
  // The last of a task's popup to be read, so opening one ends here.
  useDrawn('popup.open', !!read);
  const label = useId();
  const create = useMutation((w, id: string, fields: Omit<Attachment, 'id' | 'task_id' | 'memo_id'>) =>
    w.create('attachment', memoId ? { memo_id: memoId, ...fields } : { task_id: taskId ?? null, ...fields }, id),
  );
  // Its reverse, for the undo history, is the value it replaced.
  const remove = useMutation(async (w, id: string) =>
    recorded(w.sql, { writes: [{ type: 'attachment', id, fields: await w.set('attachment', id, { deleted_at: nowInstant(clock) }) }] }),
  );
  const found = useLinkOffer(offer?.title ?? '', offer?.notes, rows, offer?.answered);
  const take = useMutation(async (w, link: FoundLink, answered: string[]) => {
    const id = await w.create('attachment', { task_id: taskId ?? null, kind: 'link', name: link.name, url: link.url });
    await w.set('task', taskId ?? '', { link_offers_answered: answered });
    return id;
  });
  const answer = useMutation((w, answered: string[]) => w.set('task', taskId ?? '', { link_offers_answered: answered }));
  const section = useRef<HTMLElement>(null);
  // The link just taken, whose row takes focus as it takes the offer's place.
  const [taken, setTaken] = useState<string | null>(null);
  const takeOffer = async (link: FoundLink) => {
    const id = await take.run(link, await answerOffer(offer?.answered, link));
    if (!id) return;
    setTaken(id);
    offer?.onTaken(link);
  };
  // Focus goes on to Add link, before the line goes.
  const dismissOffer = async (link: FoundLink) => {
    section.current?.querySelector<HTMLElement>('.attachadds button')?.focus();
    await answer.run(await answerOffer(offer?.answered, link));
  };

  const subject = memoId ?? taskId ?? '';
  const add = async (a: NewAttachment) => {
    const id = newId(clock);
    let why: string | undefined;
    const made = await withFiles([id], async () => ((why = await keepBytes(platform.files, id, a)) ? undefined : create.run(id, recordOf(a))));
    if (!made) {
      // Here rather than in the popup, which may have closed by now.
      if (a.kind !== 'link') holdUnsaved(subject, a, why ?? `Couldn't save ${a.name}.`);
      return false;
    }
    if (a.kind !== 'link') forgetUnsaved(subject, a.sha256);
    onWrite?.({ type: 'attachment', id, fields: { deleted_at: nowInstant(clock) } });
    return true;
  };

  if (props.inline && rows.length === 0) return <AddAttachment count={0} on={memoId ? 'note' : 'task'} subject={subject} onAdd={add} start={props.start} dropped={props.dropped} onTaken={props.onTaken} />;
  return (
    <section ref={section} className="attachments stack8" aria-labelledby={props.labelledBy ?? label}>
      {!props.labelledBy && (
        <h3 id={label} className="attachname">
          Attachments
        </h3>
      )}
      {found && <LinkOffer found={found} onTake={() => void takeOffer(found)} onDismiss={() => void dismissOffer(found)} />}
      {rows.length > 0 && (
        <ul className="attachrows">
          {rows.map((a) => (
            <AttachmentRow
              key={a.id}
              attachment={a}
              focus={a.id === taken}
              onRemove={async () => {
                const done = await remove.run(a.id);
                if (!done) return;
                onWrite?.({ type: 'attachment', id: a.id, fields: { deleted_at: null } });
                // Named by what it's on, since an attachment has no title.
                const subject = memoId ? { type: 'memo' as const, id: memoId } : { type: 'task' as const, id: taskId ?? '' };
                toast.show(`Removed ${a.name}.`, { step: { name: 'Remove', subject, ...done }, focusUndo: true });
              }}
            />
          ))}
        </ul>
      )}
      <AddAttachment count={rows.length} on={memoId ? 'note' : 'task'} subject={subject} onAdd={add} start={props.start} dropped={props.dropped} onTaken={props.onTaken} />
    </section>
  );
}

/**
 * Attachments for a task that isn't saved yet, as in Capture: each waits here, and goes in with the task, a photo or
 * file uploading once it's saved.
 */
export function DraftAttachments(props: {
  drafts: readonly NewAttachment[];
  onChange(change: (drafts: readonly NewAttachment[]) => NewAttachment[]): void;
  /** Those of which only the name is left, as the page has loaded again since. */
  missing?: readonly KeptFile[];
  onDismiss?(file: KeptFile): void;
  on?: 'task' | 'note';
  off: boolean;
  onReading(name: string, added: Promise<boolean>): void;
  /** Files let go over what it's in, which takes them itself, open or not. */
  dropped: Dropped | null;
  onTaken(): void;
}) {
  const { layout } = useApp();
  const label = useId();
  const { drafts, onChange } = props;
  const section = useRef<HTMLElement>(null);
  // What was removed: said, and its row's button has gone, so focus goes on to Add link.
  const [removed, setRemoved] = useState('');
  useEffect(() => {
    if (removed) section.current?.querySelector<HTMLElement>('.attachadds button')?.focus();
  }, [removed, drafts.length]);
  return (
    <section ref={section} className="attachments stack8" aria-labelledby={label}>
      <h3 id={label} className="attachname">
        Attachments
      </h3>
      {drafts.length > 0 && (
        <ul className="attachrows">
          {drafts.map((a, i) => (
            <li key={i} className="attachrow">
              <span className="attachicon" aria-hidden="true">
                <Icon name={iconOf(a)} />
              </span>
              <span className="attachwhat">
                <span className="attachtitle">{a.name}</span>
                <span className="small quiet">{a.kind === 'link' ? `Link · ${linkName(a.url)}` : 'Uploads when you save'}</span>
              </span>
              <button
                className={layout === 'phone' ? 'attachremove' : 'link small'}
                type="button"
                aria-label={`Remove ${a.name}`}
                onClick={() => {
                  setRemoved(`Removed ${a.name}.`);
                  onChange((all) => all.filter((d) => d !== a));
                }}
              >
                {layout === 'phone' ? <Icon name="close" /> : 'Remove'}
              </button>
            </li>
          ))}
        </ul>
      )}
      {(props.missing ?? []).map((file) => (
        <NotSaved
          key={file.name}
          name={file.name}
          why={addAgain(file.name)}
          act={() => {
            section.current?.querySelector<HTMLElement>('.attachadds button')?.focus();
            props.onDismiss?.(file);
          }}
        />
      ))}
      <p className="sr attachsaid" aria-live="polite">
        {removed}
      </p>
      <AddAttachment
        count={drafts.length}
        on={props.on ?? 'task'}
        off={props.off}
        onReading={props.onReading}
        dropped={props.dropped}
        onTaken={props.onTaken}
        onAdd={async (a) => {
          setRemoved('');
          // To those there are now, not as it was picked: another may have been read since.
          onChange((all) => [...all, a]);
        }}
      />
    </section>
  );
}

function LinkForm(props: { onAdd(link: NewAttachment): unknown; onCancel(): void }) {
  const [url, setUrl] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const tie = useFieldError(error);
  const ids = { url: useId(), name: useId() };
  const form = useRef<HTMLDivElement>(null);
  const first = useRef<HTMLInputElement>(null);
  // Not autoFocus: the iPhone settles which fields its keyboard bar's arrows reach as a field takes focus, before the
  // page scrolls to it, and leaves out any that's covered or off the screen, as the name then was.
  useLayoutEffect(() => {
    form.current?.scrollIntoView?.({ block: 'nearest' });
    first.current?.focus();
  }, []);
  const btn = { size: 'compact' as const };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    event.stopPropagation();
    const address = url.trim();
    if (!webAddress(address)) return setError('Enter a web address, starting https:// or http://.');
    props.onAdd({ kind: 'link', url: address, name: name.trim() || linkName(address) });
  };
  return (
    // Not a form of its own, which can't sit inside the popup's: Enter adds the link rather than saving the task.
    <div
      ref={form}
      className="attachlink stack8"
      role="group"
      aria-label="Paste a link"
      onKeyDown={(event) => {
        if (event.key === 'Enter') submit(event);
      }}
    >
      <label className="popfield" htmlFor={ids.url}>
        Address
      </label>
      <input ref={first} id={ids.url} className="field" {...tie.field()} type="url" inputMode="url" maxLength={MAX_LINK} value={url} onChange={(e) => (setUrl(e.target.value), setError(''))} />
      <label className="popfield" htmlFor={ids.name}>
        Name (optional)
      </label>
      <input id={ids.name} className="field" maxLength={300} value={name} onChange={(e) => setName(e.target.value)} />
      {error && (
        <p className="fielderr" {...tie.message} role="alert">
          {error}
        </p>
      )}
      <div className="row">
        <Button {...btn} variant="primary" type="button" onClick={submit}>
          Add link
        </Button>
        <Button {...btn} type="button" onClick={props.onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

/** A row's icon: a link's, a photo's, or its kind of file. */
const iconOf = (a: Pick<Attachment, 'kind' | 'type'>): IconName => (a.kind === 'file' ? (FILE_TYPES[a.type ?? '']?.icon ?? 'file') : a.kind);

/** What a photo's or file's row says beneath its name, from this device's upload and the record. */
function storedLine(a: Attachment, state: UploadState | null, local: boolean, zone: string): { text: string; alert?: boolean } {
  if (a.uploaded_at) return { text: `${a.kind === 'photo' ? 'Photo' : (FILE_TYPES[a.type ?? '']?.label ?? 'File')} · ${formatBytes(a.size ?? 0)}` };
  switch (state?.kind) {
    case 'uploading':
      return { text: `Uploading, ${formatBytes(state.sent)} of ${formatBytes(a.size ?? 0)}` };
    case 'limit':
      return { text: `Waiting to upload, from ${formatTime(state.from, zone)}` };
    case 'full':
      return { text: 'Not uploaded: storage full', alert: true };
    case 'tooMany':
      return { text: "Couldn't upload: too many attachments.", alert: true };
    case 'refused':
      return { text: 'Not uploaded', alert: true };
    case 'changed':
      return { text: "Couldn't upload. Try adding it again.", alert: true };
    case 'lost':
      return { text: `${a.kind === 'photo' ? 'Photo' : 'File'} lost before it uploaded. Add it again.`, alert: true };
    default:
      return { text: local ? 'Waiting to upload' : 'Not uploaded yet' };
  }
}

function AttachmentRow(props: { attachment: Attachment; onRemove(): void; focus?: boolean }) {
  const { attachment: a } = props;
  const { layout, platform, sync, clock } = useApp();
  const phone = layout === 'phone';
  const files = sync?.files;
  const state = useSyncExternalStore(
    (listener) => files?.subscribe(listener) ?? (() => undefined),
    () => files?.state(a.id) ?? null,
  );
  const drawNow = useDrawNow();
  const [thumb, setThumb] = useState<string | null>(null);
  const [viewing, setViewing] = useState<string | null>(null);
  const [problem, setProblem] = useState('');
  const [local, setLocal] = useState(false);
  // One at a time, so a second press while a file is on its way doesn't open it twice.
  const [opening, setOpening] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const anchor = useRef<HTMLAnchorElement>(null);
  // A link just taken from the offer takes focus as its row appears.
  useEffect(() => {
    if (props.focus) anchor.current?.focus();
  }, [props.focus]);

  // The copy on this device, which is a photo's thumbnail.
  useEffect(() => {
    if (a.kind === 'link') return;
    let live = true;
    platform.files.get(a.id).then(
      (blob) => {
        if (!live) return;
        // Added here and not sent, with no bytes: no upload is to come, so it says so at once.
        if (!blob) return void (a.uploaded_at || files?.missing(a.id));
        setLocal(true);
        if (a.kind === 'photo') setThumb((was) => was ?? URL.createObjectURL(blob));
        drawNow();
      },
      (error: unknown) => console.error('Reading a file kept here failed', error),
    );
    return () => void (live = false);
  }, [a.id, a.kind, a.uploaded_at, files, platform.files]);
  useEffect(() => () => void (thumb && URL.revokeObjectURL(thumb)), [thumb]);

  const open = async () => {
    if (!files || opening) return;
    setProblem('');
    setOpening(true);
    try {
      const blob = await files.open(a.id);
      setLocal(true);
      if (a.kind === 'file') {
        // Given to the system under its own type and ending, never shown by the page, so nothing in it runs here.
        const type = a.type && FILE_TYPES[a.type] ? a.type : 'application/octet-stream';
        return await (platform.openFile ?? downloadFile)(fileName(a.name, type), new Blob([blob], { type }));
      }
      setViewing(URL.createObjectURL(blob));
      // Kept here now, it's the row's thumbnail too.
      setThumb((was) => was ?? URL.createObjectURL(blob));
    } catch (err) {
      const why = err instanceof OpenError ? err : new OpenError('offline');
      setProblem(
        why.reason === 'gone'
          ? 'File no longer available'
          : why.reason === 'limit'
            ? `Too many downloads this hour. Try again${why.from ? ` at ${formatTime(why.from, clock.zone())}` : ' later'}.`
            : "Couldn't open it. Check your connection.",
      );
    } finally {
      setOpening(false);
      drawNow();
    }
  };

  const line = a.kind === 'link' ? { text: `Link · ${linkName(a.url ?? '')}` } : storedLine(a, state, local, clock.zone());
  const failed = problem || (line.alert ? line.text : '');
  // A failure that comes while the row shows is said as it does. One from before the popup opened isn't.
  const [failedBefore] = useState(!!line.alert);
  const fetching = opening && !local;
  const href = webAddress(a.url);
  const uploading = state?.kind === 'uploading' && a.size ? Math.min(1, state.sent / a.size) : null;
  return (
    <li className="attachrow">
      <span className="attachicon" aria-hidden="true">
        {thumb ? <img src={thumb} alt="" /> : <Icon name={iconOf(a)} />}
      </span>
      <span className="attachwhat">
        {a.kind === 'link' ? (
          // Only to the web: a link from another app that goes anywhere else shows as text.
          href ? (
            <a ref={anchor} className="attachtitle" href={href} target="_blank" rel="noreferrer">
              {a.name}
            </a>
          ) : (
            <span className="attachtitle">{a.name}</span>
          )
        ) : (
          <button ref={opener} className="attachtitle" type="button" aria-label={`${a.kind === 'file' && !platform.openFile ? 'Download' : 'Open'} ${a.name}`} onClick={() => void open()}>
            {a.name}
          </button>
        )}
        {uploading !== null && (
          <span className="attachprogress" role="progressbar" aria-label={`Uploading ${a.name}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(uploading * 100)}>
            <span style={{ width: `${uploading * 100}%` }} />
          </span>
        )}
        {failed ? (
          <span key={failed} className="small attachalert" role={problem || !failedBefore ? 'alert' : undefined}>
            <span className="sr">{a.name}: </span>
            {failed}
          </span>
        ) : (
          <span className="small quiet">{fetching ? 'Opening…' : line.text}</span>
        )}
        <span className="sr" aria-live="polite">
          {fetching && `Opening ${a.name}`}
        </span>
      </span>
      {(state?.kind === 'full' || state?.kind === 'tooMany') && files && (
        <button className="link small" type="button" aria-label={`Retry uploading ${a.name}`} onClick={() => (opener.current?.focus(), void files.retry(a.id))}>
          Retry
        </button>
      )}
      <button className={phone ? 'attachremove' : 'link small'} type="button" aria-label={`Remove ${a.name}`} onClick={props.onRemove}>
        {phone ? <Icon name="close" /> : 'Remove'}
      </button>
      {viewing && (
        <Sheet label={a.name} className="attachview" onClose={() => (URL.revokeObjectURL(viewing), setViewing(null))}>
          <img src={viewing} alt={a.name} />
        </Sheet>
      )}
    </li>
  );
}
