// A row of buttons with one primary: Cancel before Save as the platforms put them, side by side; at the large text sizes
// they stack full width with the primary first. The order is the DOM's, never CSS order or a reversed flex, so focus and
// reading order match the screen.

import { useLargeText } from '../../app/largeText';
import type { ReactNode } from 'react';

export function ActionBar(props: { primary: ReactNode; children?: ReactNode; className?: string; dock?: boolean }) {
  const large = useLargeText();
  return (
    <div className={`btnrow${props.className ? ` ${props.className}` : ''}`} data-dock={props.dock || undefined}>
      {large && props.primary}
      {props.children}
      {!large && props.primary}
    </div>
  );
}
