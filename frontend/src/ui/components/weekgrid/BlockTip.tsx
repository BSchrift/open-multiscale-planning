// The app's tooltip on a calendar's block (ds Tooltip): its full name, its time and what's off about it, for when its box
// cuts them. The block's own name already says them, so a screen reader hears nothing more.

import { cloneElement } from 'react';
import type { ReactElement } from 'react';
import { useTooltip } from '../ds/Tooltip';

type Handlers = Record<string, unknown>;

/** Whether the tooltip adds anything: one of its parts isn't on the block, or something on it is cut. */
function adds(el: Element, text: string): boolean {
  if (text.split(/, |\. /).some((part) => !el.textContent?.includes(part))) return true;
  return [el, ...el.querySelectorAll('*')].some((e) => e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1);
}

/** Wraps a block: its own presses, keys and focus keep working under the tooltip's. */
export function BlockTip(props: { text: string | undefined; children: ReactElement<object> }) {
  const { on, tip } = useTooltip(props.text);
  const own = props.children.props as Handlers;
  const both = Object.fromEntries(
    Object.entries(on as Handlers).map(([name, tips]) => [
      name,
      (event: { currentTarget: Element }) => {
        const opens = name === 'onPointerEnter' || name === 'onFocus';
        if (!opens || adds(event.currentTarget, props.text!)) (tips as (e: unknown) => void)(event);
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
