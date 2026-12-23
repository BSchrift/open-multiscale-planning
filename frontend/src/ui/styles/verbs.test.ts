import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { explains, retired, sourceOffences, swiftOffences } from './verbs';
import type { Offence } from './verbs';
import left from './verbs.left.json';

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

  it("call a block waiting for an answer To answer, answered with Answer, on the screens that show blocks (pc-11 A1)", () => {
    for (const [file, text] of [
      ['ui/screens/today/Phone.tsx', '2 missed blocks to check in on'],
      ['ui/components/blocks/MissedSheet.tsx', '2 missed blocks'],
      ['ui/components/planning/SincePlanned.tsx', 'Check in'],
      ['ui/screens/done/index.tsx', 'Not marked yet'],
      ['ui/screens/done/index.tsx', 'Mark how it went: …'],
      ['ui/screens/week/Desktop.tsx', 'Missed'],
      ['core/planning.ts', '… missed'],
    ]) {
      expect(retired(file!, text!), `${file}: ${text}`).toBe(true);
    }
    expect(retired('ui/components/blocks/MissedSheet.tsx', '2 blocks to answer')).toBe(false);
    expect(retired('ui/screens/today/Phone.tsx', 'Answer')).toBe(false);
    // Planning's own lines say what happened to a task, not a block waiting for an answer.
    expect(retired('ui/screens/planning/pick/model.ts', 'Missed … · …')).toBe(false);
  });

  it("allow Keep them only as the answer that keeps a task's blocks when Pick takes it out of the week", () => {
    expect(retired('ui/screens/planning/pick/UnpickAsk.tsx', 'Keep them')).toBe(false);
    expect(retired('ui/components/inbox/SelectBar.tsx', 'Keep them')).toBe(true);
  });
});

describe('explaining', () => {
  it('is a second sentence saying what the first is, or how to press or drag it', () => {
    for (const text of ["Resumed. It now ends at 3pm.", 'Each day has a session. Tap a card for suggested times.', 'No open time fits. Drag it to any time.', 'Reset the plan? This clears it.', 'You can undo it. You can also wait.']) {
      expect(explains(text), text).toBe(true);
    }
    for (const text of ['Moved Renew passport to Wed 10am.', "Couldn't add the photo: it's over 10 MB.", 'It ends Friday', 'This week', 'Marked Bake bread done. Moved 2 tasks to Home.']) {
      expect(explains(text), text).toBe(false);
    }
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
      <Button aria-label={\`New goal for \${g}\`}>+ New goal</Button>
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

  const read = () => {
    return [
      ...files('src', /\.tsx?$/, /\.test\.tsx?$|-testing\.ts$|\/verbs\.ts$/).flatMap((f) => sourceOffences(f, readFileSync(join(frontend, f), 'utf8'))),
      ...files('electron', /\.ts$/, /\.test\.ts$|\/e2e\//).flatMap((f) => sourceOffences(f, readFileSync(join(frontend, f), 'utf8'))),
      ...files('ios/App', /\.swift$/, /Tests\/|UITests\/|CapApp-SPM/).flatMap((f) => swiftOffences(f, readFileSync(join(frontend, f), 'utf8'))),
    ];
  };

  it('says each thing in the words of the glossary', () => {
    const found = read().filter((o) => o.rule !== 'explains');
    expect(found.map((o) => `${o.file}:${o.line} ${o.rule}: ${o.text}`)).toEqual([]);
  });

  // The lines that explained themselves before this check, by file. A new one fails: say it in one sentence, or show it.
  // One fewer fails too, until its count here goes down with it.
  it('explains nothing more in a second sentence', () => {
    const now: Record<string, number> = {};
    for (const o of read()) if (o.rule === 'explains') now[o.file] = (now[o.file] ?? 0) + 1;
    expect(now).toEqual(left);
  });
});
