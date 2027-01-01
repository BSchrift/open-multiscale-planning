// What a flow shows until its screen has drawn something. A flow covers the tab bar, so one whose code, data or storage never
// answers would leave somebody on an empty page: after a moment this says it's loading, and after a few seconds it offers
// the way out. It's in the app's first load, as it's there for when nothing more can be loaded.

import { useEffect, useState } from 'react';
import type { RefObject } from 'react';
import { diagnosticLog } from '../../core/diagnosticLog';
import type { LogLevel } from '../../core/diagnosticLog';
import type { Overlay } from './nav';
import { Ways } from './screenLoad';

/** Most flows draw well before this, and so never show it. */
const SOON = 400;
const LONG = 3000;

export function FlowWait({ flow, frame, close }: { flow: Overlay; frame: RefObject<HTMLElement | null>; close(): void }) {
  const [waited, setWaited] = useState(0);
  useEffect(() => {
    const from = performance.now();
    let now = 0;
    const say = (level: LogLevel, what: string) => diagnosticLog.add(level, 'flow', `${flow.area} ${what} after ${Math.round(performance.now() - from)} ms`);
    const timer = setInterval(() => {
      const ms = performance.now() - from;
      const was = now;
      // Its screen, or what it says where it couldn't open (screenLoad.tsx).
      const drew = [...frame.current!.children].find((el) => el.textContent && !el.matches('.flowwait'));
      now = drew || ms < SOON ? 0 : ms < LONG ? SOON : LONG;
      if (now > was && now === LONG) say('warn', 'still empty');
      if (drew) {
        clearInterval(timer);
        if (drew.matches('[role="alert"]')) say('error', 'failed');
        else if (was === LONG) say('info', 'drew');
      }
      setWaited(now);
    }, 200);
    return () => {
      clearInterval(timer);
      if (now === LONG) say('warn', 'left empty');
    };
  }, [flow, frame]);
  // Started afresh, the page asks for the code again, and for its storage, which one that has lost it never gets back. The
  // flow is kept with the page's place in the browser's history, which a reload keeps, and asks nothing of storage.
  const again = () => {
    history.replaceState({ ...(history.state as object | null), flow }, '');
    location.reload();
  };
  return waited ? (
    <div className="stack8 flowwait">
      <p className="row" role="status">
        <span className="spinner" aria-hidden="true" />
        Loading…
      </p>
      {waited === LONG && <Ways again={again} back={close} />}
    </div>
  ) : null;
}
