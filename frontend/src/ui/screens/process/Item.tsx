// The item on Process's card, and everything the task popup can change about it, changed where it shows: the title in
// place behind its pencil, Time's slider under it, always in view so estimates get set, then a row of detail chips, one
// look whether empty or set. A web address in the title or description is offered as a link under the title, one at a
// time. A set date and what's attached each show as a chip that opens its editor; Add details
// offers the rest (the app's Menu on desktop, a sheet of plain buttons on phone). The description shows as its own
// text, links working, cut at two lines with Show all, and a pencil opens its editor. Its tags show in the Tags field,
// which Add details offers while it has none. Each saves when it's finished, through the card, which keeps the reverse
// so one Undo puts the item back as it arrived.

import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { FormEvent, ReactNode, RefObject } from 'react';
import { MAX_TITLE } from '../../../core/captureTitle';
import { nowInstant } from '../../../core/dates';
import { countLine } from '../../../core/attachments';
import { answerOffer, tidyTitle } from '../../../core/linkOffers';
import type { FoundLink } from '../../../core/linkOffers';
import { MAX_NOTES } from '../../../core/notes';
import { dayLine, dayWhen, deadlineOf, planOf } from '../../../core/schedule';
import type { RecordWrite } from '../../../core/plan';
import { taskAttachments } from '../../../core/queries';
import { tagsOf } from '../../../core/tags';
import type { TagColour } from '../../../core/tags';
import type { Fields, Task } from '../../../core/types';
import { useFileDrop } from '../../app/FileDrop';
import type { Dropped } from '../../app/FileDrop';
import { useApp, useMutation, useQuery } from '../../app/store';
import { Attachments, MAX_PER_TASK, useStorage } from '../../components/attachments/Attachments';
import { LinkOffer, useLinkOffer } from '../../components/attachments/LinkOffer';
import { Menu, nativeMenu } from '../../components/Menu';
import type { MenuChoice } from '../../components/Menu';
import { Notes } from '../../components/notes/Notes';
import { NotesField } from '../../components/notes/NotesField';
import { OneOffDateForm } from '../../components/oneoff';
import { Popover } from '../../components/Popover';
import { Sheet } from '../../components/Sheet';
import { useToast } from '../../components/Toast';
import { Button } from '../../components/ds/Button';
import { Fold } from '../../components/ds/Fold';
import { Icon } from '../../components/ds/Icon';
import { TagField } from '../../components/ds/TagField';
import { useFieldError } from '../../components/ds/Controls';
import { useTitleEdit } from '../capture/tags';
import { TitleField } from '../capture/TaskSearch';
import { WentLabel } from './Went';
import type { Went } from './Went';

/** What on the card is open to change: the Tags field opened from Add details or its key shows until the card moves on. */
export type Editing = 'title' | 'date' | 'notes' | 'tags' | null;

const number = new Intl.NumberFormat('en-US');
/** The key that saves a description, as its field takes it. */
const saveNotesKey = () => (/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘↩' : 'Ctrl ↩');

type Detail = 'date' | 'notes' | 'tags' | 'link' | 'photo' | 'file';

export function Item(props: {
  task: Task;
  phone: boolean;
  editing: Editing;
  /** Opens a field, or closes the one open with null, saying whether it saved. */
  setEditing(editing: Editing, saved?: boolean): void;
  titleRef: RefObject<HTMLElement | null>;
  dateRef: RefObject<HTMLButtonElement | null>;
  /** Add details, where focus goes when the date's chip it would go back to isn't there. */
  detailsRef: RefObject<HTMLButtonElement | null>;
  /** Whether its date came with it, rather than being set here. */
  dated: boolean;
  /** Whether its description came from a share that was cut to fit. */
  cut?: boolean;
  /** Saves fields on the item, and any tags typed in its title with them. True once saved. */
  save(fields: Fields<'task'>, tags?: readonly string[]): Promise<boolean>;
  /** Set to save what's typed in the open title, date or description, for the card to call as the item moves on. */
  pending: { current: (() => Promise<boolean>) | null };
  /** An attachment added or removed, by its exact reverse. */
  onAttachment(reverse: RecordWrite): void;
  /** Process's Undo, which puts the item back as it arrived before it steps back. */
  undo(): void;
  /** A key as aria-keyshortcuts names it, for the control it works. */
  shortcut(key: string): string;
  /** Time's slider, shown under the title. */
  slider: ReactNode;
  /** Where the item has just gone, drawn on the card as it swipes off. */
  went: Went | null;
  /** When its block is on the calendar, as hold to create leaves one, and that filing keeps it. */
  when?: string | null;
  /** Every tag on this device, with how many items have it, for the Tags field. */
  known: readonly { tag: string; n: number }[];
  colourOf(tag: string): TagColour;
  /** Its tags changed in the Tags field, to save at once. */
  onTags(tags: string[]): void;
}) {
  const { task, phone, editing, setEditing } = props;
  const { platform, clock } = useApp();
  const toast = useToast();
  const rows = useQuery((sql) => taskAttachments(sql, task.id), [task.id]).data ?? [];
  const offer = useLinkOffer(task.title, task.notes, rows, task.link_offers_answered);
  const addLink = useMutation((w, found: FoundLink) => w.create('attachment', { task_id: task.id, kind: 'link', name: found.name, url: found.url }));
  const root = useRef<HTMLDivElement>(null);
  const linksRef = useRef<HTMLButtonElement>(null);
  // Set when a link is taken, for its chip to take focus once it shows.
  const toLinks = useRef(false);
  useLayoutEffect(() => {
    if (toLinks.current && linksRef.current) {
      toLinks.current = false;
      linksRef.current.focus();
    }
  });
  const storage = useStorage();
  const [notes, setNotes] = useState('');
  // A popover or sheet open from a chip: Add details, or Attachments, opened to add a link, photo or file. Kept
  // by item, so the next card opens with none, while focus on the card stays where it was.
  const [pop, setPop] = useState<{ id: string; which: 'details' | 'links'; adding?: 'link' | 'photo' | 'file' | undefined } | null>(null);
  const open = pop?.id === task.id ? pop.which : null;
  const adding = pop?.id === task.id ? pop.adding : undefined;
  const setOpen = (which: 'details' | 'links' | null, add?: 'link' | 'photo' | 'file') => setPop(which ? { id: task.id, which, adding: add } : null);
  const detailsAt = useRef({ x: 0, y: 0 });
  // Files let go over the window open its attachments, which add them.
  const [dropped, setDropped] = useState<Dropped | null>(null);
  const { detailsRef } = props;
  const ids = { hint: useId(), came: useId(), desc: useId(), links: useId(), date: useId() };
  const plainCap = (k: string) =>
    !phone && (
      <kbd className="keycap" aria-hidden="true">
        {k}
      </kbd>
    );

  const openNotes = () => {
    setNotes(task.notes ?? '');
    setEditing('notes');
  };
  const saveNotes = async () => {
    if (await props.save({ notes: notes.trim() ? notes : null })) setEditing(null, true);
  };
  // The open title or date form sets its own once it draws, after this.
  props.pending.current = editing === 'notes' && notes !== (task.notes ?? '') ? () => props.save({ notes: notes.trim() ? notes : null }) : null;

  const when = dayWhen(task);
  const came = planOf(task) && deadlineOf(task) ? 'It came with these dates.' : 'It came with this date.';
  // A date cleared takes its chip, and the focus it may have had, with it: Add details takes it instead.
  const hadDate = useRef(!!when);
  useLayoutEffect(() => {
    const lost = !document.activeElement || document.activeElement === document.body;
    if (hadDate.current && !when && lost) detailsRef.current?.focus({ preventScroll: true });
    hadDate.current = !!when;
  });
  // Tags this app can't read, such as an encrypted space's, show nothing and are never written over.
  const readable = task.tags == null || Array.isArray(task.tags);
  const tags = tagsOf(task.tags);
  const links = rows.filter((a) => a.kind === 'link').length;
  useFileDrop({ on: 'task', at: props.detailsRef, take: storage.offered && rows.length < MAX_PER_TASK ? (d) => (setOpen('links'), setDropped(d)) : null });
  const attachedSaid = countLine(rows);

  // What Add details offers: whatever isn't set yet, and links, photos and files, which an item can have several of.
  const details: (MenuChoice & { id: Detail })[] = [
    ...(when ? [] : [{ id: 'date' as const, label: 'Date', icon: 'calendar' as const }]),
    ...(task.notes ? [] : [{ id: 'notes' as const, label: 'Description', icon: 'notes' as const }]),
    ...(readable && !tags.length ? [{ id: 'tags' as const, label: 'Tags', icon: 'tag' as const }] : []),
    { id: 'link', label: 'Link', icon: 'link' },
    ...(storage.offered
      ? [
          { id: 'photo' as const, label: 'Photo', icon: 'photo' as const },
          { id: 'file' as const, label: 'File', icon: 'file' as const },
        ]
      : []),
  ];
  const choose = (id: string) => {
    setOpen(null);
    if (id === 'date') setEditing('date');
    else if (id === 'notes') openNotes();
    else if (id === 'tags') {
      // As for a link: focus on Add details first, so the Tags sheet on phone gives it back there.
      detailsRef.current?.focus({ preventScroll: true });
      setEditing('tags');
    }
    else if (id === 'link' || id === 'photo' || id === 'file') {
      // Focus on Add details first, which the menu or sheet that's closing had, so Attachments gives it back there.
      detailsRef.current?.focus({ preventScroll: true });
      setOpen('links', id);
    }
  };
  const openDetails = (from: HTMLElement) => {
    if (!phone && platform.showMenu) {
      void platform.showMenu(nativeMenu(details)).then((id) => id && choose(id));
      return;
    }
    const r = from.getBoundingClientRect();
    detailsAt.current = { x: r.left, y: r.bottom + 4 };
    setOpen('details');
  };
  const closeDetails = () => {
    detailsRef.current?.focus({ preventScroll: true });
    setOpen(null);
  };

  // Taking an address adds the link, puts the site's name in the title in its place, and answers it, each on the card's
  // Undo. Dismissing it only answers it, and focus goes on to Time.
  const takeLink = async (found: FoundLink) => {
    const answered = await answerOffer(task.link_offers_answered, found);
    const id = await addLink.run(found);
    if (!id) return;
    props.onAttachment({ type: 'attachment', id, fields: { deleted_at: nowInstant(clock) } });
    const tidied = tidyTitle(task.title, found);
    if (!(await props.save({ link_offers_answered: answered, ...(tidied !== task.title ? { title: tidied } : {}) }))) return;
    toLinks.current = true;
    toast.show('Link added.', { undo: props.undo, ...(tidied !== task.title ? { spoken: `Name: ${tidied}.` } : {}) });
  };
  const dismissLink = async (found: FoundLink) => {
    root.current?.querySelector<HTMLElement>('input[type="range"]')?.focus();
    await props.save({ link_offers_answered: await answerOffer(task.link_offers_answered, found) });
  };
  const offerLine = offer && editing !== 'title' && <LinkOffer found={offer} onTake={() => void takeLink(offer)} onDismiss={() => void dismissLink(offer)} />;

  const chip = { size: 'compact' as const, className: 'pxchip', type: 'button' as const };
  const dateChip = when && (
    <Button
      ref={props.dateRef}
      {...chip}
      icon="calendar"
      aria-label={`Update date, ${when}`}
      aria-describedby={props.dated ? ids.came : undefined}
      aria-expanded={editing === 'date'}
      aria-controls={ids.date}
      onClick={() => setEditing(editing === 'date' ? null : 'date')}
    >
      {dayLine(task)}
    </Button>
  );
  const linksChip = rows.length > 0 && (
    <Button
      ref={linksRef}
      {...chip}
      icon={links ? 'link' : rows.some((a) => a.kind === 'photo') ? 'photo' : 'file'}
      aria-label={`Attachments, ${attachedSaid}`}
      aria-haspopup="dialog"
      aria-expanded={open === 'links'}
      onClick={() => setOpen(open === 'links' ? null : 'links')}
    >
      {attachedSaid}
    </Button>
  );
  const detailsChip = (
    <Button
      ref={detailsRef}
      {...chip}
      icon="plus"
      aria-haspopup={phone ? 'dialog' : 'menu'}
      aria-expanded={open === 'details'}
      onClick={(event) => (open === 'details' ? setOpen(null) : openDetails(event.currentTarget))}
    >
      Add details
    </Button>
  );
  const close = (
    <Button size="compact" type="button" onClick={() => setOpen(null)}>
      Close
    </Button>
  );
  const popovers = (
    <>
      {open === 'links' && (
        <Popover label="Attachments" {...(phone ? { title: <span id={ids.links}>Attachments</span> } : {})} onClose={() => setOpen(null)}>
          {!phone && (
            <div className="between attachhead">
              <h2 id={ids.links} className="strong">
                Attachments
              </h2>
              {close}
            </div>
          )}
          <Attachments taskId={task.id} onWrite={props.onAttachment} labelledBy={ids.links} start={adding} dropped={dropped} onTaken={() => setDropped(null)} />
        </Popover>
      )}
      {open === 'details' &&
        (phone ? (
          <Sheet label="Add details" onClose={() => setOpen(null)}>
            {details.map((d) => (
              <Button key={d.id} icon={d.icon} type="button" onClick={() => choose(d.id)}>
                {d.label}
              </Button>
            ))}
          </Sheet>
        ) : (
          <Menu label="Add details" entries={details} at={detailsAt.current} onChoose={choose} onClose={closeDetails} />
        ))}
    </>
  );
  // Set details first, then Add details.
  const chips = (
    <div className="pxfacts editrow">
      {dateChip}
      {linksChip}
      {detailsChip}
      {popovers}
    </div>
  );
  const dateForm = (
    <Fold open={editing === 'date'} id={ids.date} className="pxdateform stack8">
      <OneOffDateForm task={task} commit={(fields) => props.save(fields)} pending={props.pending} onClose={(saved) => setEditing(null, saved)} />
      {when && props.dated && <span className="pxdatenote">{came}</span>}
    </Fold>
  );

  const tagField = readable && (tags.length > 0 || editing === 'tags') && (
    // Its own key beside the description's: with one key between them, React left a Tags field behind on each draw.
    <TagField key={`tags ${task.id}`} tags={tags} known={props.known} colourOf={props.colourOf} phone={phone} open={editing === 'tags'} onChange={props.onTags} />
  );

  const heading = (
    <div className="pxhead">
      <h1 className="pxtitle" aria-live="polite">
        <button
          ref={props.titleRef as RefObject<HTMLButtonElement>}
          className="pxedit"
          type="button"
          aria-describedby={ids.hint}
          aria-keyshortcuts={phone ? undefined : props.shortcut('E')}
          onClick={() => setEditing('title')}
        >
          <span className={props.went?.look === 'done' ? 'done' : undefined}>{task.title}</span>
          <span className="pen" aria-hidden="true">
            <Icon name="pen" />
          </span>
        </button>
      </h1>
      {props.went && <WentLabel went={props.went} />}
      <span id={ids.hint} hidden>
        Edit title
      </span>
      {/* Read with the date chip: where its date came from. */}
      {when && props.dated && (
        <span id={ids.came} hidden>
          {came}
        </span>
      )}
    </div>
  );
  const title = editing === 'title' ? <TitleForm title={task.title} tags={readable ? tags : null} phone={phone} cap={plainCap} pending={props.pending} onSave={(title, added) => props.save({ title }, added)} onClose={(saved) => setEditing(null, saved)} /> : heading;
  const description =
    editing === 'notes' ? (
      <div className="pxnotes stack8">
        <NotesField value={notes} editing onChange={setNotes} onSubmit={() => void saveNotes()} />
        {props.cut && <p className="pxcutnote">{`The description was cut to ${number.format(MAX_NOTES)} characters.`}</p>}
        {/* A press keeps the field's focus: on phone the thumb bar, away while the keyboard is up, would come back on the
            press and move the button out from under the tap. */}
        <div className="row" onPointerDown={(event) => event.preventDefault()}>
          <Button variant="primary" size="compact" className={phone ? 'grow' : undefined} type="button" onClick={() => void saveNotes()}>
            Save
            {plainCap(saveNotesKey())}
          </Button>
          <Button size="compact" className={phone ? 'grow' : undefined} type="button" onClick={() => setEditing(null)}>
            Cancel
            {plainCap('esc')}
          </Button>
        </div>
      </div>
    ) : (
      task.notes && <Description key={task.id} id={ids.desc} text={task.notes} cut={!!props.cut} onEdit={openNotes} />
    );
  const onCalendar = props.when && (
    <p className="pxwhen">
      <Icon name="week" size={16} />
      <span>{props.when}</span>
    </p>
  );

  return (
    <div ref={root} className={phone ? 'card stack pxitem' : 'pxitem'}>
      {title}
      {offerLine}
      {props.slider}
      {onCalendar}
      {chips}
      {dateForm}
      {tagField}
      {description}
    </div>
  );
}

/** The description as its own text, its links working, cut at two lines with Show all when it runs longer, and Show less once shown. */
function Description(props: { id: string; text: string; cut: boolean; onEdit(): void }) {
  const box = useRef<HTMLDivElement>(null);
  const [all, setAll] = useState(false);
  const [long, setLong] = useState(false);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || all) return;
    const measure = () => setLong(el.scrollHeight > el.clientHeight + 1);
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [props.text, all]);
  return (
    <div className="pxdesc">
      <div className="pxdesctext">
        <div ref={box} id={props.id} className={all ? undefined : 'pxclamp'}>
          <Notes text={props.text} />
        </div>
        {/* One button that stays, so focus stays on it. */}
        {long && (
          <Button
            variant="quiet"
            size="compact"
            className="pxshowall"
            type="button"
            aria-label={all ? 'Show less of the description' : 'Show all of the description'}
            aria-expanded={all}
            aria-controls={props.id}
            onClick={() => setAll(!all)}
          >
            {all ? 'Show less' : 'Show all'}
          </Button>
        )}
        {props.cut && <p className="pxcutnote">{`The description was cut to ${number.format(MAX_NOTES)} characters.`}</p>}
      </div>
      <Button variant="quiet" size="compact" icon="pen" label="Edit description" aria-describedby={props.id} type="button" onClick={props.onEdit} />
    </div>
  );
}

/**
 * The title as a field of its own size: Enter or Save keeps it, with the tags typed in it, Esc or Cancel puts the old one
 * back. tags is the item's own, or null for ones this app can't read.
 */
function TitleForm(props: {
  title: string;
  tags: readonly string[] | null;
  phone: boolean;
  cap(key: string): ReactNode;
  pending: { current: (() => Promise<boolean>) | null };
  onSave(title: string, added: readonly string[]): Promise<boolean>;
  onClose(saved?: boolean): void;
}) {
  const { phone } = props;
  const { title, type, tags, name } = useTitleEdit(props.title, props.tags);
  const [error, setError] = useState('');
  const tie = useFieldError(error);
  const added = tags.tags.filter((tag) => !props.tags?.includes(tag));
  const changed = name !== props.title || added.length > 0;
  props.pending.current = name && changed ? () => props.onSave(name, added) : null;
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!name) return setError('Give it a title.');
    if (!changed || (await props.onSave(name, added))) props.onClose(true);
  };
  return (
    <form className="stack8 pxtitleform" aria-label="Edit title" onSubmit={save} noValidate>
      <TitleField
        wrapClassName="stack8 inflow"
        className="pxtitlefield"
        tags={tags}
        {...tie.field()}
        aria-label="Title"
        autoFocus
        // The caret at the end, to add to it.
        onFocus={(event) => event.currentTarget.setSelectionRange(title.length, title.length)}
        value={title}
        onChange={(value) => {
          type(value);
          setError('');
        }}
      />
      {error && (
        <div className="fielderr" {...tie.message} role="alert">
          {error}
        </div>
      )}
      {/* A press keeps the field's focus, as the description's does: without it the tags' list closes and moves the button. */}
      <div className="row" onPointerDown={(event) => event.preventDefault()}>
        <Button variant="primary" size="compact" className={phone ? 'grow' : undefined} type="submit">
          Save
          {props.cap('↩')}
        </Button>
        <Button size="compact" className={phone ? 'grow' : undefined} type="button" onClick={() => props.onClose()}>
          Cancel
          {props.cap('esc')}
        </Button>
        {!phone && <span className="small quiet">{`Up to ${number.format(MAX_TITLE)} characters.`}</span>}
      </div>
    </form>
  );
}
