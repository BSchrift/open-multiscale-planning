// A calendar's Zoom out and Zoom in, Today's and Week's on desktop, through the levels in zoom.ts. The screen keeps the
// level in its own state, which lasts while the app is open, since a tab's pane stays mounted.

import { Button } from './ds/Button';
import { ZOOM } from './zoom';

/** The two buttons, beside the calendar and never over it. From between steps, as a pinch leaves it, each goes to the next step its way. */
export function ZoomButtons(props: { zoom: number; onZoom(zoom: number): void }) {
  const { zoom, onZoom } = props;
  // Page chrome: the chrome icon button, with no box around the pair.
  return (
    <div className="zoomgroup" role="group" aria-label="Calendar zoom">
      <Button variant="chrome" icon="zoom-out" label="Zoom out" title="Zoom out" type="button" disabled={zoom <= ZOOM[0]!} onClick={() => onZoom([...ZOOM].reverse().find((z) => z < zoom) ?? zoom)} />
      <Button variant="chrome" icon="zoom-in" label="Zoom in" title="Zoom in" type="button" disabled={zoom >= ZOOM[ZOOM.length - 1]!} onClick={() => onZoom(ZOOM.find((z) => z > zoom) ?? zoom)} />
    </div>
  );
}
