// What's typed in Capture and not yet saved, kept on this device until it's saved or cancelled, so the next Capture opens
// with it. On the Mac the capture panel is a Capture too, with a name and nothing else, so a name alone goes between the
// two: what the panel left opens in the app's Capture, and the other way round.

import { useEffect, useRef } from 'react';
import type { FoundLink } from '../../../core/linkOffers';
import { useApp, useStickyState } from '../../app/store';

export interface Kept {
  text: string;
  notes: string;
  where: string;
  milestone: string;
  links: { found: FoundLink; taken?: { was: string; now: string } }[];
}

export const useKept = () => useStickyState<Kept | null>('captureDraft', null);

/**
 * Passes a name kept here to the Mac panel, and takes one left there. With details, links or Capture itself open, the
 * draft here is more than a name, so the panel starts empty and what's typed there stays its own.
 */
export function useKeptOnPanel(capturing: boolean): void {
  const panel = useApp().platform.capturePanel;
  const [kept, setKept] = useKept();
  const more = capturing || !!(kept && (kept.notes || kept.where || kept.links.length));
  const name = more ? '' : (kept?.text ?? '');
  useEffect(() => panel?.keep(name), [panel, name]);
  const busy = useRef(more);
  busy.current = more;
  useEffect(() => panel?.onKept((text) => !busy.current && setKept(text.trim() ? { text, notes: '', where: '', milestone: '', links: [] } : null)), [panel, setKept]);
}
