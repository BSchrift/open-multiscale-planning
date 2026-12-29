// A short message at the bottom of the screen, with Undo when a change can be reversed. And a green check over the page,
// as Process closes on a clear Inbox, which holds a moment then quickly fades; a toast shown with it waits for it.
//
//   const toast = useToast();
//   toast.show({ did: 'Moved', name: title, rest: 'to Wed 10am' }, { undo: () => restore() });
//   toast.show({ couldnt: 'save your change' });
//   toast.show('Moved Renew passport to Wed 10am.', { step: { name: 'Move', subject: { type: 'task', id }, ...recorded } });
//   toast.check('Inbox clear', '12 items processed', true, INBOX_CHECK);
//   toast.undo(); // Cmd+Z
//   toast.next(); // 'Move': what Cmd+Z would undo, for the Mac's Edit › Undo

import { createContext, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { toastLine } from '../../core/toastWords';
import type { ToastLine } from '../../core/toastWords';
import { TOAST_UNDO_MS, undoMessage, useUndoHistory } from '../app/undoHistory';
import type { UndoStep } from '../app/undoHistory';
import { useAppIfAny } from '../app/store';
import { Button } from './ds/Button';
import { DoneCheck } from './ds/DoneCheck';

const PLAIN_MS = 3500;
/** What keeps Esc for itself while it's open. Not desktop's corner prompt, which has Esc only with focus inside it. */
const OPEN = '[role=dialog]:not(.prompt), [role=menu], [role=listbox]';
/** Inputs that take no typing. */
const UNTYPED = new Set(['checkbox', 'radio', 'range', 'button', 'submit', 'reset', 'color', 'file', 'image']);

/** Whether focus is where typing goes, which has its own undo and Esc: a text field or area, a select, or anything editable. */
export function typing(el: Element | null): boolean {
  if (el instanceof HTMLInputElement) return !UNTYPED.has(el.type);
  return el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement || (el instanceof HTMLElement && el.isContentEditable);
}
/** The check draws in half a second and starts to go 1.2s after it shows, fading over --dur-medium, or at once with less motion. */
const CHECK_MS = 1200;
const FADE_MS = 200;
/** How long Undo, given focus by the change it undoes, ignores keys: a second press of the key that saved, from habit. */
const KEY_GUARD_MS = 500;
/** How soon after a toast a page showing is the change's own doing, such as a flow it finished closing. */
const SAME_MS = 1000;

/** A change for the undo history. Its words are the toast's message unless given. */
export type ToastStep = Omit<UndoStep, 'words'> & { words?: string };
declare global {
  interface Window {
    /**
     * Set by the iPhone app's debug build for an XCUITest that taps a toast's Undo or reads the green check
     * (BridgeViewController.swift): on CI's Simulator, finding and tapping it has taken longer than a toast stays. Every
     * toast, and the check, then stays until a tap.
     */
    multiscaleToastsStay?: boolean;
  }
}

interface ToastBase {
  /** Shows an Undo button that runs this and dismisses the toast. Only for an undo that changes the screen alone. */
  undo?: () => void | Promise<unknown>;
  /** Records the change in the undo history, and shows an Undo button that undoes it from there. */
  step?: ToastStep;
  /** Moves focus to Undo, for when the control that made the change has gone. */
  focusUndo?: boolean;
  /** Said after the message but not shown, such as what the change leaves free. */
  spoken?: string;
  /**
   * Stays until the next action, such as a tap, or Esc, rather than going after a few seconds: for a change made out of
   * sight. A toast with Undo for a change made from the keyboard always does.
   */
  stay?: boolean;
}

/**
 * An action other than Undo, such as Connect, only on a toast that stays, so nobody has to be quick to reach it. It needs
 * a lasting way to the same thing as well, which designRules.ts lists.
 */
export interface ToastAction {
  label: string;
  run(): void;
}
type ToastOptions = ToastBase & ({ action?: never } | { action: ToastAction; stay: true; undo?: never; step?: never });

interface ToastApi {
  /**
   * One sentence: a ToastLine, which builds it, or the words themselves. One that says Couldn't stays until the next
   * action, and takes no action of its own.
   */
  show(message: string | ToastLine, options?: ToastOptions): void;
  /**
   * The green check, with what it says: a title, and under it a count, green when all is done, or a quieter line. With
   * an anchor, a selector for the page's own check, it's placed so its check lands on that one, when the page has it.
   */
  check(title: string, detail: string, done: boolean, anchor?: string): void;
  /** Cmd+Z: the toast's Undo while it shows one, else the newest change in the undo history, saying what it undid. */
  undo(): void;
  /** The name of the change Cmd+Z would undo; '' for a toast's Undo that isn't in the undo history, null for nothing. */
  next(): string | null;
  /** Calls back when what Cmd+Z would undo may have changed. Returns what stops it. */
  watch(listener: () => void): () => void;
}

const ToastContext = createContext<ToastApi | null>(null);

/**
 * Listens for taps that begin while it listens, and calls back as each finishes, on its click. Not the click that ends a
 * press begun before, such as the drag whose drop showed a toast, nor one from Enter or Space, which comes with no press:
 * keys never put a toast away, but for Esc on one that stays. Returns what stops it.
 */
export function onTaps(tap: (target: Element) => void): () => void {
  let pressed = false;
  const down = () => void (pressed = true);
  const click = (event: MouseEvent) => {
    if (pressed) tap(event.target as Element);
    pressed = false;
  };
  document.addEventListener('pointerdown', down, true);
  document.addEventListener('click', click, true);
  return () => {
    document.removeEventListener('pointerdown', down, true);
    document.removeEventListener('click', click, true);
  };
}

export function useToast(): ToastApi {
  const toast = useContext(ToastContext);
  if (!toast) throw new Error('useToast needs a ToastProvider');
  return toast;
}

/** What a toast's message goes to, already in words. */
export type Say = (message: string, options?: ToastOptions) => void;

/** The app's toast, or one whose messages go to `say` instead, such as a phone flow's own, which the app's toast sits under. */
export function useToastOr(say?: Say): ToastApi {
  const toast = useToast();
  return useMemo(() => (say ? { ...toast, show: (words, options) => say(typeof words === 'string' ? words : toastLine(words).shown, options) } : toast), [toast, say]);
}

interface Current extends ToastBase {
  /** Held for a screen reader, until another page shows. */
  heard?: boolean;
  message: string;
  /** The message in full words, where the shown one is short: "30 minutes" for "30m". */
  said?: string;
  action?: ToastAction;
  key: number;
  /** Its step's name, when its Undo is the undo history's. */
  name?: string;
}

interface Check {
  title: string;
  detail: string;
  done: boolean;
  anchor?: string;
  /** Fading out, by itself or put away sooner. */
  leaving: boolean;
}

export function ToastProvider(props: { children: ReactNode }) {
  const [current, setCurrent] = useState<Current | null>(null);
  const [check, setCheck] = useState<Check | null>(null);
  // Focus or the mouse on the toast holds it open, so Undo can't vanish while someone is reaching for it.
  const [held, setHeld] = useState({ focus: false, hover: false });
  const counter = useRef(0);
  const cameFrom = useRef<HTMLElement | null>(null);
  const toastEl = useRef<HTMLDivElement>(null);
  const undoEl = useRef<HTMLButtonElement>(null);
  const focusedAt = useRef(0);
  const messageId = useId();
  const cardEl = useRef<HTMLDivElement>(null);
  const history = useUndoHistory();
  const platform = useAppIfAny()?.platform;
  // The toast showing, for Cmd+Z: not one waiting for the check.
  const shown = useRef<Current | null>(null);
  shown.current = check ? null : current;
  const watchers = useRef(new Set<() => void>());
  // Whether the last action came from the keyboard: a key, or a click with no press, as Enter, a screen reader or a switch
  // makes one. A toast's Undo then stays until the next action, since 5 seconds is too short to reach it (WCAG 2.2.1).
  const fromKeys = useRef(false);
  useEffect(() => {
    let pressed = false;
    const key = () => void (fromKeys.current = true);
    const down = () => {
      pressed = true;
      fromKeys.current = false;
    };
    const click = () => {
      if (!pressed) fromKeys.current = true;
      pressed = false;
    };
    document.addEventListener('keydown', key, true);
    document.addEventListener('pointerdown', down, true);
    document.addEventListener('click', click, true);
    return () => {
      document.removeEventListener('keydown', key, true);
      document.removeEventListener('pointerdown', down, true);
      document.removeEventListener('click', click, true);
    };
  }, []);

  const api = useMemo<ToastApi>(() => {
    const show: ToastApi['show'] = (words, { step, ...options }: ToastBase & { action?: ToastAction } = {}) => {
      const line = typeof words === 'string' ? { shown: words, said: words } : toastLine(words);
      const message = line.shown;
      if (typeof words !== 'string' && 'couldnt' in words) options.stay = true;
      let name: string | undefined;
      if (step && history) {
        name = step.name;
        history.push({ ...step, words: step.words ?? message });
        // Its change is the newest step, so this is the same as Cmd+Z while it shows.
        options.undo = async () => {
          const outcome = await history.undo({ showing: true });
          if (outcome.kind !== 'done') show(undoMessage(outcome));
        };
      }
      const heard = (options.undo || options.action) && !!platform?.screenReader?.();
      if ((options.undo && fromKeys.current) || heard) options.stay = true;
      setCurrent({ ...options, ...(heard ? { heard } : {}), ...(name ? { name } : {}), ...(line.said !== message ? { said: line.said } : {}), message, key: ++counter.current });
    };
    return {
      show,
      check: (title, detail, done, anchor) => setCheck({ title, detail, done, anchor, leaving: false }),
      undo: () => {
        const undo = shown.current?.undo;
        if (undo) {
          void undo();
          setCurrent(null);
        } else if (history) void history.undo().then((outcome) => show(undoMessage(outcome)));
      },
      next: () => {
        const toast = shown.current;
        if (toast?.undo) return toast.name ?? '';
        return history?.next().undo ?? null;
      },
      watch: (listener) => {
        watchers.current.add(listener);
        return () => void watchers.current.delete(listener);
      },
    };
  }, [history, platform]);
  // What Cmd+Z would undo changes with the history and with the toast showing.
  useEffect(() => {
    const tell = () => watchers.current.forEach((listener) => listener());
    tell();
    return history?.subscribe(tell);
  }, [history, current, !!check]);

  // The check holds, then fades. A tap on it or Esc puts it away sooner, and goes no further; it never takes focus.
  const leave = () => setCheck((c) => (c && !c.leaving ? { ...c, leaving: true } : c));
  useEffect(() => {
    if (!check) return;
    if (check.leaving) {
      const less = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      const timer = setTimeout(() => setCheck(null), less ? 0 : FADE_MS);
      return () => clearTimeout(timer);
    }
    // In the iPhone tests that ask, it stays until a tap too: its 1.4 seconds have gone before XCUITest's first look.
    const timer = window.multiscaleToastsStay ? undefined : setTimeout(leave, CHECK_MS);
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      leave();
    };
    document.addEventListener('keydown', onKey, true);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [check]);

  // Over the page's own check, when it has one in view, so the card's lands on it and fades onto it; else centred. The
  // page may draw it a moment after Process has closed, as its list catches up, and settle a frame after that, as with
  // less motion every change is a transition of a hundredth of a millisecond, so it's looked for as the page changes.
  useLayoutEffect(() => {
    const card = cardEl.current;
    const anchor = check?.anchor;
    if (!card || !anchor) return;
    const place = () => {
      const target = [...document.querySelectorAll(anchor)].find((el) => el.getClientRects().length);
      const veil = card.offsetParent;
      if (!target || !veil) return card.style.removeProperty('--land');
      // From where the card is laid out in the veil, untouched by its pop-in's scale or by being moved already, and its
      // check's offset from its centre, unscaled, so a second look puts it in the same place.
      const c = card.getBoundingClientRect();
      const m = card.querySelector('.doneck')!.getBoundingClientRect();
      const t = target.getBoundingClientRect();
      const v = veil.getBoundingClientRect();
      const scale = card.offsetWidth ? c.width / card.offsetWidth : 1;
      const x = v.left + card.offsetLeft + card.offsetWidth / 2 + (m.left + m.width / 2 - (c.left + c.width / 2)) / scale;
      const y = v.top + card.offsetTop + card.offsetHeight / 2 + (m.top + m.height / 2 - (c.top + c.height / 2)) / scale;
      card.style.setProperty('--land', `${t.left + t.width / 2 - x}px ${t.top + t.height / 2 - y}px`);
    };
    place();
    const watch = new MutationObserver(place);
    watch.observe(document.body, { childList: true, subtree: true });
    window.addEventListener('resize', place);
    document.addEventListener('transitionend', place, true);
    return () => {
      watch.disconnect();
      window.removeEventListener('resize', place);
      document.removeEventListener('transitionend', place, true);
    };
  }, [check]);

  useEffect(() => {
    // A toast waiting for the check isn't showing yet, so nothing puts it away.
    if (!current || check) return;
    // A tap on the message or anywhere else puts it away; only Undo keeps it for its own click. Once the tap finishes,
    // on its click: on phone the toast holds space above the bottom bar, and put away as the finger went down, the page
    // moved under it, so the release pressed whatever had moved there.
    return onTaps((target) => {
      if (!target.closest?.('.toastact')) setCurrent(null);
    });
  }, [current, !!check]);

  // One held for a screen reader goes once another page shows, as what it says is behind. Its own change can show one too,
  // as finishing a flow does, in the same moment.
  const heard = !!current?.heard && !check;
  useEffect(() => {
    if (!heard) return;
    const from = Date.now();
    const page = new MutationObserver(() => Date.now() - from > SAME_MS && setCurrent(null));
    page.observe(document.documentElement, { attributes: true, attributeFilter: ['data-page'] });
    return () => page.disconnect();
  }, [current, heard]);

  // Esc puts away a toast that stays, once nothing else has taken it: an open dialog, menu or list, or a text field, keeps
  // Esc for itself, and so does anything that moves focus or changes the page as Esc goes down, such as an inline form
  // it closes. That's read once the page has drawn what the key did. Focus on Undo goes back to where it came from.
  const staying = !!current?.stay && !check;
  useEffect(() => {
    const toast = toastEl.current;
    if (!staying || !toast) return;
    let press: { event: KeyboardEvent; focus: Element | null; changes: MutationObserver } | null = null;
    const stop = () => {
      press?.changes.disconnect();
      press = null;
    };
    const pressed = (event: KeyboardEvent) => {
      stop();
      const focus = document.activeElement;
      if (event.key !== 'Escape' || (!toast.contains(focus) && (typing(focus) || document.querySelector(OPEN)))) return;
      const changes = new MutationObserver(() => {});
      changes.observe(document.body, { childList: true, subtree: true });
      press = { event, focus, changes };
    };
    // Last, as the key reaches the window: not when something on the way stopped it.
    const reached = (event: KeyboardEvent) => {
      const p = press;
      if (p?.event !== event) return;
      queueMicrotask(() => {
        const changed = p.changes.takeRecords().some((record) => !toast.contains(record.target));
        if (press === p) stop();
        if (event.defaultPrevented || changed || document.activeElement !== p.focus) return;
        if (toast.contains(p.focus) && cameFrom.current?.isConnected) cameFrom.current.focus();
        setCurrent(null);
      });
    };
    window.addEventListener('keydown', pressed, true);
    window.addEventListener('keydown', reached);
    return () => {
      stop();
      window.removeEventListener('keydown', pressed, true);
      window.removeEventListener('keydown', reached);
    };
  }, [staying]);

  // A toast that takes another's place is the same element with a new message, so the mouse resting on it and focus on
  // its Undo go on holding it. Focus is read afresh with each message, since a focused Undo that goes, or the toast
  // going, sends no blur; and the mouse is let go with the toast, which sends no leave.
  const showing = !!current && !check;
  useLayoutEffect(() => {
    if (!showing) {
      setHeld((h) => (h.focus || h.hover ? { focus: false, hover: false } : h));
      return;
    }
    if (current.focusUndo) {
      undoEl.current?.focus();
      focusedAt.current = Date.now();
    }
    const focus = !!toastEl.current?.contains(document.activeElement);
    setHeld((h) => (h.focus === focus ? h : { ...h, focus }));
  }, [current, showing]);

  // The browser's own pointerenter and pointerleave, not React's. React makes its enter from a pointerout on what the
  // mouse was over before, and when a change took that away, as Week takes away the card or button just pressed, the
  // browser sends none: the mouse reaches the toast and React says nothing. WebKit reports a finger as a pointer that
  // never leaves, so only a mouse holds it. Listening from before the toast is painted, for a mouse already where it shows.
  useLayoutEffect(() => {
    const el = toastEl.current;
    if (!showing || !el) return;
    const hover = (on: boolean) => (event: PointerEvent) => event.pointerType === 'mouse' && setHeld((h) => (h.hover === on ? h : { ...h, hover: on }));
    const enter = hover(true);
    const leave = hover(false);
    el.addEventListener('pointerenter', enter);
    el.addEventListener('pointerleave', leave);
    return () => {
      el.removeEventListener('pointerenter', enter);
      el.removeEventListener('pointerleave', leave);
    };
  }, [showing]);

  // Above a bar docked at the foot of the screen, marked data-dock, such as Process's buttons or a flow's Continue, never
  // over it, whatever its height at the text size in use. Only a bar in view counts: not one under a flow opened over it.
  useLayoutEffect(() => {
    const el = toastEl.current;
    if (!showing || !el) return;
    const docks = [...document.querySelectorAll<HTMLElement>('[data-dock]')];
    const place = () => {
      const tops = docks.flatMap((dock) => {
        const r = dock.getBoundingClientRect();
        const hit = r.height ? document.elementFromPoint?.(r.left + r.width / 2, r.top + r.height / 2) : null;
        return hit && (dock.contains(hit) || el.contains(hit)) ? [r.top] : [];
      });
      if (tops.length) el.style.setProperty('--dock', `${window.innerHeight - Math.min(...tops)}px`);
      el.toggleAttribute('data-docked', tops.length > 0);
    };
    place();
    const watch = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place);
    docks.forEach((dock) => watch?.observe(dock));
    window.addEventListener('resize', place);
    return () => {
      watch?.disconnect();
      window.removeEventListener('resize', place);
    };
  }, [current, showing]);

  const paused = held.focus || held.hover;
  useEffect(() => {
    if (!current || paused || check || current.stay || window.multiscaleToastsStay) return;
    const timer = setTimeout(() => setCurrent(null), current.undo ? TOAST_UNDO_MS : PLAIN_MS);
    return () => clearTimeout(timer);
  }, [current, paused, !!check]);

  return (
    <ToastContext.Provider value={api}>
      {props.children}
      {/* The live region stays mounted so screen readers announce what appears inside it. data-live keeps it out of
          what an open sheet makes inert, so its Undo stays in reach. */}
      <div role="status" aria-live="polite" data-live="">
        {check && (
          // The tap that puts it away lands on it, so nothing under it is pressed, and keeps focus where it was.
          <div className={`clearveil${check.leaving ? ' leaving' : ''}`} onMouseDown={(event) => event.preventDefault()} onClick={leave}>
            <div ref={cardEl} className="clearcard">
              <DoneCheck />
              <p className="cleartitle">{check.title}</p>
              <p className={check.done ? 'clearcount' : 'clearmore'}>{check.detail}</p>
            </div>
          </div>
        )}
        {current && !check && (
          <div
            ref={toastEl}
            className={current.undo || current.action ? 'toast withaction' : 'toast'}
            onFocus={() => setHeld((h) => ({ ...h, focus: true }))}
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget)) setHeld((h) => ({ ...h, focus: false }));
            }}
          >
            {/* A new element for each message, so screen readers announce it even when it repeats the last. */}
            <span key={current.key} id={messageId}>
              {current.said ? (
                <>
                  <span aria-hidden="true">{current.message}</span>
                  <span className="sr">{current.said}</span>
                </>
              ) : (
                current.message
              )}
              {current.spoken && <span className="sr">{`${/[.!?]$/.test(current.message) ? '' : '.'} ${current.spoken}`}</span>}
            </span>
            {current.undo && (
              <button
                className="toastact"
                type="button"
                ref={undoEl}
                // Given focus by the change, it reads what it undoes, as the polite message can go unheard under focus.
                {...(current.focusUndo ? { 'aria-describedby': messageId } : {})}
                // Reached by Tab from a dialog's last control, Tab goes back there, either way. Not for desktop's corner
                // prompt, which doesn't keep Tab in.
                onFocus={(e) => void (cameFrom.current = e.relatedTarget as HTMLElement | null)}
                onKeyDown={(e) => {
                  // An Enter held down to save repeats onto Undo once focus moves there, which would undo the save.
                  if (e.key === 'Enter' && e.repeat) return e.preventDefault();
                  // Held, it has its Close after Undo.
                  if (current.heard && !e.shiftKey) return;
                  if (e.key !== 'Tab' || !cameFrom.current?.isConnected || !cameFrom.current.closest('[role=dialog]:not(.prompt)')) return;
                  e.preventDefault();
                  cameFrom.current.focus();
                }}
                onClick={(e) => {
                  // A click from a key, Enter or Space, just after focus was moved here, is the key that saved pressed
                  // again; a pointer's click always counts.
                  if (current.focusUndo && e.detail === 0 && Date.now() - focusedAt.current < KEY_GUARD_MS) return;
                  void current.undo?.();
                  setCurrent(null);
                }}
              >
                Undo
              </button>
            )}
            {current.action && (
              <button
                className="toastact"
                type="button"
                onClick={() => {
                  current.action!.run();
                  setCurrent(null);
                }}
              >
                {current.action.label}
              </button>
            )}
            {current.heard && (
              <Button
                variant="icon"
                icon="close"
                label="Close message"
                type="button"
                className="toastclose"
                onKeyDown={(e) => {
                  if (e.key !== 'Tab' || e.shiftKey || !cameFrom.current?.isConnected || !cameFrom.current.closest('[role=dialog]:not(.prompt)')) return;
                  e.preventDefault();
                  cameFrom.current.focus();
                }}
                onClick={() => {
                  if (cameFrom.current?.isConnected) cameFrom.current.focus();
                  setCurrent(null);
                }}
              />
            )}
          </div>
        )}
      </div>
    </ToastContext.Provider>
  );
}
