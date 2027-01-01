// A test page for XCUITest: buttons that drive the real adapter and real plugins, and print what happened. The test
// script builds it into the app's test copy only, so it never ships.

import { Capacitor, registerPlugin } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import type { AppEnv } from '../core/appConfig';
import { captureShare } from '../core/captureShare';
import { systemClock } from '../core/clock';
import { addDays, addWeeks, localToInstant, nowInstant, thisWeek, today, toInstant, weekStart } from '../core/dates';
import { META, openDb, refreshStatistics } from '../core/db';
import type { Db } from '../core/db';
import { dailyAttributes, exceptionAttributes } from '../core/metrickit';
import { planProblems, seedLarge } from '../core/queries-testing';
import { nextStretch } from '../core/plan';
import { weekPlanningId, weekPlanningTitle } from '../core/planning';
import { applyAsLaunched, historyChanges } from '../core/history-testing';
import { KEEP, KEPT } from '../core/perf';
import { applyRemote, getRecord, getSettings, outcomeId, setWeekPick, transact, updateSettings, weekPlanId } from '../core/records';
import type { Writer } from '../core/records';
import type { Retention } from '../core/retention';
import type { Fields, LocalDate, Reminder } from '../core/types';
import { writeEverySeen } from '../core/whatsNew';
import { capacitorSqlDriver, createCapacitorPlatform } from './capacitor';
import { timeHistoryQueries, timeSearch } from './history-checks';
import type { Platform } from './types';

/** The debug build's hooks for this page (ChecksPlugin in BridgeViewController.swift). */
const Checks = registerPlugin<{
  openCapture(): Promise<void>;
  share(options: { text: string }): Promise<void>;
  deliverEnergy(): Promise<void>;
  batteryMarks(): Promise<{ marks: unknown[] }>;
}>('MultiscaleChecks');
/** The widgets plugin's debug-only hooks (WidgetsPlugin.swift): what the snapshot holds, a widget button's tap, a refresh. */
const WidgetChecks = registerPlugin<{
  snapshotForTest(): Promise<{ snapshot: string | null }>;
  tapForTest(options: { at: number }): Promise<{ tapped: string | null; mode: string }>;
  refreshForTest(): Promise<{ completed: boolean }>;
}>('MultiscaleWidgets');

const output = document.getElementById('log')!;
const log = (line: string) => {
  const p = document.createElement('p');
  p.textContent = line;
  output.append(p);
};

/** The unit test's check, on the SQLite this plugin ships. */
async function checkQueryPlans(): Promise<string> {
  const db = await openDb(await capacitorSqlDriver('query-plan-check'));
  const version = (await db.get<{ v: string }>('SELECT sqlite_version() AS v'))!.v;
  log(`sqlite:${version}`);
  await seedLarge(db);
  await refreshStatistics(db);
  const problems = await planProblems(db);
  await db.close();
  for (const problem of problems) log(problem);
  return problems.length === 0 ? 'queryplans:ok' : `queryplans:${problems.length} failed`;
}

/** What the plugin could get wrong: transactions, rollback, nulls, non-ASCII text, and rewriting DELETE. */
async function checkDatabase(db: Db): Promise<string> {
  const value = 'Bäke brëad 🍞 \'quoted\'';
  await db.run("DELETE FROM meta WHERE key LIKE 'check.%'");
  await db.transaction(async (tx) => {
    await tx.run('INSERT INTO meta (key, value) VALUES (:key, :value)', { key: 'check.text', value });
  });
  await db
    .transaction(async (tx) => {
      await tx.run('INSERT INTO meta (key, value) VALUES (:key, :value)', { key: 'check.rolled', value });
      throw new Error('roll back');
    })
    .catch(() => undefined);
  const rows = await db.all<{ key: string; value: string; empty: null; number: number }>(
    "SELECT key, value, NULL AS empty, 2 + 1 AS number FROM meta WHERE key LIKE 'check.%'",
  );
  const row = rows[0];
  if (rows.length !== 1 || row?.value !== value || row.empty !== null || row.number !== 3) throw new Error(JSON.stringify(rows));
  await db.run('DELETE FROM meta WHERE key = :key', { key: 'check.text' });
  if ((await db.all("SELECT 1 FROM meta WHERE key LIKE 'check.%'")).length !== 0) throw new Error('DELETE left a row');
  return 'database:ok';
}

/** The app's data as a new install has it. The schema stays, and so does this device's id. */
async function erase(platform: Platform): Promise<string> {
  await platform.db.transaction(async (tx) => {
    await tx.run('DELETE FROM records');
    await tx.run('DELETE FROM outbox');
    await tx.run('DELETE FROM meta WHERE key NOT IN (:schema, :device)', { schema: META.schemaVersion, device: META.deviceId });
  });
  // The sign-in and the one in progress, by the keys auth.ts keeps them under.
  for (const key of ['auth.session', 'auth.pending']) await platform.tokens.remove(key);
  await platform.notifications.replaceAll([]);
  await LocalNotifications.removeAllDeliveredNotifications();
  await platform.widgets?.clear();
  localStorage.clear();
  // A new install has seen every What's new line, which setup records; the seeds skip setup, so it's recorded here.
  // esbuild builds this page and can't load the lines (src/whatsNew.ts uses Vite's import.meta.glob), so it records
  // them all without them.
  writeEverySeen();
  const left = (await platform.db.all('SELECT id FROM records')).length;
  const session = await platform.tokens.get('auth.session');
  return left === 0 && session === null ? 'erased' : `erase left ${left} records and ${session === null ? 'no' : 'a'} session`;
}

const MINUTE_MS = 60_000;

/**
 * Where an app flow starts, timed from now: past setup, this week planned, a goal with a project and a milestone, and
 * a two-hour task with a block for each entry, minutes from now. Seeded like the browser tests seed. The Simulator's
 * clock can't be set, so the UI tests run a seeded app on a page clock shifted to the morning, except where they need
 * the real one (launchApp in MultiscaleUITests.swift).
 */
interface Seeded {
  goal: string;
  project: string;
  milestone: string;
  /** Today, on the page's clock. */
  on: LocalDate;
  /** Now in ms, on the page's clock. */
  now: number;
}

interface SeedOptions {
  /** Leaves this week, the next and the stretch unplanned, for the planning flows. */
  unplanned?: boolean;
  /** More records, in the same transaction, for a feature test's own start. */
  more?: (w: Writer, seeded: Seeded) => Promise<void>;
}

async function seed(
  db: Db,
  blocks: readonly { title: string; from: number; to: number; started?: boolean }[],
  picked: readonly string[] = [],
  dated: readonly { title: string; inDays: number }[] = [],
  options: SeedOptions = {},
): Promise<string> {
  const clock = systemClock;
  const on = today(clock);
  const now = clock.now();
  await transact(db, clock, async (w) => {
    if (options.unplanned) {
      await updateSettings(w, { setup_done_at: nowInstant(clock) });
    } else {
      // This week, the next and the stretches are planned, so Today shows no planning row above the work these tests
      // drag and answer: the stretch's row is taller than the alert it replaced, and pushed the day out of the drag's
      // reach.
      const stretch = nextStretch(await getSettings(w.sql), on);
      await updateSettings(w, { setup_done_at: nowInstant(clock), plan_stretch: { last_planned: stretch.start } });
      for (const week of [thisWeek(clock), addWeeks(thisWeek(clock), 1)]) {
        await w.create('week_plan', { week_start: week, finished_at: nowInstant(clock) }, weekPlanId(week));
      }
    }
    const goal = await w.create('objective', { title: 'Learn to bake bread', state: 'active' });
    const project = await w.create('project', { objective_id: goal, title: 'Bake a sourdough loaf', state: 'active', start: on, end: addDays(on, 90) });
    const milestone = await w.create('milestone', { project_id: project, title: 'A starter that rises', due: addDays(on, 14), added_on: on });
    for (const title of picked) {
      const task = await w.create('task', { kind: 'project', project_id: project, milestone_id: milestone, title, estimate_min: 30 });
      await setWeekPick(w, thisWeek(clock), task, 30);
    }
    for (const d of dated) {
      const from = addDays(on, d.inDays);
      await w.create('task', { kind: 'one_off', title: d.title, schedule: { type: 'once', from, to: null }, next_due: from });
    }
    for (const b of blocks) {
      const task = await w.create('task', { kind: 'project', project_id: project, milestone_id: milestone, title: b.title, estimate_min: 120 });
      await w.create('time_block', {
        task_id: task,
        start: toInstant(now + b.from * MINUTE_MS),
        end: toInstant(now + b.to * MINUTE_MS),
        tz: clock.zone(),
        ...(b.started ? { started_at: nowInstant(clock) } : {}),
      });
    }
    await options.more?.(w, { goal, project, milestone, on, now });
  });
  return 'seeded';
}

/** Each button's check by its label, for the ones a launch asks the page to run as it opens. */
const checks = new Map<string, () => Promise<string>>();
const runCheck = (label: string, run: () => Promise<string>) => run().then(log, (err: unknown) => log(`${label} failed: ${String(err)}`));
const button = (label: string, run: () => Promise<string>) => {
  const element = document.createElement('button');
  element.textContent = label;
  // Noted at once, so a test can tell a tap the page never heard, which it taps again, from a check still running.
  element.onclick = () => {
    log(`tapped:${label}`);
    void runCheck(label, run);
  };
  document.getElementById('buttons')!.append(element);
  checks.set(label, run);
};

/** The environment the app copy was built for, so Erase clears the database the app itself opens. */
declare const __CHECKS_ENV__: AppEnv;
/** The retention the app copy was built with (config/retention.yaml), for Seed year's expiries. */
declare const __CHECKS_RETENTION__: Retention;
// So a test that gives up waiting for ready shows a page that never ran apart from one still opening the database, and
// an open that failed says why.
log('opening');
const platform = await createCapacitorPlatform(__CHECKS_ENV__).catch((err: unknown) => {
  log(`open failed: ${String(err)}`);
  throw err;
});
platform.onDeepLink((url) => log(`link:${url}`));
platform.hotkey?.onCapture(() => log('capture'));
platform.lifecycle.onForeground(() => log('foreground'));
platform.notifications.onResponse((r) => log(`response:${r.reminder_id}:${r.action_id}`));

// On CI's iOS 26.2 Simulator a tap on the question's Allow, in the moment after the question appears, now and then
// reaches the page beneath it instead. While the question is up, the page is covered, so a tap that goes through lands
// on nothing rather than on another button (allowNotifications in MultiscaleUITests.swift).
button('Ask', async () => {
  const cover = document.body.appendChild(document.createElement('div'));
  cover.style.cssText = 'position: fixed; inset: 0';
  try {
    return `permission:${await platform.notifications.requestPermission()}`;
  } finally {
    cover.remove();
  }
});
const remind = async (inMs: number) => {
  await platform.notifications.replaceAll([
    {
      id: 'check-block:end',
      kind: 'block_end',
      block_id: 'check-block',
      at: new Date(Date.now() + inMs).toISOString(),
      title: 'Paint the fence',
      body: 'How did it go?',
      actions: [
        { id: 'done', title: 'Done' },
        { id: 'partly', title: 'Partly', opens_app: true },
      ],
    },
  ]);
  return `pending:${(await platform.notifications.scheduled()).map((r) => r.id).join(',')}`;
};
// An hour out, so it's still waiting however slow the Simulator. The UI test's launch has the debug build bring it
// forward once the app leaves the screen.
button('Remind', () => remind(60 * MINUTE_MS));
button('Cancel', async () => {
  await platform.notifications.cancel(['check-block:end']);
  return `pending:${(await platform.notifications.scheduled()).length}`;
});
// Replacing the list never leaves a reminder that's in both lists unscheduled, not between the plugin's calls and not
// when scheduling the new list fails part way, as it does here for one with no title, which the plugin rejects.
button('Replace', async () => {
  const at = (minutes: number) => new Date(Date.now() + minutes * MINUTE_MS).toISOString();
  const one = (id: string, minutes: number): Reminder => ({
    id,
    kind: 'block_end',
    block_id: id,
    at: at(minutes),
    title: 'Paint the fence',
    actions: [{ id: 'not_done', title: 'Not done' }],
  });
  const broken = { ...one('broken', 30), title: null } as unknown as Reminder;
  const ids = async () => (await LocalNotifications.getPending()).notifications.map((n) => (n.extra as { reminder?: Reminder } | null)?.reminder?.id);
  const problems: string[] = [];
  await platform.notifications.replaceAll([one('stays', 60), one('goes', 120)]);
  let replacing = true;
  const replaced = platform.notifications.replaceAll([one('stays', 90), one('new', 180)]).finally(() => (replacing = false));
  while (replacing) if (!(await ids()).includes('stays')) problems.push('missing while replacing');
  await replaced;
  const after = (await ids()).sort().join(',');
  if (after !== 'new,stays') problems.push(`after:${after}`);
  const failed = await platform.notifications.replaceAll([broken, one('stays', 90)]).then(() => false, () => true);
  if (!failed) problems.push('the broken list scheduled');
  if (!(await ids()).includes('stays')) problems.push('missing after a failed replace');
  await platform.notifications.replaceAll([]);
  return problems.length === 0 ? 'replace:ok' : `replace:${[...new Set(problems)].join(';')}`;
});
button('Keychain', async () => {
  const key = 'check.token';
  await platform.tokens.set(key, 'secret');
  const stored = await platform.tokens.get(key);
  await platform.tokens.remove(key);
  return stored === 'secret' && (await platform.tokens.get(key)) === null ? 'keychain:ok' : `keychain:wrong ${stored}`;
});
button('Database', () => checkDatabase(platform.db));
// The light tap a hold gives. The adapter never fails, so the app is asked first whether it has the plugin at all. The
// Simulator has no Taptic Engine, so only that the call reached it shows here.
button('Haptic', async () => {
  if (!Capacitor.isPluginAvailable('Haptics')) return 'haptic:missing';
  await platform.haptic!();
  return 'haptic:ok';
});
button('Plans', checkQueryPlans);
button('Browser', async () => {
  await platform.openExternal('https://localhost/');
  return 'browser:opened';
});
// The page the app loads for /, as its router serves it: ios.html, the page with its content security policy.
button('Page policy', async () => {
  const page = await (await fetch('/')).text();
  return page.includes(`<meta http-equiv="Content-Security-Policy" content="default-src 'none';`) ? 'policy:ok' : 'policy:missing';
});
// Links the page hands iOS: a maps: link and a maps: window, which should leave the page in front, then, from a tap of
// its own, a web link. Each goes in the tap itself, which window.open needs.
const follow = (href: string) => Object.assign(document.createElement('a'), { href, target: '_blank', rel: 'noopener' }).click();
button('Links', async () => {
  follow('maps://?q=Multiscale');
  window.open('maps://?q=Multiscale');
  return 'links:sent';
});
button('Web link', async () => {
  follow('https://localhost/');
  return 'weblink:sent';
});
// Whether the web view lets a request out, for the UI test of the debug build's offline launch: it types the address
// scripts/test-ios.sh serves on the Mac. Opaque, since that server sends no CORS headers, so only reaching it counts.
const address = document.createElement('input');
// iOS's URL keyboard, which doesn't capitalize or correct what's typed.
address.type = 'url';
address.setAttribute('aria-label', 'Address');
// Noted, so the test can tell a tap the field never heard, which it taps again, from one that gave it focus.
address.addEventListener('focus', () => log('focused:Address'));
document.getElementById('buttons')!.append(address);
button('Fetch', () =>
  fetch(address.value, { mode: 'no-cors' }).then(
    () => 'fetch:reached',
    () => 'fetch:blocked',
  ),
);
button('Shared', async () => {
  const share = platform.shareImport;
  if (!share) return 'shared:off';
  const items = await share.peek();
  await share.remove(items.map((item) => item.id));
  return `shared:${items.map((item) => item.text).join('|')}`;
});
// A 21,000-character share, queued as the share extension queues it: it reaches the app whole, and the app cuts its
// description on a word at 20,000 characters, and says so.
button('Share long', async () => {
  const share = platform.shareImport;
  if (!share) return 'shared-long:off';
  await Checks.share({ text: `Notes from the talk\n${'word '.repeat(4196)}` });
  const items = (await share.peek()).filter((item) => item.text.startsWith('Notes from the talk'));
  await share.remove(items.map((item) => item.id));
  return `shared-long:${items.map((item) => {
    const shared = captureShare(item.text);
    return `${item.text.length}:${shared?.notes?.length}:${shared?.cut ? 'cut' : 'whole'}`;
  }).join('|')}`;
});
// The Control Center button's intent, through the debug build's hook, which logs capture as the button would.
button('Control', async () => {
  await Checks.openCapture();
  return 'control:ran';
});
// The widgets, through the App Group the build has with the extensions on.
button('Widgets', async () => (platform.widgets ? 'widgets:on' : 'widgets:off'));
// What the app last wrote for the widgets: its blocks, the ones started, and the Inbox.
button('Widget snapshot', async () => {
  const { snapshot } = await WidgetChecks.snapshotForTest();
  if (!snapshot) return 'snapshot:none';
  const s = JSON.parse(snapshot) as { blocks: { title: string | null; startedAt: string | null }[]; inbox: { count: number } | null };
  const started = s.blocks.filter((b) => b.startedAt).map((b) => b.title);
  return `snapshot:blocks=${s.blocks.length} started=${started.join('|')} inbox=${s.inbox?.count ?? '-'}`;
});
// The medium widget's button, as its intent runs it, at the page's time, which a seeded app runs ahead of the real one.
button('Widget tap', async () => {
  const { tapped, mode } = await WidgetChecks.tapForTest({ at: Date.now() });
  return `widget-tap:${tapped ?? 'none'}:${mode}`;
});
// A background refresh as iOS runs it: the page hears it, and iOS is told it finished once the page says so.
button('Widget refresh', async () => {
  platform.widgets?.onRefresh(async () => log('refresh:heard'));
  const { completed } = await WidgetChecks.refreshForTest();
  return `refresh:completed:${completed}`;
});
button('Diagnostics', async () => {
  const snap = await platform.diagnostics!.snapshot();
  log(`previous:${snap.previous?.state ?? 'none'}`);
  return snap.footprint > 0 && snap.peak >= snap.footprint && /^\w+\d/.test(snap.model ?? '') ? 'diagnostics:ok' : `diagnostics:${JSON.stringify(snap)}`;
});
// Settings > Export diagnostic log's share sheet. Done once the sheet shows, which the UI test then closes.
button('Share file', async () => {
  await platform.saveFile!('multiscale-diagnostics-check.json', '{"file":"multiscale-diagnostic-log"}');
  return 'sharefile:shown';
});
// An attachment opened from its row. Done once Quick Look shows it, which the UI test then closes.
button('Open file', async () => {
  // A one-page PDF without an index of its parts, which Quick Look works out for itself.
  const pdf = '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF';
  await platform.openFile!('Lease, signed.pdf', new Blob([pdf], { type: 'application/pdf' }));
  return 'openfile:shown';
});
// What MetricKit would deliver, kept by the energy plugin as it keeps a real delivery, through the debug build's hook.
button('Deliver energy', async () => {
  // After taking any an earlier run left, so the check sees only these.
  await platform.energy!.reports!();
  await Checks.deliverEnergy();
  return 'energy:delivered';
});
// The reports kept, as telemetry sends them, each handed over once, and the battery's state.
button('Energy', async () => {
  const energy = platform.energy!;
  const { daily, exceptions } = await energy.reports!();
  const sent = JSON.stringify([...daily.map(dailyAttributes), ...exceptions.map(exceptionAttributes)]);
  const again = await energy.reports!();
  const { power } = await energy.sample();
  const expected = JSON.stringify([
    { 'energy.day': '2026-11-15', 'energy.cpu_seconds': 100.5, 'energy.cellular_bytes': 2000000, 'energy.background_seconds': 40 },
    { 'energy.exception.kind': 'cpu', 'energy.exception.cpu_seconds': 90, 'code.function': 'App+0x28a3c' },
  ]);
  const ok = sent === expected && again.daily.length + again.exceptions.length === 0 && typeof power.lowPower === 'boolean' && /^(nominal|fair|serious|critical)$/.test(power.thermal ?? '');
  return ok ? 'energy:ok' : `energy:${sent} again:${JSON.stringify(again)} power:${JSON.stringify(power)}`;
});
button('Erase', () => erase(platform));
button('Seed plan', () => seed(platform.db, []));
// Picked for this week with nothing placed, so it's unscheduled on Today.
button('Seed unscheduled', () => seed(platform.db, [], ['Mix the dough']));
// One block ended half an hour ago and one started six minutes ago, unstarted, so both of Today's questions are due.
button('Seed today', () =>
  seed(platform.db, [
    { title: 'Feed the starter', from: -90, to: -30 },
    { title: 'Shape the dough', from: -6, to: 24 },
  ]),
);
// A started block, so its end notification is the app's soonest. It ends 20 minutes out, so the notification comes only
// when the UI test's launch has the debug build bring it forward, once the app leaves the screen.
button('Seed soon', () => seed(platform.db, [{ title: 'Proof the loaf', from: -20, to: 20, started: true }]));
// A started block, and one seven hours earlier still to answer, out of sight above where Today opens, for Today's cue.
button('Seed morning', () =>
  seed(platform.db, [
    { title: 'Water the plants', from: -420, to: -360 },
    { title: 'Proof the loaf', from: -20, to: 20, started: true },
  ]),
);
// A block under way a minute, not started, so its check-in four minutes in is the app's soonest notification: alone on
// its day, and then with a block later that day, which Do next block instead trades with.
button('Seed under way', () => seed(platform.db, [{ title: 'Knead the dough', from: -1, to: 29 }]));
button('Seed under way then later', () =>
  seed(platform.db, [
    { title: 'Knead the dough', from: -1, to: 29 },
    { title: 'Shape the loaf', from: 60, to: 120 },
  ]),
);
// A block half an hour out, still to come with free time after it, for Week's day to move.
button('Seed later', () => seed(platform.db, [{ title: 'Shape the loaf', from: 30, to: 90 }]));
// Four one offs for today with no time, two of this week's tasks with no day, and a block later, for Today's list of them
// pinned under the day row, and No day yet at its end.
button('Seed day list', () =>
  seed(
    platform.db,
    [{ title: 'Shape the loaf', from: 30, to: 90 }],
    ['Feed the starter', 'Weigh the salt'],
    ['Buy flour', 'Clean the proofing basket', 'Order a baking stone', 'Sharpen the lame'].map((title) => ({ title, inDays: 0 })),
  ),
);
// A one off dated two weeks out, so its popup has a date field with a date in it, which iOS draws its own way.
button('Seed dated one off', () => seed(platform.db, [], [], [{ title: 'Return the drill', inDays: 14 }]));
// A note whose body has a word its title hasn't, for Search to find (ShellUITests.swift).
button('Seed search', () =>
  seed(platform.db, [], [], [], {
    more: async (w, s) => void (await w.create('memo', { title: 'Gate code', body: 'The allotment gate takes 4471', saved_on: s.on })),
  }),
);
// The feature tests' own starts, one or more per area (the UITests file named in each comment).
// Four items waiting in the Inbox, in added order, for Process, the Inbox's rows and select mode (InboxUITests.swift).
button('Seed inbox items', () =>
  seed(platform.db, [], [], [], {
    more: async (w) => {
      for (const title of ['Call the bank', 'Fix the gate', 'Water the plants', 'Buy stamps']) await w.create('task', { kind: 'inbox', title });
    },
  }),
);
// A milestone, Make a starter, a week past its date with one of its two tasks done, so its project asks what to do
// about it. The project started a month ago, before the milestone was due (GoalsUITests.swift).
button('Seed goals overdue', () =>
  seed(platform.db, [], [], [], {
    more: async (w, s) => {
      await w.set('project', s.project, { start: addDays(s.on, -30) });
      const late = await w.create('milestone', { project_id: s.project, title: 'Make a starter', due: addDays(s.on, -7), added_on: addDays(s.on, -30) });
      await w.create('task', {
        kind: 'project',
        project_id: s.project,
        milestone_id: late,
        title: 'Mix flour and water',
        estimate_min: 60,
        done_at: toInstant(s.now - 10 * 24 * 60 * MINUTE_MS),
      });
      await w.create('task', { kind: 'project', project_id: s.project, milestone_id: late, title: 'Feed the starter', estimate_min: 120 });
    },
  }),
);
// Pages longer than the screen, to scroll (ScrollUITests.swift): a project with seven tasks to do and twelve done, and
// one past its end date with one task, whose page is only a little too long.
button('Seed long project', () =>
  seed(platform.db, [], [], [], {
    more: async (w, s) => {
      await w.set('project', s.project, { start: addDays(s.on, -30) });
      for (let i = 1; i <= 7; i++) await w.create('task', { kind: 'project', project_id: s.project, milestone_id: null, title: `Shape loaf ${i}`, estimate_min: 30 });
      for (let i = 1; i <= 12; i++)
        await w.create('task', { kind: 'project', project_id: s.project, milestone_id: null, title: `Weigh loaf ${i}`, estimate_min: 30, done_at: toInstant(s.now - (40 - i) * 24 * 60 * MINUTE_MS) });
      const goal = (await getRecord(w.sql, 'project', s.project))?.objective_id ?? null;
      const late = await w.create('project', { objective_id: goal, title: 'Build a proofing box', state: 'active', start: addDays(s.on, -30), end: addDays(s.on, -2) });
      await w.create('task', { kind: 'project', project_id: late, milestone_id: null, title: 'Cut the plywood', estimate_min: 60 });
      // Short while its done tasks wait behind Show done, and long once it's done, when its page lists them all.
      const crates = await w.create('project', { objective_id: goal, title: 'Paint the crates', state: 'active', start: addDays(s.on, -30), end: addDays(s.on, 20) });
      for (let i = 1; i <= 2; i++) await w.create('task', { kind: 'project', project_id: crates, milestone_id: null, title: `Paint crate ${i}`, estimate_min: 30 });
      for (let i = 1; i <= 14; i++)
        await w.create('task', { kind: 'project', project_id: crates, milestone_id: null, title: `Sand crate ${i}`, estimate_min: 30, done_at: toInstant(s.now - (40 - i) * 24 * 60 * MINUTE_MS) });
    },
  }),
);
button('Seed long goal', () =>
  seed(platform.db, [], [], [], {
    more: async (w, s) => {
      const goal = (await getRecord(w.sql, 'project', s.project))?.objective_id ?? null;
      for (let i = 1; i <= 12; i++) await w.create('project', { objective_id: goal, title: `Oven project ${i}`, state: 'active', start: addDays(s.on, -3), end: addDays(s.on, 20 + i) });
    },
  }),
);
// PROBE: boxes that scroll, as a page's pane is styled but for one thing each, and whether a finger moves them once what's in
// them has grown past them. Drawn whole and short, then grown a moment later, unless it's long from the start.
const PANE = 'position:fixed;inset:120px 0 0;background:#fff;overflow-y:auto;display:flex;flex-direction:column;gap:20px;padding:20px 16px 186px;touch-action:pan-y pinch-zoom;';
// 10 rows of 44px and 14 both end inside a box this tall; with the room at its end, 14 don't.
type Box = { css?: string; from?: number; to?: number; ease?: boolean; fix?: string; inner?: string };
const BOXES: [string, Box][] = [
  ['into its room', {}],
  ['into its room, eased', { ease: true }],
  ['far, eased', { ease: true, to: 34 }],
  ['in its room from the start', { from: 14 }],
  ['eased, block', { ease: true, css: PANE.replace('display:flex;flex-direction:column;gap:20px;', '') }],
  ['eased, no touch-action', { ease: true, css: PANE.replace('touch-action:pan-y pinch-zoom;', '') }],
  ['eased, a pixel under', { ease: true, fix: 'content:"";position:absolute;top:100%;left:0;width:1px;height:1px' }],
  ['eased, always scrolls', { ease: true, css: PANE.replace('overflow-y:auto', 'overflow-y:scroll') }],
  ['eased, room as a child', { ease: true, css: PANE.replace('186px', '0'), fix: 'content:"";flex:none;height:166px' }],
];
button('Scroll boxes', async () => {
  const say = document.createElement('p');
  say.style.cssText = 'position:fixed;top:60px;left:16px;right:16px;z-index:3;background:#ffd';
  const style = document.createElement('style');
  document.head.append(style);
  document.body.append(say);
  let box: HTMLElement | null = null;
  const show = ([name, { css = PANE, from = 10, to = 14, ease = false, fix = '' }]: [string, Box]) => {
    box?.remove();
    const el = (box = document.createElement('div'));
    el.id = 'box';
    el.style.cssText = css;
    style.textContent = `#box::after{${fix}} #fold{display:grid;grid-template-rows:0fr;transition:grid-template-rows 300ms ease} #fold.on{grid-template-rows:1fr} #fold>div{min-height:0;overflow:hidden}`;
    const rows = (n: number) => {
      const all = document.createElement('div');
      for (let i = 1; i <= n; i++) {
        const row = document.createElement('div');
        row.textContent = `Row ${i}`;
        row.style.height = '44px';
        all.append(row);
      }
      return all;
    };
    const held = document.createElement('div');
    held.append(rows(from));
    const fold = document.createElement('div');
    if (ease) {
      fold.id = 'fold';
      fold.append(rows(to - from));
      held.append(fold);
    }
    el.append(held);
    document.body.append(el);
    const tell = () => (say.textContent = `box ${name}: ${Math.round(el.scrollTop)} of ${el.scrollHeight - el.clientHeight}`);
    el.addEventListener('scroll', tell);
    say.textContent = `box ${name}: waiting`;
    setTimeout(() => {
      if (ease) fold.className = 'on';
      else if (to > from) held.append(rows(to - from));
      setTimeout(tell, 900);
    }, 700);
  };
  for (const [i, one] of BOXES.entries()) {
    const pick = document.createElement('button');
    pick.textContent = `B${i}`;
    pick.style.cssText = `position:fixed;top:90px;left:${4 + i * 42}px;min-width:38px;min-height:28px;margin:0;z-index:4`;
    pick.onclick = () => show(one);
    document.body.append(pick);
  }
  return 'boxes';
});
button('Hold a row that goes', async () => {
  for (const [text, ms] of [['Hold me', 300], ['Tap me', 0]] as const) {
    const row = document.createElement('p');
    row.textContent = text;
    row.style.cssText = 'height: 90px; background: #ddd';
    row.addEventListener('pointerdown', () => void setTimeout(() => row.remove(), ms));
    for (const k of ['touchmove', 'touchend', 'touchcancel', 'pointerup', 'pointercancel']) row.addEventListener(k, () => log(`heard ${text} row ${k}`));
    document.body.prepend(row);
  }
  for (const k of ['pointerdown', 'pointerup', 'pointercancel', 'touchstart', 'touchend', 'touchcancel', 'lostpointercapture']) window.addEventListener(k, () => log(`heard window ${k}`));
  return 'holding';
});
// A practice with no goal, Stretch, 15 minutes every day around 7am, and a goal with nothing under it to link it to
// (GoalsUITests.swift).
button('Seed goals practice', () =>
  seed(platform.db, [], [], [], {
    more: async (w) => {
      await w.create('objective', { title: 'Run a 10k', state: 'active' });
      await w.create('practice', { title: 'Stretch', target_min: 15, per: 'day', state: 'active', preferred_times: [7 * 60] });
    },
  }),
);
// A block that began a minute ago, not yet started, so its card on Today offers Start before "Have you started?" is due,
// and one later in the day for Mark done now to free the time until, and for the day's list (TodayBlocksUITests.swift).
button('Seed today now', () =>
  seed(platform.db, [
    { title: 'Mix the dough', from: -1, to: 59 },
    { title: 'Shape the dough', from: 120, to: 210 },
  ]),
);
// A block paused 22 minutes in that ran to its end ten minutes ago, as Today's browser test has it, and the next block
// starting before the 28 minutes a Resume gives back would end, so Resume brings the shift (TodayBlocksUITests.swift).
button('Seed today paused', () =>
  seed(platform.db, [{ title: 'Bake the loaf', from: 15, to: 45 }], [], [], {
    more: async (w, s) => {
      const at = (minutes: number) => toInstant(s.now + minutes * MINUTE_MS);
      const task = await w.create('task', { kind: 'project', project_id: s.project, milestone_id: s.milestone, title: 'Proof the loaf', estimate_min: 120 });
      await w.create('time_block', { task_id: task, start: at(-60), end: at(-10), tz: systemClock.zone(), started_at: at(-60), paused_at: at(-38) });
    },
  }),
);
// Five blocks that ended unanswered yesterday morning. On phone a day's own blocks ask on themselves, so the missed
// blocks sheet is for earlier days', behind the strip footer's row and its Review, and keeps two rows for a swipe down
// and Review after a row's answer and a selection's (TodayBlocksUITests.swift).
button('Seed missed yesterday', () =>
  seed(
    platform.db,
    [
      { title: 'Feed the starter', from: -200, to: -180 },
      { title: 'Mix the dough', from: -170, to: -150 },
      { title: 'Fold the dough', from: -140, to: -120 },
      { title: 'Shape the dough', from: -110, to: -90 },
      { title: 'Proof the loaf', from: -80, to: -60 },
    ].map((b) => ({ ...b, from: b.from - 24 * 60, to: b.to - 24 * 60 })),
  ),
);
// This week and the next unplanned, with one off to start from Next up. Today's card to plan is this week's until its
// last three days, then next week's, so there's a card whichever day the test runs (TodayBlocksUITests.swift).
button('Seed today unplanned', () =>
  seed(platform.db, [], [], [], {
    unplanned: true,
    more: async (w) => {
      await w.create('task', { kind: 'one_off', title: 'Buy flour', estimate_min: 30 });
    },
  }),
);
// Mix the dough picked and unplaced, Clean the banneton a one off to add from the drawer, and Shape the dough on next
// week's Tuesday at 9am, to move to another day and remove. Proof the loaf, started and running until 11:30, keeps
// Week's suggestions clear of now, so a block placed by one never asks "Have you started?" mid-test (WeekUITests.swift).
button('Seed week', () =>
  seed(platform.db, [{ title: 'Proof the loaf', from: -30, to: 90, started: true }], ['Mix the dough'], [], {
    more: async (w, s) => {
      const zone = systemClock.zone();
      await w.create('task', { kind: 'one_off', title: 'Clean the banneton', estimate_min: 60 });
      const task = await w.create('task', { kind: 'project', project_id: s.project, title: 'Shape the dough', estimate_min: 60 });
      const tuesday = addDays(thisWeek(systemClock), 8);
      await w.create('time_block', { task_id: task, start: localToInstant(tuesday, 9 * 60, zone), end: localToInstant(tuesday, 10 * 60, zone), tz: zone });
    },
  }),
);
// Feed the starter finished in a block this morning, and Shape the dough's block ended half an hour ago with no answer,
// so it asks on itself on Today's day and Done lists it under Not marked yet. Nothing is left on the day, so Today leads
// with what it came to. Neither is under the milestone, so finishing both reaches nothing more. Buy yeast was finished
// last Monday, whose day on the strip opens Done on it (ReviewUITests.swift).
button('Seed done', () =>
  seed(platform.db, [], [], [], {
    more: async (w, s) => {
      const zone = systemClock.zone();
      const at = (minutes: number) => toInstant(s.now + minutes * MINUTE_MS);
      const fed = await w.create('task', { kind: 'project', project_id: s.project, title: 'Feed the starter', estimate_min: 60, done_at: at(-120) });
      const fedBlock = await w.create('time_block', { task_id: fed, start: at(-180), end: at(-120), tz: zone });
      await w.create('block_outcome', { result: 'done', answered_at: at(-120) }, outcomeId(fedBlock));
      const shape = await w.create('task', { kind: 'project', project_id: s.project, title: 'Shape the dough', estimate_min: 60 });
      await w.create('time_block', { task_id: shape, start: at(-90), end: at(-30), tz: zone });
      await w.create('task', { kind: 'one_off', title: 'Buy yeast', done_at: localToInstant(addDays(thisWeek(systemClock), -7), 12 * 60, zone) });
    },
  }),
);
// This morning one block done and one not, and the same weekday's evening not done in each of the last five weeks, so
// the stretch shows that evening as a pattern to stop suggesting (ReviewUITests.swift).
button('Seed analytics', () =>
  seed(platform.db, [], [], [], {
    more: async (w, s) => {
      const zone = systemClock.zone();
      const task = await w.create('task', { kind: 'project', project_id: s.project, title: 'Feed the starter', estimate_min: 60 });
      const answered = async (date: LocalDate, from: number, result: 'done' | 'not') => {
        const block = await w.create('time_block', { task_id: task, start: localToInstant(date, from, zone), end: localToInstant(date, from + 60, zone), tz: zone });
        await w.create('block_outcome', { result, answered_at: nowInstant(systemClock) }, outcomeId(block));
      };
      await answered(s.on, 7 * 60, 'done');
      await answered(s.on, 8 * 60, 'not');
      for (let weeks = 1; weeks <= 5; weeks++) await answered(addDays(s.on, -7 * weeks), 19 * 60, 'not');
    },
  }),
);
// Strength, three times a week there long ago, done twice and skipped once in each of the last four finished weeks, so
// Analytics offers to make it twice (ReviewUITests.swift).
button('Seed practices', () =>
  seed(platform.db, [], [], [], {
    more: async (w, s) => {
      const zone = systemClock.zone();
      const practice = await w.automatic.create('practice', { title: 'Strength', target_min: 135, sessions: 3, per: 'week', state: 'active' });
      for (let weeks = 1; weeks <= 4; weeks++) {
        for (const [day, result] of ['done', 'done', 'not'].entries()) {
          const date = addDays(addWeeks(weekStart(s.on), -weeks), day);
          const block = await w.create('time_block', { practice_id: practice, start: localToInstant(date, 7 * 60, zone), end: localToInstant(date, 7 * 60 + 45, zone), tz: zone });
          await w.create('block_outcome', { result: result as 'done' | 'not', logged_min: result === 'done' ? 45 : 0, answered_at: nowInstant(systemClock) }, outcomeId(block));
        }
      }
    },
  }),
);
// A block that ended half an hour ago with no answer, so Today asks about it at once and, put off, keeps a Review row,
// which away dates for today take away (SettingsUITests.swift).
button('Seed settings missed', () => seed(platform.db, [{ title: 'Feed the starter', from: -90, to: -30 }]));

/**
 * A two-hour task with a block at a clock time on the seeded day, in minutes after midnight, so the reminder tests can
 * match the labels Today gives blocks whole. The seeded app's day starts at 10am, and the seed runs a minute or two in.
 */
async function blockAt(w: Writer, s: Seeded, title: string, from: number, to: number, fields: Fields<'time_block'> = {}): Promise<string> {
  const zone = systemClock.zone();
  const task = await w.create('task', { kind: 'project', project_id: s.project, milestone_id: s.milestone, title, estimate_min: 120 });
  return w.create('time_block', { task_id: task, start: localToInstant(s.on, from, zone), end: localToInstant(s.on, to, zone), tz: zone, ...fields });
}

/** A practice of the session's length, every day, with a session at a clock time on the seeded day. */
async function practiceAt(w: Writer, s: Seeded, title: string, from: number, to: number): Promise<void> {
  const zone = systemClock.zone();
  const practice = await w.create('practice', { title, target_min: to - from, per: 'day', state: 'active' });
  await w.create('time_block', { practice_id: practice, start: localToInstant(s.on, from, zone), end: localToInstant(s.on, to, zone), tz: zone });
}

// Shape the dough at 10:10, so its start is the app's soonest reminder; next week's planning block at 10:50, its week
// left unplanned so the block reminds; and Bake the loaf at 11:30 (RemindersUITests.swift).
button('Seed reminders start', () =>
  seed(platform.db, [], [], [], {
    more: async (w, s) => {
      const zone = systemClock.zone();
      const week = addWeeks(thisWeek(systemClock), 1);
      await blockAt(w, s, 'Shape the dough', 610, 640);
      await w.set('week_plan', weekPlanId(week), { finished_at: null });
      await w.create('task', { kind: 'planning', title: weekPlanningTitle(week), plans: [`week:${week}`], estimate_min: 30 }, weekPlanningId(week));
      await w.create('time_block', { task_id: weekPlanningId(week), start: localToInstant(s.on, 650, zone), end: localToInstant(s.on, 680, zone), tz: zone });
      await blockAt(w, s, 'Bake the loaf', 690, 720);
    },
  }),
);
// Shape the dough began at 9:54 unstarted, so with the usual 5-minute check-in Today asks at once, while with 15 minutes
// its check-in is still to come, at 10:09. Bake the loaf follows at 10:40 (RemindersUITests.swift).
button('Seed reminders check-in', () =>
  seed(platform.db, [], [], [], {
    more: async (w, s) => {
      await blockAt(w, s, 'Shape the dough', 594, 624);
      await blockAt(w, s, 'Bake the loaf', 640, 670);
    },
  }),
);
// Proof the loaf, started at 9:40 and paused at 9:50, so its one still-paused reminder at 10:20 is the soonest; then two
// practice sessions under way later in the morning, Stretch at 10:30 and Walk at 10:50 (RemindersUITests.swift).
button('Seed reminders paused', () =>
  seed(platform.db, [], [], [], {
    more: async (w, s) => {
      const zone = systemClock.zone();
      await blockAt(w, s, 'Proof the loaf', 580, 660, { started_at: localToInstant(s.on, 580, zone), paused_at: localToInstant(s.on, 590, zone) });
      await practiceAt(w, s, 'Stretch', 630, 645);
      await practiceAt(w, s, 'Walk', 650, 660);
    },
  }),
);
// Planning next week, with this week and the stretch planned: two picks waiting for it, a practice whose Monday session
// is already placed, and one item in the Inbox. Next week's days are all ahead whatever weekday the clock lands on. The
// block in two hours brings the notification question at launch, before any test step it could cover
// (PlanningUITests.swift).
button('Seed planning next week', () =>
  seed(platform.db, [{ title: 'Feed the starter', from: 120, to: 150 }], [], [], {
    unplanned: true,
    more: async (w, s) => {
      const week = thisWeek(systemClock);
      const next = addWeeks(week, 1);
      const zone = systemClock.zone();
      await updateSettings(w, { plan_stretch: { last_planned: nextStretch(await getSettings(w.sql), s.on).start } });
      await w.create('week_plan', { week_start: week, finished_at: nowInstant(systemClock) }, weekPlanId(week));
      for (const [title, minutes] of [
        ['Mix the dough', 120],
        ['Shape the loaf', 60],
      ] as const) {
        const task = await w.create('task', { kind: 'project', project_id: s.project, milestone_id: s.milestone, title, estimate_min: minutes });
        await setWeekPick(w, next, task, minutes);
      }
      const practice = await w.create('practice', { title: 'Morning stretch', target_min: 30, per: 'day', days: [0], preferred_times: [420], state: 'active' });
      await w.create('time_block', { practice_id: practice, start: localToInstant(next, 420, zone), end: localToInstant(next, 450, zone), tz: zone });
      await w.create('task', { kind: 'inbox', title: 'Buy rye flour' });
    },
  }),
);
// Every six weeks, with this stretch planned and ending in four days, so planning the next, 5 to 46 days out, is due on
// any date. Shape the first loaf falls inside it, and Share a loaf after it, before its project ends. The block in two
// hours brings the notification question at launch, before planning's own block could (PlanningUITests.swift).
button('Seed planning stretch', () =>
  seed(platform.db, [{ title: 'Feed the starter', from: 120, to: 150 }], [], [], {
    more: async (w, s) => {
      const anchor = addDays(s.on, -37);
      await updateSettings(w, { plan_cadence: { every: 6, unit: 'weeks', anchor }, plan_stretch: { last_planned: anchor } });
      await w.create('milestone', { project_id: s.project, title: 'Shape the first loaf', due: addDays(s.on, 20), added_on: s.on });
      await w.create('milestone', { project_id: s.project, title: 'Share a loaf', due: addDays(s.on, 60), added_on: s.on });
    },
  }),
);
// Nothing planned, neither this week nor any stretch. The block in two hours brings the notification question at launch
// (PlanningUITests.swift).
button('Seed planning nothing planned', () => seed(platform.db, [{ title: 'Feed the starter', from: 120, to: 150 }], [], [], { unplanned: true }));
// The performance runner's data and numbers (PerfUITests, scripts/test-perf-ios.sh): a year of history ending now, as a
// sync would apply it and the app's first launch would then leave it, so no timed launch does that launch's one-off
// expiry work; the app's measures kept from now on; and then what it kept, by name, with the app's peak memory in the
// run before this page's, the session that was timed.
button('Seed year', async () => {
  await applyAsLaunched(platform.db, historyChanges({ weeks: 52, now: Date.now() }), systemClock, __CHECKS_RETENTION__);
  return 'seeded';
});
button('Keep measures', async () => {
  localStorage.setItem(KEEP, '1');
  localStorage.removeItem(KEPT);
  return 'keeping';
});
button('Measures', async () => {
  const kept = JSON.parse(localStorage.getItem(KEPT) ?? '[]') as [string, number][];
  const byName: Record<string, number[]> = {};
  for (const [name, value] of kept) (byName[name] ??= []).push(value);
  const previous = (await platform.diagnostics?.snapshot())?.previous;
  return `measures:${JSON.stringify({ measures: byName, peakMb: previous ? Math.round(previous.peak / 1048576) : null, warnings: previous?.warnings ?? null })}`;
});
// The battery run's data (PerfUITests, scripts/test-perf-ios.sh): a year of history, a block half an hour out for the
// busy minute to move, and a sign-in, as auth.ts keeps one, to the stand-in API the script starts, which takes any token.
// Then what the app noted as it left the screen and came back, in the run before this page's.
button('Seed battery', async () => {
  await applyRemote(platform.db, historyChanges({ weeks: 52, now: Date.now() }));
  await seed(platform.db, [{ title: 'Shape the loaf', from: 30, to: 90 }]);
  const token = ['e30', btoa(JSON.stringify({ sub: 'battery-user' })).replace(/=+$/, ''), 'signature'].join('.');
  await platform.tokens.set('auth.session', JSON.stringify({ access_token: token, refresh_token: null, expires_at: Date.now() + 86_400_000 }));
  return 'battery seeded';
});
button('Battery', async () => `battery:${JSON.stringify(await Checks.batteryMarks())}`);
// Today and Week on what the app synced, for the history-scale test (scripts/test-history.sh).
button('History', async () => `history:${JSON.stringify(await timeHistoryQueries(platform.db))}`);
// Search's list and an FTS5 index timed on the five-year history in a database of its own, landed in pages as a first
// sync lands it, so CI's iPhone measures them on every run (NativeUITests), not only the history-scale test.
button('Search', async () => {
  const db = await openDb(await capacitorSqlDriver('search-check'));
  try {
    await db.run('DELETE FROM records');
    const changes = historyChanges();
    for (let i = 0; i < changes.length; i += 5000) await applyRemote(db, changes.slice(i, i + 5000));
    await refreshStatistics(db);
    return `search:${JSON.stringify(await timeSearch(db))}`;
  } finally {
    await db.close();
  }
});
log('ready');
// On the app's console too, where scripts/test-ios.sh waits for it as it warms up a new Simulator.
console.info('native-checks ready');
// The checks a UI test's launch names (MULTISCALE_CHECKS_RUN, which the debug build hands the page), run in order, each
// once the one before has logged, as if tapped: a test's setup, such as Erase and a seed, then needs no tap.
for (const label of (window as { multiscaleChecksRun?: string[] }).multiscaleChecksRun ?? []) {
  const run = checks.get(label);
  if (!run) log(`${label} failed: no such check`);
  else await runCheck(label, run);
}
