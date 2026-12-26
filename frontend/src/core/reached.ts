// The five milestones that say whether new people get going, reported as they happen: that one did, never what was
// planned, sorted or written (docs/performance.md, "Milestones and screens"). Each is a User Timing mark, which
// telemetry watches for while reports are on. Only what someone does here makes one: a sync that brings the same change
// from another device doesn't, and Undo takes nothing back.

export const MILESTONES = ['app.setup.finished', 'app.task.first', 'app.week.planned', 'app.inbox.emptied', 'app.stretch.planned'] as const;
export type Milestone = (typeof MILESTONES)[number];

export function reached(milestone: Milestone): void {
  performance.mark(milestone);
}
