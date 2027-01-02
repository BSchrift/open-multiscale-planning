// Files dragged over the window and let go anywhere in it, which go to what's open and has attachments: a note's popup, a
// task's, Capture, or Process's card, the one opened last. While they're over it, that one has an outline and says so. With
// nothing to add to they're refused, as the browser would otherwise open them in place of the app.
//
// Text being dragged is left to the fields it goes between, and so is a link over one. What's dragged from the page itself,
// such as a picture already on it, is never added again.

import { useEffect, useRef, useState } from 'react';
import type { CSSProperties, RefObject } from 'react';
import { Icon } from '../components/ds/Icon';

/** What was let go: files, or why what came isn't one. */
export interface Dropped {
  files: readonly File[];
  why?: string;
  /** Told whether all of them were added, by what takes them once it's open. */
  done?(added: boolean): void;
}
/** The same, to hand on to what opens to take it, and a promise of whether all were added, for what waits meanwhile. */
export function handOn(dropped: Dropped): { dropped: Dropped; added?: Promise<boolean> } {
  if (!dropped.files.length) return { dropped };
  let done = (_: boolean) => {};
  const added = new Promise<boolean>((resolve) => (done = resolve));
  return { dropped: { ...dropped, done }, added };
}
interface DropTarget {
  on: 'task' | 'note';
  /** Anything in the popup they're added to. */
  at: RefObject<Element | null>;
  /** Null while it can't, as with no room: then they're refused, rather than go to what's behind it. */
  take: ((dropped: Dropped) => void) | null;
}

const targets: { current: DropTarget }[] = [];

/** Takes files let go over the window while it's open, in place of any opened before it. Null where its caller does. */
export function useFileDrop(target: DropTarget | null): void {
  const latest = useRef(target);
  latest.current = target;
  const takes = !!target;
  useEffect(() => {
    if (!takes) return;
    const here = { get current() { return latest.current!; } };
    targets.push(here);
    return () => void targets.splice(targets.indexOf(here), 1);
  }, [takes]);
}

const box = ({ at }: DropTarget) => at.current?.closest('[role="dialog"]') ?? at.current;
/** Screens stay mounted out of sight, so the last that shows. */
const target = () => targets.map((t) => t.current).findLast((t) => t && (box(t)?.checkVisibility?.() ?? !!box(t)));

const inField = (event: DragEvent) => event.target instanceof Element && !!event.target.closest('input, textarea, [contenteditable]');

export function FileDrop() {
  const [over, setOver] = useState<{ on: DropTarget['on']; left: number; top: number; width: number; height: number } | null>(null);
  useEffect(() => {
    // Begun on the page itself.
    let ours = false;
    let leaving: ReturnType<typeof setTimeout> | undefined;
    /** What's carried that isn't the page's business: files, or a link or picture, which a field takes as text. */
    const carries = ({ dataTransfer }: DragEvent, field: boolean) => {
      const types = dataTransfer?.types ?? [];
      return types.includes('Files') ? 'files' : types.includes('text/uri-list') && !field ? 'link' : null;
    };
    const onOver = (event: DragEvent) => {
      const what = carries(event, inField(event));
      if (!what || !event.dataTransfer) return;
      event.preventDefault();
      clearTimeout(leaving);
      // Said again several times a second, moving or not, so one given up with Esc is over once it stops, whatever else is said.
      leaving = setTimeout(() => setOver(null), 1000);
      const top = ours ? undefined : target();
      const to = top?.take ? top : undefined;
      event.dataTransfer.dropEffect = to ? 'copy' : 'none';
      if (!to || what === 'link') return setOver(null);
      const { left, top: y, width, height } = box(to)!.getBoundingClientRect();
      const next = { on: to.on, left, top: y, width, height };
      // The same while it's held over the same place, so it's drawn once.
      setOver((was) => (JSON.stringify(was) === JSON.stringify(next) ? was : next));
    };
    // Safari says it has left the window at each element it crosses, so it has once nothing more comes.
    const onLeave = (event: DragEvent) => {
      if (event.relatedTarget) return;
      clearTimeout(leaving);
      leaving = setTimeout(() => setOver(null), 100);
    };
    const onDrop = (event: DragEvent) => {
      // From a web page, only a picture's address may come, which the app doesn't fetch, nor types into a field.
      const picture = !ours && !!event.dataTransfer?.types.includes('text/uri-list') && /<img\b/i.test(event.dataTransfer.getData('text/html'));
      const what = carries(event, inField(event) && !picture);
      const mine = ours;
      ours = false;
      clearTimeout(leaving);
      setOver(null);
      if (!what || !event.dataTransfer) return;
      event.preventDefault();
      const take = mine ? null : target()?.take;
      const files = [...event.dataTransfer.files];
      if (files.length) take?.({ files });
      else if (what === 'files' || picture) take?.({ files: [], why: "That photo couldn't be read. Try another." });
    };
    const onStart = () => void (ours = true);
    // Not said where what was dragged has gone, but the pointer moves only once no drag is under way.
    const onEnd = () => void (ours = false);
    // Before any field has them, which would open or type them.
    const listeners = [['dragenter', onOver], ['dragover', onOver], ['dragleave', onLeave], ['drop', onDrop], ['dragstart', onStart], ['dragend', onEnd]] as const;
    for (const [name, listener] of listeners) window.addEventListener(name, listener, true);
    window.addEventListener('pointermove', onEnd, true);
    return () => {
      clearTimeout(leaving);
      for (const [name, listener] of listeners) window.removeEventListener(name, listener, true);
      window.removeEventListener('pointermove', onEnd, true);
    };
  }, []);
  // Only for who's dragging, whose screen reader isn't what's dragging it: what's added is said as it is.
  if (!over) return null;
  const { on, left, top, width, height } = over;
  return (
    <div className="filedrop" style={{ left, top, width, height, '--top': `${top}px` } as CSSProperties} aria-hidden="true">
      <span>
        <Icon name="file" />
        Add to this {on}
      </span>
    </div>
  );
}
