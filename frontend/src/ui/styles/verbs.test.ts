import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { retired, sourceOffences, swiftOffences } from './verbs';
import type { Offence } from './verbs';

const said = (found: Offence[]) => found.map((o) => `${o.rule}: ${o.text}`);

describe('the retired verbs', () => {
  it('are found whole, with their inflections', () => {
    for (const text of ['Finish project', 'Finished', 'Cancel finishing', 'Show 3 completed', 'Already done', 'Mark met', 'Not met',
      'Cancelled', 'Discontinue practice', 'Archive', 'No, archive it', 'Take off calendar', 'Take out of this week',
      'Took 4 sessions off the calendar.', 'Keep in plan', 'Keep Renew passport in the plan', 'Move date', 'Change end date',
      'Done moved to Dec 20.', 'Delete/done', 'Kitchen renovation restored.']) {
      expect(retired('ui/screens/x.tsx', text), text).toBe(true);
    }
  });

  it("leave the glossary's own words alone", () => {
    for (const text of ['Mark done', 'Mark project done', 'Done', 'Mark not done', 'Drop', 'Dropped', 'Archived', 'Delete…',
      'Remove from calendar', 'Remove from this week', 'Restored Kitchen renovation.', 'Update date', 'Update end date',
      'Add to this week', 'Skip for now', 'Metric', 'Meeting', 'Cancel']) {
      expect(retired('ui/screens/x.tsx', text), text).toBe(false);
    }
  });

  it('allow Finish only for planning a week or a stretch', () => {
    expect(retired('ui/screens/planning/Flow.tsx', 'Finish')).toBe(false);
    expect(retired('ui/screens/plan/Flow.tsx', 'Finish plan')).toBe(false);
    expect(retired('ui/screens/today/Phone.tsx', 'Finish planning next week')).toBe(false);
    expect(retired('ui/screens/planning/pick/PastEnd.tsx', 'Finish project')).toBe(true);
    expect(retired('ui/screens/goals/GoalsPage.tsx', 'Finish')).toBe(true);
  });
});

describe('the source check', () => {
  it('reads labels, names, titles, toasts and the strings the app works out', () => {
    const tsx = `export const A = () => <div title="Move date">
      <Button aria-label={\`Finish project: \${title}\`}>Finish project</Button>
      <Button onClick={() => toast.show(\`\${name} restored.\`)}>Restore</Button>
      <p>Nothing finished yet today</p>
    </div>;
    const pill = (s: string) => (s === 'finished' ? 'Finished' : 'Dropped');`;
    expect(said(sourceOffences('ui/screens/a.tsx', tsx))).toEqual([
      'retired: Move date',
      'retired: Finish project',
      'retired: Finish project: …',
      'retired: … restored.',
      'retired: Nothing finished yet today',
      'retired: Finished',
    ]);
  });

  it('skip what is never shown: classes, keys, types, imports, logs, errors and SQL', () => {
    const ts = `import { finished } from './Finished';
    type S = 'finished' | 'cancelled';
    const a = { finished: 1 };
    if (status === 'Finished') console.log('Finished early');
    throw new Error('A repeating task finishes through schedule.tick');
    db.all("SELECT id FROM time_block WHERE cancelled IS NOT 1");`;
    expect(sourceOffences('core/a.ts', ts)).toEqual([]);
    expect(sourceOffences('ui/a.tsx', '<div className="tk finished" data-state="Finished" />')).toEqual([]);
  });

  it("report a control's screen-reader name that doesn't start with the words it shows", () => {
    const tsx = `<>
      <Button aria-label={\`Keep \${t.title} in the plan\`}>Add to this week</Button>
      <Button aria-label={\`Mark project done: \${title}\`}>Mark project done</Button>
      <Button aria-label={\`Add task to \${goal}\`}>+ Task</Button>
      <section aria-label="Planning"><h2>This week</h2></section>
    </>`;
    expect(sourceOffences('ui/a.tsx', tsx)).toEqual([
      { file: 'ui/a.tsx', line: 2, rule: 'name', text: 'Keep … in the plan (shows Add to this week)' },
      { file: 'ui/a.tsx', line: 2, rule: 'retired', text: 'Keep … in the plan' },
    ]);
  });

  it("reads a widget's strings", () => {
    const swift = `// "Finished" in a comment is fine
      Text("Mark done")
      .accessibilityLabel("\\(entry.title), finished")`;
    expect(swiftOffences('Widget.swift', swift)).toEqual([{ file: 'Widget.swift', line: 3, rule: 'retired', text: '…, finished' }]);
  });
});

// What the app said when the glossary was approved. Each PR that applies it deletes its lines here, until none are left.
const KNOWN = new Set([
  'src/core/plan.ts retired: Took … out of this plan….',
  'src/core/plan.ts retired: Cancelled ….',
  'src/core/plan.ts retired: Marked … not met.',
  'src/core/plan.ts retired: Done moved to ….',
  'src/core/reminders.ts retired: Did you finish …?',
  'src/core/setTimes.ts retired: Took … off the calendar.',
  "src/core/setTimes.ts retired: Took … off … …. It's in To schedule.",
  'src/core/setTimes.ts retired: Took … practice … off the calendar.',
  'src/core/status.ts retired: Finished',
  'src/core/status.ts retired: Cancel …, … off the project',
  'src/core/status.ts retired: Move date',
  'src/core/tasks.ts retired: Finished',
  'src/ui/components/ShowCompleted.tsx retired: Hide completed',
  'src/ui/components/ShowCompleted.tsx retired: Show … completed',
  'src/ui/components/ShowCompleted.tsx retired: Completed ….',
  'src/ui/components/blocks/BlockPrompts.tsx retired: Block finished',
  'src/ui/components/blocks/BlockSection.tsx retired: Take off calendar',
  'src/ui/components/blocks/MissedSheet.tsx retired: …: finished….',
  "src/ui/components/blocks/useBlockActions.ts retired: Took … off … …. It's in To schedule.",
  "src/ui/components/blocks/useBlockActions.ts retired: Took … off the calendar. It's in ….",
  'src/ui/components/blocks/useBlockCommands.ts retired: Took … off the calendar.',
  'src/ui/components/blocks/useBlockCommands.ts retired: Back to To schedule',
  'src/ui/components/editors/CloseProject.tsx retired: Change end date to …',
  'src/ui/components/editors/CloseProject.tsx retired: Change end date',
  'src/ui/components/editors/CloseProject.tsx retired: Finish this project?',
  'src/ui/components/editors/CloseProject.tsx retired: Yes, finish',
  'src/ui/components/editors/CloseProject.tsx retired: Cancel finishing',
  'src/ui/components/editors/CloseProject.tsx retired: Finished',
  'src/ui/components/editors/CloseProject.tsx retired: Finished. Open tasks cancelled.',
  'src/ui/components/editors/CloseProject.tsx retired: Finish…',
  'src/ui/components/editors/CloseProject.tsx retired: Finishing cancels the … left.',
  'src/ui/components/editors/MilestoneEditor.tsx retired: Mark met',
  'src/ui/components/editors/MilestoneEditor.tsx retired: Not met',
  'src/ui/components/editors/OverdueFix.tsx retired: Move date',
  'src/ui/components/editors/PracticeEditor.tsx retired: Discontinued …. Its history stays.',
  'src/ui/components/editors/PracticeEditor.tsx retired: Discontinue practice',
  'src/ui/components/inbox/SelectBar.tsx retired: Keep them',
  'src/ui/components/inbox/SelectBar.tsx retired: Delete/done',
  'src/ui/components/oneoff/OneOffDates.tsx retired: Change date',
  'src/ui/components/planning/BothRow.tsx name: Start planning now (shows Start now)',
  'src/ui/components/planning/BothRow.tsx name: Schedule planning for … (shows Schedule for …)',
  'src/ui/components/planning/PlanningRow.tsx name: Schedule planning for … (shows Schedule for …)',
  'src/ui/components/planning/PlanningTimes.tsx name: Start planning now (shows Now, until … Start)',
  'src/ui/components/planning/StretchRow.tsx name: Start planning now (shows Start now)',
  'src/ui/components/planning/StretchRow.tsx name: Schedule planning for … (shows Schedule for …)',
  'src/ui/components/weekgrid/WeekGrid.tsx retired: … finished',
  'src/ui/components/weekgrid/WeekGrid.tsx retired: Nothing finished',
  'src/ui/components/weekgrid/WeekGrid.tsx name: Use suggested time, … (shows Suggested …)',
  'src/ui/screens/analytics/index.tsx retired: Milestones met on their original date',
  'src/ui/screens/done/DoneLine.tsx retired: Done today: … finished…',
  'src/ui/screens/done/DoneLine.tsx retired: Done: nothing finished yet today',
  'src/ui/screens/done/DoneLine.tsx retired: Nothing finished yet today',
  'src/ui/screens/done/index.tsx retired: … finished',
  'src/ui/screens/done/index.tsx retired: Nothing finished yet today',
  'src/ui/screens/done/index.tsx retired: Nothing finished on …',
  'src/ui/screens/done/index.tsx retired: Finished',
  'src/ui/screens/done/index.tsx name: Mark how … went (shows Mark how it went)',
  'src/ui/screens/done/moreLine.ts retired: Nothing finished yet today',
  'src/ui/screens/done/moreLine.ts retired: … finished today, … worked',
  'src/ui/screens/done/moreLine.ts retired: … finished today',
  'src/ui/screens/goals/GoalsPage.tsx retired: No, archive it',
  'src/ui/screens/goals/GoalsPage.tsx retired: … restored.',
  'src/ui/screens/goals/GoalsPage.tsx retired: Finished',
  'src/ui/screens/goals/ProjectTimeline.tsx retired: Met',
  'src/ui/screens/goals/ProjectView.tsx retired: Cancelled',
  'src/ui/screens/goals/ProjectView.tsx retired: Met …',
  'src/ui/screens/goals/ProjectView.tsx retired: Met',
  'src/ui/screens/goals/ProjectView.tsx name: Edit milestone …, … (shows Milestone: … … Edit)',
  'src/ui/screens/oneoffs/FinishedTasks.tsx retired: Finished tasks',
  'src/ui/screens/oneoffs/FinishedTasks.tsx retired: Search finished tasks',
  'src/ui/screens/oneoffs/FinishedTasks.tsx retired: No finished tasks match.',
  'src/ui/screens/plan/Flow.tsx name: Dismiss: Welcome back (shows OK)',
  'src/ui/screens/plan/GoalPicker.tsx name: New goal for … (shows + New goal)',
  'src/ui/screens/plan/GoalsStep.tsx retired: No milestones were due in this time, but … … met early.',
  'src/ui/screens/plan/GoalsStep.tsx retired: … of … milestones due in this time were met….',
  'src/ui/screens/plan/GoalsStep.tsx retired: , and … more … met early',
  'src/ui/screens/plan/GoalsStep.tsx name: Open the backlog for … (shows Backlog …)',
  'src/ui/screens/plan/GoalsStep.tsx retired: More for …: Not now, Archive',
  'src/ui/screens/plan/GoalsStep.tsx retired: Archive',
  'src/ui/screens/plan/GoalsStep.tsx retired: No, archive it',
  'src/ui/screens/plan/GoalsStep.tsx name: Give … a goal (shows Give it a goal)',
  'src/ui/screens/plan/PlanPage.tsx retired: … of … planned milestones met….',
  'src/ui/screens/plan/ProjectsStep.tsx retired: Took … out of this plan….',
  'src/ui/screens/plan/ProjectsStep.tsx retired: Took … out of this plan, now',
  'src/ui/screens/plan/ProjectsStep.tsx retired: Done moved to ….',
  'src/ui/screens/plan/ProjectsStep.tsx retired: Done moved to ….…',
  'src/ui/screens/plan/ProjectsStep.tsx retired: Finished',
  'src/ui/screens/plan/ProjectsStep.tsx retired: Finishing cancels the … left.',
  'src/ui/screens/plan/ProjectsStep.tsx retired: Done date',
  'src/ui/screens/plan/ProjectsStep.tsx name: Add a milestone to … (shows + Milestone)',
  'src/ui/screens/plan/ProjectsStep.tsx retired: …: Pause, Finish, Drop',
  'src/ui/screens/plan/ProjectsStep.tsx retired: Already done',
  'src/ui/screens/plan/ProjectsStep.tsx retired: Already done: …',
  'src/ui/screens/plan/ProjectsStep.tsx retired: Finish project',
  'src/ui/screens/plan/ProjectsStep.tsx retired: Finish project: …',
  'src/ui/screens/plan/ProjectsStep.tsx retired: Change date',
  'src/ui/screens/plan/ProjectsStep.tsx retired: Change date for …, …',
  'src/ui/screens/plan/ProjectsStep.tsx retired: Met',
  'src/ui/screens/plan/model.ts retired: Met…',
  'src/ui/screens/practice/index.tsx retired: … is discontinued. No sessions are planned, and its history stays.',
  'src/ui/screens/practice/index.tsx retired: Discontinue practice',
  'src/ui/screens/process/Item.tsx retired: Change date, …',
  'src/ui/screens/process/Keys.tsx retired: Finishing it',
  'src/ui/screens/process/Picker.tsx name: Clear …, same as last (shows Same as last)',
  "src/ui/screens/settings/Retention.tsx retired: Time blocks and your answers to them, each week's plan and picks, finishes of repeating tasks, away dates, pinned planning stretches, and entries in a project's history of changes.",
  'src/ui/screens/settings/Retention.tsx retired: Tasks done, cancelled or dropped, one offs included. Projects finished or dropped, with their milestones. Goals once archived.',
  'src/ui/screens/settings/Retention.tsx retired: Notes: kept until you delete them, even once what they belong to is finished or gone.',
  'src/ui/screens/today/DayTimeline.tsx retired: Take off calendar',
  'src/ui/screens/week/Phone.tsx name: Use suggested time, … (shows Suggested …)',
  'src/ui/screens/week/lane.tsx retired: Take out of this week',
  'src/ui/screens/week/useWeekActions.ts retired: Took … off the calendar',
  'src/ui/screens/week/useWeekActions.ts retired: Took … out of this week',
  'src/ui/screens/planning/pick/Adders.tsx name: Add a one off (shows + One off)',
  'src/ui/screens/planning/pick/Overdue.tsx retired: Already done',
  'src/ui/screens/planning/pick/Overdue.tsx retired: Already done: …',
  'src/ui/screens/planning/pick/Overdue.tsx retired: Keep in plan',
  'src/ui/screens/planning/pick/Overdue.tsx name: Keep … in the plan (shows Keep in plan)',
  'src/ui/screens/planning/pick/Overdue.tsx retired: Keep … in the plan',
  'src/ui/screens/planning/pick/PickRow.tsx retired: Already done: …',
  'src/ui/screens/planning/pick/PickRow.tsx retired: Already done',
  'src/ui/screens/planning/pick/Select.tsx retired: Already done',
  'src/ui/screens/planning/pick/Select.tsx retired: Remove from week',
  'src/ui/screens/planning/pick/TimePopover.tsx retired: Already done',
  'src/ui/screens/planning/schedule/index.tsx retired: Took … off the calendar to place again',
  "src/ui/screens/planning/schedule/index.tsx retired: Took … off … …. It's in To schedule.",
  'src/ui/screens/planning/schedule/index.tsx retired: , and took … off the calendar',
  'src/ui/screens/planning/schedule/index.tsx retired: Leave the rest for later',
  'src/ui/screens/planning/schedule/index.tsx retired: Take off',
  'src/ui/screens/planning/schedule/index.tsx retired: Take off …, … …',
  'src/ui/screens/planning/schedule/index.tsx retired: Take off calendar',
]);

// Nothing the app shows or says uses a retired verb, and each control's screen-reader name starts with its words.
describe('the app', () => {
  const frontend = join(import.meta.dirname, '../../..');
  const files = (dir: string, take: RegExp, skip: RegExp) =>
    readdirSync(join(frontend, dir), { recursive: true, encoding: 'utf8' })
      .map((file) => `${dir}/${file}`)
      .filter((file) => take.test(file) && !skip.test(file));

  it('says each thing in the words of the glossary', () => {
    const found = [
      ...files('src', /\.tsx?$/, /\.test\.tsx?$|-testing\.ts$|\/verbs\.ts$/).flatMap((f) => sourceOffences(f, readFileSync(join(frontend, f), 'utf8'))),
      ...files('electron', /\.ts$/, /\.test\.ts$|\/e2e\//).flatMap((f) => sourceOffences(f, readFileSync(join(frontend, f), 'utf8'))),
      ...files('ios/App', /\.swift$/, /Tests\/|UITests\/|CapApp-SPM/).flatMap((f) => swiftOffences(f, readFileSync(join(frontend, f), 'utf8'))),
    ];
    const fresh = found.filter((o) => !KNOWN.has(`${o.file} ${o.rule}: ${o.text}`));
    expect(fresh.map((o) => `${o.file}:${o.line} ${o.rule}: ${o.text}`)).toEqual([]);
  });
});
