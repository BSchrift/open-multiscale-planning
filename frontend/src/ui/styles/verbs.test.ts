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

  it("give a practice's time one name, Set time, while planning keeps your usual time", () => {
    for (const text of ['Around a time', 'Usual time', '30m every day, around 7am', '30m · usually 7am', 'Use the usual time, 7 AM, on Monday']) {
      expect(retired('ui/components/editors/PracticeSchedule.tsx', text), text).toBe(true);
    }
    for (const text of ['Set time', 'Starts at', '30m every day, at 7am', 'Use the set time, 7 AM, on Monday']) {
      expect(retired('ui/components/editors/PracticeSchedule.tsx', text), text).toBe(false);
    }
    expect(retired('ui/components/planning/PlanningTimes.tsx', ', your usual time')).toBe(false);
  });

  it('allow Finish only for planning a week or a stretch', () => {
    expect(retired('ui/screens/planning/Flow.tsx', 'Finish')).toBe(false);
    expect(retired('ui/screens/plan/Flow.tsx', 'Finish plan')).toBe(false);
    expect(retired('ui/screens/today/Phone.tsx', 'Finish planning next week')).toBe(false);
    expect(retired('ui/screens/planning/pick/PastEnd.tsx', 'Finish project')).toBe(true);
    expect(retired('ui/screens/goals/GoalsPage.tsx', 'Finish')).toBe(true);
  });

  it("allow Keep them only as the answer that keeps a task's blocks when Pick takes it out of the week", () => {
    expect(retired('ui/screens/planning/pick/UnpickAsk.tsx', 'Keep them')).toBe(false);
    expect(retired('ui/components/inbox/SelectBar.tsx', 'Keep them')).toBe(true);
  });
});

// One word for each thing done, scoped to where a losing word was used (docs/design.md#words).
describe('the word table', () => {
  it.each([
    'Move…', 'Ignored at last planning', "Erase this device's data", 'Freed 2h.', 'Exit', 'Got it', '3 still in your Inbox', 'New goal', 'New task in Home', 'New milestone', '+ Task', 'Plan your week',
    'Schedule one at a time', 'Behind pace', '3 projects late', '22m spent', '1h delivered of 3h planned', 'Logged 30m', 'Log 15m', 'Save Partly', 'Show 3 done', 'Hide done', '2 missed blocks', 'Details',
  ])('retires %s', (text) => expect(retired('ui/screens/a.tsx', text)).toBe(true));

  it.each([
    'Move to…', 'Not picked at last planning', "Delete this device's data?", 'Save and exit', '3 to sort in Inbox', 'Add goal', 'Add task to Home', 'Goal name', 'Start planning', 'Keep going', 'Schedule…', 'Behind', 'Overdue',
    '1h worked of 3h planned', 'Answered Piano with Some, 15m worked.', '2 blocks to answer', 'Answer', 'Open', 'Add details',
  ])('keeps %s', (text) => expect(retired('ui/screens/a.tsx', text)).toBe(false));

  it("keeps Pick's reason for a new milestone, which adds nothing", () => {
    expect(retired('ui/screens/planning/pick/model.ts', 'New milestone')).toBe(false);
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
      <section aria-label="Planning"><h2>This week</h2></section>
      <button aria-label={\`Edit milestone \${m}\`}><span>Milestone: {m}</span><span>{meta}</span></button>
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

// Nothing the app shows or says uses a retired verb, and each control's screen-reader name starts with its words.
describe('the app', () => {
  const frontend = join(import.meta.dirname, '../../..');
  const files = (dir: string, take: RegExp, skip: RegExp) =>
    readdirSync(join(frontend, dir), { recursive: true, encoding: 'utf8' })
      .map((file) => `${dir}/${file}`)
      .filter((file) => take.test(file) && !skip.test(file));

  it('says each thing in the words of the glossary', () => {
    const found = [
      ...files('src', /\.tsx?$/, /\.test\.tsx?$|-testing\.ts$|\/styles\/\w+\.ts$|\/capacitor-checks\.ts$/).flatMap((f) => sourceOffences(f, readFileSync(join(frontend, f), 'utf8'))),
      ...files('electron', /\.ts$/, /\.test\.ts$|\/e2e\//).flatMap((f) => sourceOffences(f, readFileSync(join(frontend, f), 'utf8'))),
      ...files('ios/App', /\.swift$/, /Tests\/|UITests\/|CapApp-SPM/).flatMap((f) => swiftOffences(f, readFileSync(join(frontend, f), 'utf8'))),
    ];
    expect(found.map((o) => `${o.file}:${o.line} ${o.rule}: ${o.text}`)).toEqual([]);
  });
});
