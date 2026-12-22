// A calendar's zoom levels, Today's and Week's on desktop: four sizes for its hours, each a multiple of the usual hour.
// Today, Week and planning's Schedule step share one hour, 40px at rest and 48px while blocks are being moved, so a
// block is the same height wherever it's drawn. CalendarZoom.tsx has the buttons that step them; these are apart from
// it because the week grid, which uses them, loads with the app's first screen.

/** An hour's height at the first zoom, at rest: tokens.css's --hour-rest (tokens.test.ts keeps them the same). */
export const HOUR_REST = 40;
/** An hour's height at the first zoom while blocks are being moved, as on the Schedule step: --hour-edit. */
export const HOUR_EDIT = 48;

/** The steps, from the usual hour, the furthest out, to 3.2 times it: at rest 40, 64, 96 and 128px. */
export const ZOOM = [1, 1.6, 2.4, 3.2];

/** An hour's height at a level, to a whole pixel, so the hour lines stay sharp. */
export const hourHeight = (usual: number, zoom: number) => Math.round(usual * zoom);

/** Hours between labels: every other hour until an hour is drawn 48px tall. */
export const hourLabelStep = (hour: number) => (hour < 48 ? 2 : 1);
