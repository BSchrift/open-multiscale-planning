import { InfoTip } from '../ds/InfoTip';

/** The ⓘ beside a project's Pause and Resume: what core/plan.ts's pauseProject and resumeProject do. */
export function PauseInfo() {
  return (
    <InfoTip label="What pausing does">
      While it's paused, planning doesn't offer its tasks, and blocks on the calendar keep their times. When you resume, its end date and open milestones move later by the days it was paused.
    </InfoTip>
  );
}
