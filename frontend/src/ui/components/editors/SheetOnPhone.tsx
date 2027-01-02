import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import './editors.css';
import { useApp } from '../../app/store';
import { Sheet } from '../Sheet';
import type { Heading } from '../Sheet';
import { giveBack } from '../giveBack';

/**
 * An add form: in place on desktop, a sheet on phone. Either way, closing gives focus back to what opened it. On desktop
 * only a `title` is drawn, as in a Popover.
 */
export function SheetOnPhone(props: Partial<Heading> & { label: string; onClose(): void; children: ReactNode }) {
  const { layout } = useApp();
  if (layout === 'phone') {
    return (
      <Sheet {...props} tall>
        {props.children}
      </Sheet>
    );
  }
  return (
    <InPlace onClose={props.onClose}>
      {props.title && (
        <div>
          <h2>{props.title}</h2>
          {props.under}
        </div>
      )}
      {props.children}
    </InPlace>
  );
}

function InPlace(props: { onClose(): void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  // Read while rendering, before the form's autoFocus field takes focus.
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  useEffect(() => {
    const element = ref.current;
    return () => {
      // Only once the form has gone (StrictMode also runs this on mount), and only if focus went with it.
      const active = document.activeElement;
      if (!element?.isConnected && (!active || active === document.body)) giveBack(opener);
    };
  }, [opener]);
  return (
    <div ref={ref} className="panel stack8 inlineform" onKeyDown={(event) => event.key === 'Escape' && props.onClose()}>
      {props.children}
    </div>
  );
}
