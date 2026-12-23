// The top of a page that shows a day or a week at a time (Done, Analytics): its name, with what acts on the whole page at
// that row's end, then the line under it that says which day or week, between the arrows that change it.

import type { ComponentPropsWithoutRef, ReactNode } from 'react';
import './pagetop.css';

export function PageTop(props: { title: string; heading?: ComponentPropsWithoutRef<'h1'>; end?: ReactNode; children?: ReactNode; className?: string }) {
  return (
    <div className={`pagetop${props.className ? ` ${props.className}` : ''}`}>
      <div className="between">
        <h1 {...props.heading}>{props.title}</h1>
        {props.end}
      </div>
      <div className="pagemeta">{props.children}</div>
    </div>
  );
}

/** The day, week or stretch on view. Said when it changes, since focus stays on the arrow that changed it. */
export function PageWhen(props: { children: string }) {
  return (
    <span className="pagewhen" role="status">
      {props.children}
    </span>
  );
}
