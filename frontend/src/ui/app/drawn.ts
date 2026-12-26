// The stop of a screen's nav KPI (docs/performance.md): the screen shown with its data, at the frame that draws it. And
// the mark of a tab drawn with its data, which the iPhone's UI tests wait for.

import { useContext, useEffect } from 'react';
import { perf } from '../../core/perf';
import { PaneShown } from './nav';

/**
 * Ends the KPI each time the screen is shown with its data. Panes stay mounted, so that's on showing as well as on loading.
 * With `data`, also each time that changes, for a KPI that ends with a change drawn, such as a planning step's. Hidden, a
 * press still waiting is dropped, as one on the tab already open leaves: it would time the next showing.
 */
export function useDrawn(name: string, ready: boolean, data?: unknown): void {
  const shown = useContext(PaneShown) ?? true;
  useEffect(() => {
    if (!shown) perf.cancel(name);
    else if (ready) perf.stopAfterPaint(name);
  }, [name, shown, ready, data]);
}

/**
 * Drawn, `<tab>:drawn`, a mark the debug build passes on to XCUITest (BridgeViewController.swift), which waits for it
 * before it reads the tab: iOS 26's tree can keep a page it read before it drew. Made each time the tab shows with its
 * data drawn, since a pane shown again is drawn afresh, and again with each new `data`, such as Today's after an answer
 * from a notification. Cleared first, so the page holds one. Unlike the nav KPIs, it comes on launch and with no tap.
 */
export function useDrawnMark(tab: string, ready: boolean, data?: unknown): void {
  const shown = useContext(PaneShown) ?? true;
  useEffect(() => {
    if (!shown || !ready) return;
    performance.clearMarks(`${tab}:drawn`);
    performance.mark(`${tab}:drawn`);
  }, [tab, shown, ready, data]);
}
