// The window's title: the screen in front, or a flow's step, then the app: 'Today – Multiscale'. The Mac's window menu, a
// browser tab and a screen reader read it, so it changes with every screen. The one set last wins, so a flow's step stands
// in front of its flow and an overlay in front of its page, and as it goes the one behind it is back.

import { useEffect } from 'react';

const APP = 'Multiscale';
const names: { name: string }[] = [];
const show = () => (document.title = [...names.slice(-1).map((n) => n.name), APP].join(' – '));

/** Names the window for as long as the component is drawn. */
export function useTitle(name: string | null): void {
  useEffect(() => {
    if (!name) return;
    const mine = { name };
    names.push(mine);
    show();
    return () => {
      names.splice(names.indexOf(mine), 1);
      show();
    };
  }, [name]);
}
