// A phone sheet's own line for what was just done in it, with Undo, in place of the app's toast: iOS reads nothing outside
// an open sheet, so there a toast over it goes unheard, and its Undo can't be reached. The line stays at the sheet's foot
// until the next change. On desktop, whose panels aren't sheets, the toast says it.
//
//   <SheetSays>            around the sheet and what changes things in it
//     <Sheet …>…<Said /></Sheet>
//
// Around a whole screen, whose sheet is one part of it, on says whether that sheet is open.

import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useOverlay } from '../app/nav';
import { useApp } from '../app/store';
import { Button } from './ds/Button';
import { ToastHere, useToast } from './Toast';
import type { Say } from './Toast';

interface Line {
  message: string;
  key: number;
  undo: (() => void | Promise<unknown>) | undefined;
}

const SaidContext = createContext<{ line: Line | null; clear(): void }>({ line: null, clear: () => undefined });

export function SheetSays(props: { on?: boolean; children: ReactNode }) {
  const { on = true } = props;
  const { layout } = useApp();
  const says = layout === 'phone' && on;
  const toast = useToast();
  const [line, setLine] = useState<Line | null>(null);
  const key = useRef(0);
  const here = useMemo(() => {
    const show: Say = (message, options = {}) => setLine({ message, key: ++key.current, undo: toast.undoOf(message, options, show) });
    return { ...toast, show };
  }, [toast]);
  // A popup opened over the sheet says what it did in the app's toast. As it closes the sheet says that instead, before
  // the toast is painted.
  const over = useOverlay();
  const was = useRef(over);
  useLayoutEffect(() => {
    const said = says && was.current && !over ? toast.take() : null;
    was.current = over;
    if (said) here.show(said.message, said.undo ? { undo: said.undo } : {});
  }, [over, says, toast, here]);
  // Closed, its line is over, not the next one's first.
  useEffect(() => {
    if (!on) setLine(null);
  }, [on]);
  const said = useMemo(() => ({ line, clear: () => setLine(null) }), [line]);
  return (
    <ToastHere value={says ? here : toast}>
      <SaidContext.Provider value={said}>{props.children}</SaidContext.Provider>
    </ToastHere>
  );
}

export function Said() {
  const { line, clear } = useContext(SaidContext);
  return (
    // It's here before anything is said, so what appears in it is announced.
    <div className="sheetsaid" role="status">
      {line && (
        <>
          {/* A new element for each message, so one that repeats the last is announced too. */}
          <span key={line.key}>{line.message}</span>
          {line.undo && (
            <Button
              variant="quiet"
              size="compact"
              type="button"
              onClick={() => {
                clear();
                void line.undo!();
              }}
            >
              Undo
            </Button>
          )}
        </>
      )}
    </div>
  );
}
