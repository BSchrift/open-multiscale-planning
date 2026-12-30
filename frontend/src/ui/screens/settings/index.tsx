import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import type { FormEvent, KeyboardEvent as ReactKeyboardEvent, ReactNode, RefObject } from 'react';
import { availableHours } from '../../../core/capacity';
import type { Clock } from '../../../core/clock';
import { addWeeks, formatDate, formatMinutes, formatTime, localDate, nowInstant, thisWeek, today } from '../../../core/dates';
import type { Sql } from '../../../core/db';
import { diagnosticLog, diagnosticReport, MAX_LOG_AGE_DAYS } from '../../../core/diagnosticLog';
import { applyPlanChange, cadenceLabel } from '../../../core/plan';
import { addAwayDates, awayError, awayMessage } from '../../../core/setTimes';
import { CALENDAR_ID, getRecord, getSettings, listRecords, updateSettings } from '../../../core/records';
import { PAUSE_REMINDER_MIN } from '../../../core/reminders';
import { slotContext } from '../../../core/slots';
import { isSignedOut, syncStatus } from '../../../core/sync';
import { recorded } from '../../../core/undo';
import type { SyncErrorCode } from '../../../core/sync';
import type { AppPlace, UpdateStatus, Updater } from '../../../core/updates';
import type { CalendarMode, Fields, Instant, ReminderSettings } from '../../../core/types';
import { downloadFile } from '../../../platform/download';
import { DEFAULT_SHORTCUT, shortcutFromKeys, shortcutLabel } from '../../../platform/shortcut';
import type { BrowserPermission } from '../../../platform/types';
import { setAppearance, useAppearance } from '../../app/appearance';
import { useCaptureShortcut } from '../../app/captureShortcut';
import { useDiagnostics } from '../../app/diagnostics';
import { useDrawn } from '../../app/drawn';
import { HEADS_UP_MINUTES, useHeadsUp, useHeadsUpMinState, useHeadsUpOn } from '../../app/headsUp';
import { useProcessKeys } from '../../app/processKeys';
import type { Layout, ScreenProps } from '../../app/registry';
import { useNav } from '../../app/nav';
import { useApp, useMutation, useQuery, useToday } from '../../app/store';
import { EstimateSlider } from '../../components/EstimateSlider';
import { HowToUpdate } from '../../components/HowToUpdate';
import { Pill } from '../../components/Pill';
import type { PillTone } from '../../components/Pill';
import { useToast } from '../../components/Toast';
import { DeleteAccountPage, ExportButton } from './AccountData';
import { UnavailableList } from './Availability';
import { LicensesPage } from './Licenses';
import { RetentionPage } from './Retention';
import { EraseButton, SignOutButton } from './SignOut';
import { TagsPage, TagsRow, TagsSection } from './Tags';
import { useCalendarCall } from './useCalendarCall';
import './settings.css';
import { Button } from '../../components/ds/Button';
import { Checkbox } from '../../components/ds/Checkbox';
import { Fold } from '../../components/ds/Fold';

function Section(props: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section className="stack8" aria-labelledby={id}>
      <h2 id={id}>{props.title}</h2>
      <div className="card stack8">{props.children}</div>
    </section>
  );
}

/** '1:30pm' today, 'Oct 30, 10am' on another day. */
function when(at: Instant, clock: Clock): string {
  const date = localDate(at, clock.zone());
  const time = formatTime(at, clock.zone());
  return date === today(clock) ? time : `${formatDate(date)}, ${time}`;
}

const SYNC_STATE: Record<SyncErrorCode, { pill: string; tone: PillTone; line: string }> = {
  offline: { pill: 'Offline', tone: 'grey', line: "Your changes are kept and sync when you're back online." },
  sign_in_expired: { pill: 'Signed out', tone: 'amber', line: 'Sign in to sync your devices. Your work here is kept.' },
  sign_in_failed: { pill: 'Signed out', tone: 'amber', line: "Sign-in didn't finish. Try again." },
  clock_ahead: { pill: 'Not synced', tone: 'red', line: "This device's clock is ahead. Set the right time to sync." },
  other_account: { pill: 'Not synced', tone: 'red', line: 'This device has data from another account. Erase it to sign in, or sign out to keep it.' },
  too_large: { pill: 'Partly synced', tone: 'amber', line: 'One item is too long to sync. Everything else syncs, and it will too once shortened.' },
  account_deleted: { pill: 'Account deleted', tone: 'grey', line: 'Your account and its data were deleted, and erased from this device.' },
  update_required: { pill: 'Not synced', tone: 'red', line: 'Update Multiscale to sync.' },
  error: { pill: 'Not synced', tone: 'red', line: "Sync didn't work. It will try again." },
};

const noSyncs = () => () => {};

function Account(props: { layout: Layout }) {
  const { sync, clock, history, platform } = useApp();
  const nav = useNav();
  // Signing out of a browser clears it. The apps keep the plan on the device.
  const browser = platform.kind === 'web';
  const { data: status } = useQuery((sql) => syncStatus(sql), [], { status: true });
  // Each card reads its own data, and this one is at the top.
  useDrawn('nav.settings', !!status);
  // Any sync, the button's or one the app started, so pressing it then never asks for a second.
  const syncing = useSyncExternalStore(sync?.onSyncing ?? noSyncs, () => sync?.syncing() ?? false);
  // A sign out under way keeps its button, though its last sync may find that the sign-in has run out.
  const [leaving, setLeaving] = useState(false);
  if (!status) return null;
  // A code this build doesn't know, written by a newer one before a switch back to this, reads as any other failure.
  const state = status.lastError
    ? (SYNC_STATE[status.lastError] ?? SYNC_STATE.error)
    : status.lastSyncAt
      ? { pill: 'Synced', tone: 'green' as const, line: null }
      : { pill: 'Not synced yet', tone: 'grey' as const, line: null };
  const signedOut = isSignedOut(status);
  const btn = { size: 'compact' as const };
  const syncNow = (
    <Button {...btn} type="button" disabled={syncing} onClick={() => void sync?.syncNow()}>
      {syncing ? 'Syncing…' : 'Sync now'}
    </Button>
  );
  return (
    <Section title="Account">
      <div className={props.layout === 'phone' ? 'stack8' : 'setrow'}>
        <div className="stack8">
          <div>
            <Pill tone={state.tone}>{state.pill}</Pill>
          </div>
          {state.line && <span className="small">{state.line}</span>}
          {status.lastSyncAt && <span className="small quiet">{`Last synced ${when(status.lastSyncAt, clock)}`}</span>}
        </div>
        {sync && (
          <div className="row">
            {signedOut && !leaving ? (
              <>
                <Button {...btn} variant="primary" type="button" onClick={() => void sync.signIn()}>
                  Sign in
                </Button>
                {browser && status.lastSyncAt && <EraseButton size="compact" />}
              </>
            ) : browser ? (
              <SignOutButton onBusy={setLeaving}>{syncNow}</SignOutButton>
            ) : (
              <>
                {syncNow}
                <Button
                  {...btn}
                  type="button"
                  onClick={() => {
                    history.clear();
                    void sync.signOut();
                  }}
                >
                  Sign out
                </Button>
              </>
            )}
          </div>
        )}
      </div>
      {sync && !signedOut && status.lastSyncAt && (
        <div className={props.layout === 'phone' ? 'stack8' : 'setrow'}>
          <span className="small">Your data, and your account.</span>
          <div className="row">
            <ExportButton layout={props.layout} />
            <Button
              {...btn}
              variant="destructive"
              className={props.layout === 'phone' ? 'grow' : undefined}
              type="button"
              onClick={() => nav.go('settings', { page: 'delete-account' })}
            >
              Delete my account and data
            </Button>
          </div>
        </div>
      )}
    </Section>
  );
}

async function hoursSummary(sql: Sql, clock: Clock): Promise<string> {
  const settings = await getSettings(sql);
  const week = thisWeek(clock);
  const hours = availableHours(settings.availability, week);
  const ctx = slotContext({
    week: addWeeks(week, 1),
    availability: settings.availability,
    avoided: [],
    sources: await listRecords(sql, 'calendar_source'),
    calendar: (await getRecord(sql, 'calendar', CALENDAR_ID)) ?? null,
    blocks: [],
    clock,
  });
  const busy = ctx.busy.reduce((sum, span) => sum + span.end - span.start, 0);
  const base = `${formatMinutes(hours.project)} a week for projects and ${formatMinutes(hours.one_off)} for one offs`;
  return busy ? `${base}, before ${formatMinutes(busy)} of calendar busy time next week.` : `${base}.`;
}

function AvailableHours(props: { layout: Layout }) {
  const { data: summary } = useQuery(hoursSummary, []);
  const { data: settings } = useQuery((sql) => getSettings(sql), []);
  const setAim = useMutation((w, minutes: number) => updateSettings(w, { one_offs_weekly_aim: minutes || null }));
  return (
    <Section title="Unavailable hours">
      {summary && <p className={props.layout === 'phone' ? 'small quiet' : 'quiet'}>{summary}</p>}
      <UnavailableList layout={props.layout} />
      {settings && (
        <div className={`${props.layout === 'phone' ? 'rowline' : 'setrow'} mhead`}>
          <EstimateSlider kind="aim" label="Weekly one offs aim" noneLabel="No aim" value={settings.one_offs_weekly_aim} onChange={(m) => void setAim.run(m)} />
        </div>
      )}
    </Section>
  );
}

function Cadence(props: { layout: Layout }) {
  const nav = useNav();
  const { data: settings } = useQuery((sql) => getSettings(sql), []);
  if (!settings) return null;
  const go = (
    <Button size="compact" type="button" onClick={() => nav.go('plan', { cadence: 'edit' })}>
      {settings.plan_cadence ? 'Change planning cadence' : 'Set your planning cadence'}
    </Button>
  );
  const label = <span>{cadenceLabel(settings.plan_cadence)}</span>;
  return (
    <Section title="Planning cadence">
      {props.layout === 'phone' ? (
        <>
          {label}
          {go}
        </>
      ) : (
        <div className="row">
          {label}
          {go}
        </div>
      )}
    </Section>
  );
}

const CALENDAR_ERRORS: Record<string, string> = {
  calendar_revoked: 'Google access was removed. Connect again.',
  calendar_rate_limited: 'Google asked to slow down. It will try again soon.',
  calendar_failed: "Couldn't read your calendars. It will try again.",
  too_many_events: 'Some events were left out. There were too many to read.',
};

function Calendar(props: { layout: Layout }) {
  const { sync, clock } = useApp();
  const { busy, call } = useCalendarCall();
  const { data } = useQuery(
    async (sql) => ({
      calendar: await getRecord(sql, 'calendar', CALENDAR_ID),
      sources: (await listRecords(sql, 'calendar_source')).sort((a, b) => a.name.localeCompare(b.name)),
    }),
    [],
  );
  const setMode = useMutation((w, id: string, mode: CalendarMode) => w.set('calendar_source', id, { mode }));
  const [confirming, setConfirming] = useState(false);
  if (!data) return null;
  const { calendar, sources } = data;
  const phone = props.layout === 'phone';
  const btn = { size: 'compact' as const };
  const error = calendar?.last_error ? (CALENDAR_ERRORS[calendar.last_error] ?? "Couldn't read your calendars. It will try again.") : null;
  return (
    <Section title="Google Calendar">
      <div className={phone ? 'stack8' : 'setrow'}>
        {calendar?.connected ? (
          <div>
            <div>Connected. Blocks go to your Time blocks calendar.</div>
            {calendar.synced_at && <div className="small quiet">{`Last pushed ${when(calendar.synced_at, clock)}`}</div>}
          </div>
        ) : (
          <span>Not connected.</span>
        )}
        {sync && (
          <div className="row">
            {calendar?.connected ? (
              <>
                <Button {...btn} type="button" disabled={busy} onClick={() => void call(sync.refreshCalendar)}>
                  Refresh
                </Button>
                <Button {...btn} variant="destructive" type="button" disabled={busy} aria-expanded={confirming} onClick={() => setConfirming(!confirming)}>
                  Disconnect
                </Button>
              </>
            ) : (
              <Button {...btn} variant="primary" type="button" disabled={busy} onClick={() => void call(sync.connectCalendar)}>
                Connect
              </Button>
            )}
          </div>
        )}
      </div>
      <Fold open={!!sync && !!calendar?.connected && confirming} className="stack8">
          <p>Your blocks stay here, and the Time blocks calendar is removed from Google. You can connect again any time.</p>
          <div className="row">
            <Button
              {...btn} variant="destructive" filled
              type="button"
              disabled={busy}
              onClick={() => sync && void call(sync.disconnectCalendar).then(() => setConfirming(false))}
            >
              Disconnect Google Calendar
            </Button>
            <Button {...btn} type="button" onClick={() => setConfirming(false)}>
              Cancel
            </Button>
          </div>
      </Fold>
      {error && (
        <div className="attn warn" role="status">
          {error}
        </div>
      )}
      {calendar?.connected && sources.length > 0 && (
        <>
          <h3>Your calendars</h3>
          {sources.map((s) => (
            <div key={s.id} className={phone ? 'rowline' : 'setrow'}>
              <label htmlFor={`cal-${s.id}`}>{s.name}</label>
              <select id={`cal-${s.id}`} className="field" value={s.mode} onChange={(event) => void setMode.run(s.id, event.target.value as CalendarMode)}>
                <option value="block">Blocks my time</option>
                <option value="info">Just information</option>
                <option value="ignore">Ignore</option>
              </select>
            </div>
          ))}
          <p className="small quiet">
            Blocks my time: planning avoids its events. Just information: its events show in the Week view, but planning ignores them and you can
            schedule over them. Ignore: not shown anywhere.
          </p>
        </>
      )}
    </Section>
  );
}

function Away(props: { layout: Layout }) {
  const { clock } = useApp();
  const toast = useToast();
  const day = useToday();
  const ids = useId();
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const { data: periods } = useQuery(
    async (sql) => (await listRecords(sql, 'away_period')).filter((a) => a.end >= day).sort((a, b) => a.start.localeCompare(b.start)),
    [day],
  );
  // Practice sessions on the new dates come off, as nothing is placed or asks on a day away.
  // Each comes back with what it wrote, for the undo history.
  const add = useMutation(async (w, start: string, end: string) => {
    const added = await addAwayDates(w, start, end, clock);
    return { off: added.off, ...(await recorded(w.sql, { writes: added.writes })) };
  });
  const setAway = useMutation(async (w, id: string, fields: Fields<'away_period'>) => recorded(w.sql, await applyPlanChange(w, { writes: [{ type: 'away_period', id, fields }] })));
  const phone = props.layout === 'phone';
  const remove = async (id: string, text: string) => {
    const done = await setAway.run(id, { deleted_at: nowInstant(clock) });
    if (done) toast.show(`Removed away dates ${text}.`, { step: { name: 'Remove', subject: { type: 'away_period', id }, ...done }, focusUndo: true });
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const error = awayError(from, to);
    if (error) {
      toast.show(error);
      return;
    }
    const added = await add.run(from, to);
    if (added) {
      setFrom('');
      setTo('');
      const { off, ...done } = added;
      // The away period it made, which its reverse deletes.
      const subject = { type: 'away_period' as const, id: done.reverse.writes.find((r) => r.type === 'away_period')!.id };
      toast.show(awayMessage(from, to, off), { step: { name: 'Add', subject, ...(off ? { words: awayMessage(from, to, 0) } : {}), ...done } });
    }
  };
  return (
    <Section title="Away dates">
      <form className={phone ? 'stack8' : 'row'} onSubmit={(event) => void submit(event)}>
        <label className="small quiet" htmlFor={`${ids}f`}>
          From
        </label>
        <input id={`${ids}f`} className="field" type="date" value={from} onChange={(event) => setFrom(event.target.value)} />
        <label className="small quiet" htmlFor={`${ids}t`}>
          {phone ? 'To' : 'to'}
        </label>
        <input id={`${ids}t`} className="field" type="date" value={to} onChange={(event) => setTo(event.target.value)} />
        <Button type="submit">
          Add
        </Button>
      </form>
      {periods?.map((a) => {
        const text = `${formatDate(a.start)} to ${formatDate(a.end)}`;
        return (
          <div key={a.id} className={phone ? 'rowline' : 'setrow'}>
            <div className="between">
              <span>{text}</span>
              <Button size="compact" type="button" aria-label={`Remove ${text}`} onClick={() => void remove(a.id, text)}>
                Remove
              </Button>
            </div>
          </div>
        );
      })}
      <p className="small quiet">Reminders are muted, practices aren't placed, and pace and reliability exclude these dates.</p>
    </Section>
  );
}

/** In a browser: whether this site may show notifications, with Turn on, which asks it, while that's undecided. */
function BrowserNotifications(props: { permission: BrowserPermission; row: string; onAllowed(): void }) {
  const { permission } = props;
  const state = useSyncExternalStore(permission.onChange, permission.state);
  if (state === 'granted') return null;
  if (state === 'denied') {
    return (
      <div className={props.row}>
        <span>Notifications are blocked in this browser's settings</span>
      </div>
    );
  }
  const turnOn = async () => {
    await permission.ask();
    if (permission.state() === 'granted') props.onAllowed();
  };
  return (
    <div className={props.row}>
      <span>Notifications are off in this browser</span>
      <Button size="compact" type="button" aria-label="Turn on notifications" onClick={() => void turnOn()}>
        Turn on
      </Button>
    </div>
  );
}

/** The heads-up before blocks start and end, kept on this device. */
function HeadsUp(props: { row: string; switchRef: RefObject<HTMLInputElement | null> }) {
  const [on, setOn] = useHeadsUpOn();
  const lead = useHeadsUp();
  const [, setMin] = useHeadsUpMinState();
  const id = useId();
  const before = `${lead ?? HEADS_UP_MINUTES[0]} minutes`;
  return (
    <div className={props.row}>
      <label className="taskrow">
        <Checkbox ref={props.switchRef} checked={on} onChange={() => setOn(!on)} />
        <span>Notify before block start and end</span>
      </label>
      <p className="small quiet">For this device only.</p>
      {lead && (
        <div className="stack8 delay">
          <div className="between">
            <label className="small quiet" htmlFor={id}>
              Before
            </label>
            <span className="strong" aria-hidden>
              {before}
            </span>
          </div>
          <input
            id={id}
            type="range"
            min={HEADS_UP_MINUTES[0]}
            max={HEADS_UP_MINUTES.at(-1)}
            step={5}
            value={lead}
            aria-label="Before block start and end"
            aria-valuetext={before}
            onChange={(event) => setMin(Number(event.target.value))}
          />
        </div>
      )}
    </div>
  );
}

function Reminders(props: { layout: Layout }) {
  const { platform } = useApp();
  const { data: settings } = useQuery((sql) => getSettings(sql), []);
  const id = useId();
  const headsUp = useRef<HTMLInputElement>(null);
  const set = useMutation(async (w, patch: Partial<ReminderSettings>) => {
    const { reminders } = await getSettings(w.sql);
    await updateSettings(w, { reminders: { ...reminders, ...patch } });
  });
  if (!settings) return null;
  const r = settings.reminders;
  const row = props.layout === 'phone' ? 'rowline' : 'setrow';
  const browser = platform.notifications.permission;
  const toggle = (key: 'block_start' | 'check_in' | 'block_end', label: string) => (
    <label className="taskrow">
      <Checkbox checked={r[key]} onChange={() => void set.run({ [key]: !r[key] })} />
      <span>{label}</span>
    </label>
  );
  const delay = `${r.check_in_delay_min} minutes`;
  return (
    <Section title="Reminders">
      {browser && <BrowserNotifications permission={browser} row={row} onAllowed={() => headsUp.current?.focus()} />}
      {/* A browser that can't show a page's notifications gets no heads-up. */}
      {(platform.kind !== 'web' || browser) && <HeadsUp row={row} switchRef={headsUp} />}
      <div className={row}>{toggle('block_start', 'Notify at block start')}</div>
      <div className={row}>
        {toggle('check_in', "Ask if I've started, unless I already tapped Start")}
        {r.check_in && <p className="small quiet">{`A paused block also gets one reminder after ${PAUSE_REMINDER_MIN} minutes.`}</p>}
        {r.check_in && (
          <div className="stack8 delay">
            <div className="between">
              <label className="small quiet" htmlFor={id}>
                After
              </label>
              <span className="strong">{delay}</span>
            </div>
            <input
              id={id}
              type="range"
              min={5}
              max={15}
              step={5}
              value={r.check_in_delay_min}
              aria-valuetext={delay}
              onChange={(event) => void set.run({ check_in_delay_min: Number(event.target.value) })}
            />
          </div>
        )}
      </div>
      <div className={row}>{toggle('block_end', 'Ask at block end')}</div>
      <div className={row}>
        <label className="taskrow">
          <Checkbox checked={r.planning !== false} onChange={() => void set.run({ planning: r.planning === false })} />
          <span>Remind me when next week's planning has no time</span>
        </label>
      </div>
    </Section>
  );
}

const APPEARANCES = [
  ['system', 'System'],
  ['light', 'Light'],
  ['dark', 'Dark'],
] as const;

function Appearance(props: { layout: Layout }) {
  const appearance = useAppearance();
  return (
    <Section title="Appearance">
      <div className="row" role="group" aria-label="Appearance">
        {APPEARANCES.map(([value, label]) => (
          <button
            key={value}
            type="button"
            className={`dchip${appearance === value ? ' on' : ''}`}
            aria-pressed={appearance === value}
            onClick={() => setAppearance(value)}
          >
            {label}
          </button>
        ))}
      </div>
      <p className={props.layout === 'phone' ? 'small quiet' : 'quiet'}>System follows this device's light or dark setting. Kept on this device only.</p>
    </Section>
  );
}

/** Desktop: whether Process and Today's P take single keys. Off, Option or Alt with the key still works. */
function ProcessKeys() {
  const [on, set] = useProcessKeys();
  return (
    <Section title="Keyboard">
      <div className="setrow">
        <label className="taskrow">
          <Checkbox checked={on} onChange={() => set(!on)} />
          <span>Single-key shortcuts</span>
        </label>
      </div>
      <p className="quiet">
        Keys such as S to skip in Process and P to pause on Today work on their own, away from a field. Off, hold Option or Alt with the key, so speech input
        can't press them.
        For this device only.
      </p>
    </Section>
  );
}

/** Opens the Data retention page, which says what's kept and for how long. */
function DataRetention(props: { layout: Layout }) {
  const nav = useNav();
  return (
    <Section title="Data retention">
      <div className={props.layout === 'phone' ? 'stack8' : 'setrow'}>
        <span className={props.layout === 'phone' ? 'small' : undefined}>How long your history is kept before it's removed.</span>
        <Button size="compact" type="button" onClick={() => nav.go('settings', { page: 'retention' })}>
          Data retention
        </Button>
      </div>
    </Section>
  );
}

/**
 * Whether this device reports how the app runs, and its recent errors and syncs as a file, for looking into a problem
 * (core/diagnosticLog.ts).
 */
function Diagnostics(props: { layout: Layout }) {
  const { platform, db, clock, sync } = useApp();
  const [reports, setReports] = useDiagnostics();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const phone = props.layout === 'phone';
  const row = phone ? 'rowline' : 'setrow';
  const toggle = () => {
    const next = reports.on ? { on: false } : { on: true, since: nowInstant(clock).slice(0, 10) };
    setReports(next);
    sync?.setReports(next);
  };
  const save = async () => {
    setBusy(true);
    try {
      const text = await diagnosticReport(db, diagnosticLog, { userAgent: navigator.userAgent });
      await (platform.saveFile ?? downloadFile)(`multiscale-diagnostics-${today(clock)}.json`, text);
    } catch (error) {
      console.error('Exporting the diagnostic log failed', error);
      toast.show("Couldn't export the diagnostic log. Try again.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Section title="Diagnostics">
      <div className={row}>
        <div>
          <label className="taskrow">
            <Checkbox checked={reports.on} onChange={toggle} />
            <span>Send diagnostics</span>
          </label>
          <p className="small quiet">How the app runs on this device.</p>
        </div>
      </div>
      <div className={row}>
        <span className={phone ? 'small' : undefined}>{`This device's errors and syncs from the last ${MAX_LOG_AGE_DAYS} days.`}</span>
        <Button size="compact" type="button" disabled={busy} onClick={() => void save()}>
          Export diagnostic log
        </Button>
      </div>
    </Section>
  );
}

const UPDATE_LINE: Record<UpdateStatus['state'], string | null> = {
  idle: null,
  checking: 'Checking…',
  current: 'Up to date.',
  failed: "Couldn't check for updates. It tries again later.",
  ready: 'An update is ready. It starts the next time Multiscale opens.',
  'needs-app': 'Version {v} needs a new version of the app.',
  'app-downloading': 'Downloading an update… {p}%',
  'app-ready': 'An update is ready. It installs the next time Multiscale quits or your Mac restarts.',
};
/** A Mac app from before it could replace itself. The iPhone gets its app from TestFlight. */
const NEEDS_MAC_APP = "This update needs the new Mac app. It's the last one you install by hand.";
const RESTART_NOTE = 'Multiscale closes and opens again in a few seconds.';

type UpdateAction = 'restart' | 'move' | 'install' | 'dmg' | 'how-to';
interface UpdateCard {
  line: string;
  /** Says how app updates work, wherever it's true. */
  how?: boolean;
  note?: string;
  actions: UpdateAction[];
  /** Check for updates, only where it can do something. */
  check: boolean;
}

/** What Settings says and offers for each state of a Mac app that replaces itself. */
function appCard(status: UpdateStatus, place: AppPlace | null): UpdateCard | null {
  const failure = status.state === 'failed' ? status.failure : null;
  if (failure === 'read-only' || (place && (place.kind === 'disk-image' || place.kind === 'translocated') && ['idle', 'checking', 'current'].includes(status.state))) {
    const where = status.state === 'failed' ? status.place : place?.kind;
    const line =
      where === 'translocated'
        ? "Multiscale can't update itself from where it's running."
        : failure
          ? "Multiscale can't update itself while it runs from the disk image."
          : "Multiscale is running from the disk image, so it can't update itself or open when you log in.";
    return { line, actions: ['move'], check: true };
  }
  switch (failure ?? status.state) {
    case 'idle':
    case 'checking':
    case 'current':
      return { line: UPDATE_LINE[status.state]!, how: true, actions: [], check: true };
    case 'app-downloading':
      return { line: UPDATE_LINE['app-downloading']!.replace('{p}', String(status.state === 'app-downloading' ? status.percent : 0)), how: true, actions: [], check: false };
    case 'app-ready':
      return { line: UPDATE_LINE['app-ready']!, note: RESTART_NOTE, actions: ['restart'], check: false };
    case 'needs-admin':
      return { line: "Updating Multiscale needs an administrator's password. Update the app asks macOS for it, then restarts Multiscale.", actions: ['install', 'dmg'], check: false };
    case 'older-app':
      return { line: "You're using an older version of the app. It stays on this version until you choose Update the app.", actions: ['install'], check: true };
    case 'app-download':
      return { line: "Couldn't download the update. It tries again later.", how: true, actions: status.state === 'failed' && (status.failures ?? 0) >= 3 ? ['dmg'] : [], check: true };
    case 'app-space':
      return { line: "Couldn't download the update: this Mac is out of space. It tries again later.", how: true, actions: [], check: true };
    case 'app-signature':
    case 'app-mismatch':
      return { line: "The update didn't pass its safety check, so it wasn't installed. It tries again with the next update.", how: true, actions: ['dmg'], check: true };
    case 'app-install':
      return { line: "The update didn't install. It tries again the next time Multiscale quits.", how: true, actions: ['restart', 'dmg'], check: false };
    default:
      return null;
  }
}

/** Desktop: the keys that open capture from anywhere. Change listens for the next keys pressed. */
function CaptureKeys() {
  const { shortcut, change } = useCaptureShortcut();
  const [listening, setListening] = useState(false);
  const [said, setSaid] = useState('');
  if (!shortcut) return null;
  const choose = async (accelerator: string) => {
    setListening(false);
    const label = shortcutLabel(accelerator);
    setSaid((await change(accelerator)) ? `Capture opens with ${label} now.` : `${label} is taken by another app. Try other keys.`);
  };
  const onKeyDown = (event: ReactKeyboardEvent) => {
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Escape') return setListening(false);
    const accelerator = shortcutFromKeys(event);
    if (accelerator) void choose(accelerator);
  };
  return (
    <Section title="Capture shortcut">
      <div className="setrow">
        <div className="stack8">
          <span>
            Opens capture from anywhere: <span className="strong">{shortcutLabel(shortcut.accelerator)}</span>
          </span>
          {!shortcut.registered && <span className="small">Another app is using these keys, so they don't open capture. Choose others.</span>}
          <span className="small quiet" role="status">
            {said}
          </span>
        </div>
        <div className="row">
          {listening ? (
            // Focus has to be on it to hear the keys.
            <Button variant="primary" size="compact" type="button" autoFocus onKeyDown={onKeyDown} onBlur={() => setListening(false)}>
              Press the new keys, or Escape
            </Button>
          ) : (
            <Button
              size="compact"
              type="button"
              onClick={() => {
                setSaid('');
                setListening(true);
              }}
            >
              Change
            </Button>
          )}
          {shortcut.accelerator !== DEFAULT_SHORTCUT && (
            <Button size="compact" type="button" onClick={() => void choose(DEFAULT_SHORTCUT)}>
              Use {shortcutLabel(DEFAULT_SHORTCUT)}
            </Button>
          )}
        </div>
      </div>
    </Section>
  );
}

/** Updates download by themselves; this shows where they're at and lets someone check or switch now. */
function Updates(props: { layout: Layout; updates: Updater }) {
  const { updates } = props;
  const { platform, clock } = useApp();
  const status = useSyncExternalStore(updates.subscribe, updates.status);
  const [howTo, setHowTo] = useState(false);
  const [restarting, setRestarting] = useState(false);
  const [said, setSaid] = useState('');
  const app = updates.app;
  const card = app ? appCard(status, app.place()) : null;
  const download = status.state === 'needs-app' && updates.download ? ('dmg' in status && status.dmg) || updates.download : undefined;
  const line = card?.line ?? (download ? NEEDS_MAC_APP : UPDATE_LINE[status.state]?.replace('{v}', 'version' in status ? (status.version ?? '') : ''));
  const built = app?.built();
  const how = card?.how && built ? `App built ${formatDate(localDate(built * 1000, clock.zone()))}, ${localDate(built * 1000, clock.zone()).slice(0, 4)}. Updates download by themselves and install when Multiscale quits or your Mac restarts.` : null;
  const dmg = ('dmg' in status && status.dmg) || updates.download;
  const btn = { size: 'compact' as const };
  // Ready and failures are said once as they happen; the line itself isn't live, so a download's percentages aren't read out.
  const announce = status.state === 'app-ready' || (status.state === 'failed' && !!card) ? line : '';
  useEffect(() => {
    if (announce) setSaid(announce);
  }, [announce]);
  const actions = card?.actions ?? (status.state === 'ready' ? ['restart'] : download ? ['how-to'] : []);
  const action = (kind: UpdateAction) => {
    switch (kind) {
      case 'restart':
        return (
          <Button key={kind} {...btn} variant="primary" type="button" disabled={restarting} onClick={() => {
            setRestarting(true);
            void (app && status.state !== 'ready' ? app.restart() : updates.apply());
          }}>
            {restarting ? 'Restarting…' : 'Restart to update'}
          </Button>
        );
      case 'move':
        return (
          <Button key={kind} {...btn} variant="primary" type="button" onClick={() => void app?.move()}>
            Move to Applications
          </Button>
        );
      case 'install':
        return (
          <Button key={kind} {...btn} variant="primary" type="button" onClick={() => void app?.install()}>
            Update the app
          </Button>
        );
      case 'dmg':
        return dmg ? (
          <Button key={kind} {...btn} type="button" onClick={() => void platform.openExternal(dmg)}>
            Download the app
          </Button>
        ) : null;
      case 'how-to':
        return (
          <Button key={kind} {...btn} variant="primary" type="button" onClick={() => setHowTo(true)}>
            How to update
          </Button>
        );
    }
  };
  const check = card ? card.check : true;
  return (
    <Section title="Updates">
      <div className={props.layout === 'phone' ? 'stack8' : 'setrow'}>
        <div className="stack8">
          <span>{`Version ${updates.version}`}</span>
          {line && <span className="small quiet">{line}</span>}
          {status.state === 'app-downloading' && (
            <div className="updbar" role="progressbar" aria-label="Downloading an update" aria-valuemin={0} aria-valuemax={100} aria-valuenow={status.percent}>
              <i style={{ width: `${status.percent}%` }} />
            </div>
          )}
          {card?.note && <span className="small quiet">{card.note}</span>}
          {how && <span className="small quiet">{how}</span>}
          <span className="sr" role="status">
            {said}
          </span>
        </div>
        <div className="row">
          {actions.map(action)}
          {check && (
            <Button {...btn} type="button" disabled={status.state === 'checking'} onClick={() => void updates.check()}>
              Check for updates
            </Button>
          )}
        </div>
      </div>
      {howTo && download && <HowToUpdate download={download} onClose={() => setHowTo(false)} />}
    </Section>
  );
}

export default function Screen(props: ScreenProps) {
  const { layout } = props;
  const { updates, privacyUrl } = useApp();
  const nav = useNav();
  if (props.params.page === 'retention') return <RetentionPage layout={layout} />;
  if (props.params.page === 'licenses') return <LicensesPage layout={layout} />;
  if (props.params.page === 'delete-account') return <DeleteAccountPage layout={layout} />;
  if (props.params.page === 'tags') return <TagsPage layout={layout} />;
  return (
    <div className={layout === 'phone' ? 'stack settings' : 'wrap stack32 settings'}>
      <h1>Settings</h1>
      <Account layout={layout} />
      <AvailableHours layout={layout} />
      <Cadence layout={layout} />
      <Calendar layout={layout} />
      <Away layout={layout} />
      <Reminders layout={layout} />
      <Appearance layout={layout} />
      {layout === 'phone' && <TagsRow />}
      {layout === 'desktop' && <ProcessKeys />}
      {layout === 'desktop' && <TagsSection />}
      <CaptureKeys />
      {updates && <Updates layout={layout} updates={updates} />}
      <DataRetention layout={layout} />
      <Diagnostics layout={layout} />
      {/* App Review wants the privacy policy findable in the app (guideline 5.1.1(i)). A target="_blank" link opens in the
          system browser on Electron and iOS too. */}
      <div className="row links">
        {privacyUrl && (
          <a className="small source" href={privacyUrl} target="_blank" rel="noreferrer">
            Privacy policy
          </a>
        )}
        <Button variant="link" className="small source" type="button" onClick={() => nav.go('settings', { page: 'licenses' })}>
          Open source licenses
        </Button>
      </div>
    </div>
  );
}
