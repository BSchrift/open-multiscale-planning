// What's shown until a flow or an overlay has drawn something. A flow covers the tab bar, and a page may put itself out of
// reach behind an overlay, so one whose code, data or storage never answers would leave somebody stuck: after a moment this
// says it's loading, and after a few seconds it offers another go and the way out. It's in the app's first load, as it's
// there for when nothing more can be loaded.

import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { diagnosticLog } from '../../core/diagnosticLog';
import type { LogLevel } from '../../core/diagnosticLog';
import { tourAgain } from '../tour/needed';
import { startAgain } from './again';
import { useOptionalNav, useOverlay } from './nav';
import type { AreaId } from './registry';
import { askAgain, Ways } from './screenLoad';
import { useApp } from './store';

/** Most draw well before this, and so never show it. */
const SOON = 400;
export const LONG = 3000;
const DREW = -1;

/** Beside what a flow draws, in the same box. Or `over`, an overlay's, there only while the overlay's code isn't. */
export function FlowWait({ area, over, back, redraw }: { area: AreaId; over: boolean; back: (() => void) | undefined; redraw(): void }) {
  const [waited, setWaited] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const nav = useOptionalNav();
  const overlay = useOverlay();
  const { platform } = useApp();
  useEffect(() => {
    const frame = box.current!.parentElement!;
    let now = 0;
    let from = 0;
    let timer = 0;
    const say = (level: LogLevel, what: string) => diagnosticLog.add(level, 'flow', `${area} ${what} after ${Math.round(performance.now() - from)} ms`);
    // Gone before the screen is seen beside it, and drawn whatever has become of React's own way of drawing later.
    const show = (next: number) => flushSync(() => setWaited((now = next)));
    const wait = () => {
      from = performance.now();
      timer = window.setTimeout(() => {
        show(SOON);
        timer = window.setTimeout(() => {
          show(LONG);
          say('warn', 'still empty');
        }, LONG - SOON);
      }, SOON);
    };
    const look = (show: (next: number) => void) => {
      const drew = [...frame.children].find((el) => el.textContent && !el.matches('.flowwait'));
      // What it says where it couldn't open (screenLoad.tsx), from where it may be tried again, and wait again.
      const failed = drew?.matches('[role="alert"]');
      if (drew && now !== DREW) {
        clearTimeout(timer);
        if (failed) say('error', 'failed');
        else if (now === LONG) say('info', 'drew');
        show(DREW);
      } else if (!drew && now === DREW) {
        show(0);
        wait();
      }
      if (drew && !failed) seen.disconnect();
    };
    const seen = new MutationObserver(() => look(show));
    wait();
    if (!over) {
      seen.observe(frame, { childList: true, subtree: true });
      look((next) => setWaited((now = next)));
    }
    return () => {
      clearTimeout(timer);
      seen.disconnect();
      // Left, or an overlay's code came.
      if (now === LONG) say('info', 'over');
    };
  }, [area, over]);
  if (waited === DREW) return null;
  // Started afresh, the page asks for the code again, and for its storage, which one that has lost it never gets back. The
  // Mac app doesn't let its page do that, so there it's drawn again in place.
  const again = () => {
    if (platform.kind !== 'electron') return startAgain({ route: nav?.route, flow: nav?.flow, overlay, tour: tourAgain() });
    askAgain();
    redraw();
  };
  const says = waited === LONG ? 'Still loading…' : waited ? 'Loading…' : '';
  return (
    <div ref={box} className="flowwait">
      {/* There before it says anything, or a screen reader may not read it. */}
      <p className="sr" role="status">
        {says}
      </p>
      {says && (
        <div className="stack8">
          <p className="row" aria-hidden="true">
            <span className="spinner" />
            {says}
          </p>
          {waited === LONG && <Ways again={again} back={back} />}
        </div>
      )}
    </div>
  );
}
