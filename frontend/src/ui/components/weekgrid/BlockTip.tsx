// The app's tooltip on a calendar's block (ds Tooltip): its full name, its time and what's off about it, for when its box
// cuts them. The block's own name already says them, so a screen reader hears nothing more.

import { cloneElement } from 'react';
import type { ReactElement } from 'react';
import { useTooltip } from '../ds/Tooltip';

type Handlers = Record<string, unknown>;

/** Wraps a block: its own presses, keys and focus keep working under the tooltip's. */
export function BlockTip(props: { text: string | undefined; children: ReactElement<object> }) {
  const { on, tip } = useTooltip(props.text);
  const own = props.children.props as Handlers;
  const both = Object.fromEntries(
    Object.entries(on as Handlers).map(([name, tips]) => [
      name,
      (event: unknown) => {
        (tips as (e: unknown) => void)(event);
        (own[name] as ((e: unknown) => void) | undefined)?.(event);
      },
    ]),
  );
  return (
    <>
      {cloneElement(props.children, both)}
      {tip}
    </>
  );
}
