// The popup's frame, the same for everything that opens in it: a task, a practice, a project and a planning block. A
// sheet on phone and a centred dialog on desktop. Top to bottom: its name, read as the heading, which a tap turns into
// a field to rename it, and the × that closes it; then its body, what can be done to it first and then its fields;
// then its bar, with the record's own way to go on the left, such as Delete task…, which asks in the bar's place, then
// Cancel and Save. With nothing to save or delete, as for planning, there's no bar. Focus starts on the name, so the
// phone's keyboard stays down until a field is tapped.

import { useEffect, useRef, useState } from 'react';
import type { FormEvent, MouseEvent, ReactNode, Ref } from 'react';
import { MAX_TITLE } from '../../../core/captureTitle';
import { useLargeText } from '../../app/largeText';
import { useApp } from '../../app/store';
import { LeavePopup, PopupSaves } from '../../components/blocks/BlockSection';
import { Button } from '../../components/ds/Button';
import { DeleteQuestion } from '../../components/ds/DeleteQuestion';
import { Icon } from '../../components/ds/Icon';
import { useFieldError } from '../../components/ds/Controls';
import { Sheet } from '../../components/Sheet';
import { useOneSave } from '../../components/useOneSave';
import type { TitleTags } from '../capture/tags';
import { TitleField } from '../capture/TaskSearch';

export function PopupShell(props: {
  /** The dialog's name: the title as saved. */
  label: string;
  /** The name as it's being edited. */
  name: string;
  /** Without it, the name is only the heading, as planning's is. */
  rename?(name: string): void;
  /** The tags typed in the name, for a task's, which takes them as Capture's line does. */
  tags?: TitleTags;
  /** Esc, the backdrop and the close button: with changes not saved, it stays open and says so. Returns whether it closed. */
  leave(): boolean;
  close(): void;
  /** Under the name, such as why a task is suggested. */
  top?: ReactNode;
  /** What can be done to it first, then its fields. Actions that leave the popup for the calendar reach `leave`. */
  children: ReactNode;
  error?: string;
  /** Ties the error to its field, for a body with a field of its own it can be about. */
  tie?: ReturnType<typeof useFieldError>;
  /** The record's own way to go, at the bar's left. With `what`, as for Delete task…, it asks Delete {what}? first; Drop runs at once. */
  remove?: { label: string; what?: string; busy?: boolean; run(): void };
  /** submit resolves once it's written. Pressed again before then, it's the one Save. */
  save?: { ref: Ref<HTMLButtonElement>; submit(event: FormEvent): unknown; pressed?(event: MouseEvent): void };
  /** Another class on the sheet, such as a note's. */
  className?: string;
  /** Esc and the backdrop, when they first close something open inside, as a note's Belongs to search. Else `leave`. */
  onClose?(): void;
  /** In the sheet before the form, such as a note's Belongs to search on phone, with `hideForm` while it shows. */
  before?: ReactNode;
  hideForm?: boolean;
  /** Out of sight while a dialog it opened takes its place, such as a project's close dialog. */
  hidden?: boolean;
}) {
  const { layout } = useApp();
  const phone = layout === 'phone';
  // At the accessibility sizes on phone the whole popup scrolls, its name and bar with the body (task.css).
  const big = useLargeText() && phone;
  // With no name yet, as a new note's, it opens on the field for one.
  const [renaming, setRenaming] = useState(!props.name);
  // A blank name is the one error about the name; the others are about the dates.
  const own = useFieldError(props.error);
  const tie = props.tie ?? own;
  const head = useRef<HTMLHeadingElement>(null);
  const [asking, setAsking] = useState(false);
  const removeRef = useRef<HTMLButtonElement>(null);
  const keep = () => {
    setAsking(false);
    requestAnimationFrame(() => removeRef.current?.focus());
  };

  // What's wrong is said at the end of the fields, which may be out of sight, as when it's swiped down by its top.
  const wrong = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Returns nothing: in Chromium this scroll returns a promise, which React would take for the effect's clean-up.
    wrong.current?.scrollIntoView?.({ block: 'nearest' });
  }, [props.error]);
  // After the dialog takes focus, which its own effect does first.
  useEffect(() => head.current?.focus(), []);

  const submit = useOneSave((event) => props.save?.submit(event));
  return (
    <Sheet popup label={props.label} className={`taskpop${props.className ? ` ${props.className}` : ''}${big ? ' big' : ''}`} hidden={props.hidden ?? false} ownTop onClose={asking ? keep : (props.onClose ?? props.leave)}>
      {props.before}
      <form className="taskpopform" onSubmit={submit} noValidate hidden={props.hideForm}>
        <div className="taskpoptop">
          {phone && <div className="taskpopgrab" aria-hidden="true" />}
          <div className="taskpophead">
            {renaming && props.rename ? (
              props.tags ? (
                <TitleField wrapClassName="taskpopnamefield stack8" tags={props.tags} {...tie.field(!props.name.trim() || props.tags.nameless)} aria-label="Name" autoFocus value={props.name} onChange={props.rename} />
              ) : (
                <input className="field taskpopnamefield" {...tie.field(!props.name.trim())} aria-label="Name" placeholder="Name" autoFocus maxLength={MAX_TITLE} value={props.name} onChange={(event) => props.rename!(event.target.value)} />
              )
            ) : (
              <h2 ref={head} tabIndex={-1}>
                {props.rename ? (
                  <button className="taskpopname" type="button" aria-label={`Rename ${props.name}`} onClick={() => setRenaming(true)}>
                    <span>{props.name}</span>
                    <span className="pen" aria-hidden="true">
                      <Icon name="pen" />
                    </span>
                  </button>
                ) : (
                  props.name
                )}
              </h2>
            )}
            <Button variant="icon" size="compact" icon="close" label="Close" type="button" onClick={props.leave} />
          </div>
          {props.top}
        </div>
        <div className="taskpopbody">
          <LeavePopup.Provider value={props.leave}>
            <PopupSaves.Provider value={!!props.save}>{props.children}</PopupSaves.Provider>
          </LeavePopup.Provider>
          {props.error && (
            <div ref={wrong} className="fielderr" {...tie.message} role="alert">
              {props.error}
            </div>
          )}
        </div>
        {(props.remove || props.save) && (
          <div className="taskpopbar">
            {props.remove && !asking && (
              <button ref={removeRef} className="link taskpopdelete" type="button" onClick={props.remove.what ? () => setAsking(true) : props.remove.run}>
                {props.remove.label}
              </button>
            )}
            {props.remove?.what && asking ? (
              <DeleteQuestion what={props.remove.what} busy={props.remove.busy} onYes={props.remove.run} onCancel={keep} />
            ) : (
              props.save && (
                <>
                  <Button type="button" onClick={props.close}>
                    Cancel
                  </Button>
                  <Button ref={props.save.ref} variant="primary" type="submit" onClick={props.save.pressed}>
                    Save
                  </Button>
                </>
              )
            )}
          </div>
        )}
      </form>
    </Sheet>
  );
}
