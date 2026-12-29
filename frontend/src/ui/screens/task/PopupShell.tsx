// The popup's frame, the same for everything that opens in it: a task, a practice and a planning block. A sheet on
// phone and a centred dialog on desktop. Top to bottom: its name, read as the heading, which a tap turns into a field to
// rename it; then its body, what can be done to it first and then its fields; then its bar, with the record's own way to
// go on the left, such as Delete task, then Cancel and Save. With nothing to save, as for planning, the bar has Close
// alone. Focus starts on the name, so the phone's keyboard stays down until a field is tapped.
//
// What's wrong shows where it can be seen: a blank name under the name, which Save goes back to, and anything else over
// the buttons, in the bar that stays put. At the phone's accessibility sizes the popup takes the whole height, its name
// scrolls with its body, and the bar keeps Save over Cancel, with the record's own way to go at the body's end.

import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent, ReactNode, Ref } from 'react';
import { MAX_TITLE } from '../../../core/captureTitle';
import { useLargeText } from '../../app/largeText';
import { useApp } from '../../app/store';
import { HoldPopupSave, LeavePopup, PopupSaves } from '../../components/blocks/BlockSection';
import { UNSAVED } from '../../components/editors/useLeave';
import { ActionBar } from '../../components/ds/ActionBar';
import { Button } from '../../components/ds/Button';
import { Icon } from '../../components/ds/Icon';
import { useFieldError } from '../../components/ds/Controls';
import { Sheet } from '../../components/Sheet';
import { dragToClose } from '../../components/dragToClose';

export function PopupShell(props: {
  /** The dialog's name: the title as saved. */
  label: string;
  /** The name as it's being edited. */
  name: string;
  /** Without it, the name is only the heading, as planning's is. */
  rename?(name: string): void;
  /** Esc, the backdrop and the close button: with changes not saved, it stays open and says so. Returns whether it closed. */
  leave(): boolean;
  close(): void;
  /** Under the name, such as why a task is suggested. */
  top?: ReactNode;
  /** What can be done to it first, then its fields. Actions that leave the popup for the calendar reach `leave`. */
  children: ReactNode;
  error?: string;
  /** The record's own way to go, at the bar's left, such as Delete task. */
  remove?: { label: string; run(): void };
  save?: { ref: Ref<HTMLButtonElement>; submit(event: FormEvent): void };
  /** Another class on the sheet, such as a note's. */
  className?: string;
  /** Esc and the backdrop, when they first close something open inside, as a note's Belongs to search. Else `leave`. */
  onClose?(): void;
  /** In the sheet before the form, such as a note's Belongs to search on phone, with `hideForm` while it shows. */
  before?: ReactNode;
  hideForm?: boolean;
}) {
  const { layout } = useApp();
  const phone = layout === 'phone';
  // At the accessibility sizes on phone the popup is as tall as the screen, and its name scrolls with the body (task.css).
  const big = useLargeText() && phone;
  const [renaming, setRenaming] = useState(false);
  // A step inside, such as Add link's fields, holds the popup's one filled button while it's open, and Save steps down.
  const [held, setHeld] = useState(false);
  // A blank name is the one error about the name, said under it; anything else is said over the buttons.
  const nameless = !!props.error && props.error !== UNSAVED && !!props.rename && !props.name.trim();
  const tie = useFieldError(nameless && props.error);
  const saidId = useId();
  const head = useRef<HTMLHeadingElement>(null);
  const nameField = useRef<HTMLInputElement>(null);

  // After the dialog takes focus, which its own effect does first.
  useEffect(() => head.current?.focus(), []);

  const submit = (event: FormEvent) => {
    if (!props.save) return event.preventDefault();
    if (props.rename && !props.name.trim()) nameField.current?.focus();
    props.save.submit(event);
  };
  const remove = props.remove && (
    <Button variant="destructive" className="taskpopdelete" type="button" onClick={props.remove.run}>
      {props.remove.label}
    </Button>
  );
  const named = (
    <>
      <div className="taskpophead">
        {renaming && props.rename ? (
          <input
            ref={nameField}
            className="field taskpopnamefield"
            {...tie.field()}
            aria-label="Name"
            autoFocus
            maxLength={MAX_TITLE}
            value={props.name}
            onChange={(event) => props.rename!(event.target.value)}
          />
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
        {!phone && (
          <button className="taskpopclose" type="button" aria-label="Close" onClick={props.leave}>
            <Icon name="close" />
          </button>
        )}
      </div>
      {nameless && (
        <div className="fielderr" {...tie.message} role="alert">
          <Icon name="warning" size="text" />
          {props.error}
        </div>
      )}
      {props.top}
    </>
  );
  return (
    <Sheet label={props.label} ownTop className={`taskpop${props.className ? ` ${props.className}` : ''}${big ? ' big' : ''}`} onClose={props.onClose ?? props.leave}>
      {props.before}
      <form className="taskpopform" onSubmit={submit} noValidate hidden={props.hideForm}>
        <div className="taskpoptop">
          {phone && (
            <div className="taskpopdrag" onPointerDown={(event) => dragToClose(event, props.onClose ?? props.leave)}>
              <div className="taskpopgrab" aria-hidden="true" />
            </div>
          )}
          {!big && named}
        </div>
        <div className="taskpopbody">
          {big && <div className="taskpopbighead">{named}</div>}
          <LeavePopup.Provider value={props.leave}>
            <PopupSaves.Provider value={!!props.save}>
              <HoldPopupSave.Provider value={setHeld}>{props.children}</HoldPopupSave.Provider>
            </PopupSaves.Provider>
          </LeavePopup.Provider>
          {big && remove && <div>{remove}</div>}
        </div>
        <div className="taskpopbar">
          {props.error && !nameless && (
            <p id={saidId} className="fielderr" role="alert">
              <Icon name="warning" size="text" />
              {props.error}
            </p>
          )}
          <div className="taskpopbtns">
            {!big && remove}
            {props.save ? (
              <ActionBar
                primary={
                  <Button ref={props.save.ref} variant={held ? 'secondary' : 'primary'} type="submit" aria-describedby={props.error && !nameless ? saidId : undefined}>
                    Save
                  </Button>
                }
              >
                <Button type="button" onClick={props.close}>
                  Cancel
                </Button>
              </ActionBar>
            ) : (
              <Button className="taskpopclosebar" type="button" onClick={props.close}>
                Close
              </Button>
            )}
          </div>
        </div>
      </form>
    </Sheet>
  );
}
