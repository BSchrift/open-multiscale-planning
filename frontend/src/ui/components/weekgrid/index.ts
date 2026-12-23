// The desktop week grid with drag and resize, shared by Week and the planning Schedule step, and dragging to and from To schedule.
// Its columns for blocks at the same time are shared with the phone's days and Today's calendar.
export { finishedCount, placedBlocks, slotRange, WeekGrid } from './WeekGrid';
export { dayName } from '../blocks/describe';
export type { GridBlock, GridGhost, PlacedBlock } from './WeekGrid';
export { clearLane, DRAG_PX, dragCard, GRAB_PX, HOLD_MS, holdToDrag, overLane, SLOP_PX, swallowClick } from './drop';
export { BLOCK_MIN_PX, columnStyle, dayLayout, drawnHeight, MORE_INSET, MORE_PX, overlapGroups, overlapNote, overlapsText, shownColumns, useWidth } from './columns';
export type { OverlapGroup } from './columns';
