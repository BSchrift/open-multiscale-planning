// A row of buttons with at most one primary. Side by side it runs quiet, secondary, then primary, so Cancel comes before
// Save as the platforms put them; at the large text sizes, and wherever its words don't fit its container on one line, it
// stacks one to a line at full width with the primary first. The order is the DOM's in both, never CSS order or a
// reversed flex, so focus and reading order match the screen.

import type { ReactNode } from 'react';
import { useStacked } from './useStacked';

export function ActionBar(props: { primary: ReactNode; children?: ReactNode; className?: string; dock?: boolean }) {
  const [row, stacked] = useStacked();
  return (
    <div ref={row} className={`btnrow actionbar${stacked ? ' stacked' : ''}${props.className ? ` ${props.className}` : ''}`} data-dock={props.dock || undefined}>
      {stacked && props.primary}
      {props.children}
      {!stacked && props.primary}
    </div>
  );
}
