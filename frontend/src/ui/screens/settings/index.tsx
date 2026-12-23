import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import type { FormEvent, KeyboardEvent as ReactKeyboardEvent, ReactNode, RefObject } from 'react';
import { availableHours } from '../../../core/capacity';
import type { Clock } from '../../../core/clock';
import { addWeeks, formatDate, formatMinutes, formatTime, localDate, nowInstant, thisWeek, today } from '../../../core/dates';
import { getMeta, META } from '../../../core/db';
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
import { buildVersion } from '../../../core/updates';
import type { AppPlace, UpdateStatus, Updater } from '../../../core/updates';
import type { CalendarMode, Fields, Instant, ReminderSettings } from '../../../core/types';
import { downloadFile } from '../../../platform/download';
import { DEFAULT_SHORTCUT, shortcutFromKeys, shortcutLabel } from '../../../platform/shortcut';
import type { Appearance as AppearanceName, NotificationAccess, PlatformKind } from '../../../platform/types';
import { setAppearance, useAppearance } from '../../app/appearance';
import { setTextSize, useTextSize } from '../../app/textSize';
import type { TextSize } from '../../app/textSize';
import { useCaptureShortcut } from '../../app/captureShortcut';
import { useHeadsUp, useHeadsUpMinState, useHeadsUpOn } from '../../app/headsUp';
import { useProcessKeys } from '../../app/processKeys';
import { noteRestart, useUpdatesRow } from '../../app/updatesRow';
import type { Layout, ScreenProps } from '../../app/registry';
import { useNav } from '../../app/nav';
import { useApp, useMutation, useQuery, useToday } from '../../app/store';
import { EstimateSlider } from '../../components/EstimateSlider';
import { HowToUpdate } from '../../components/HowToUpdate';
import { Pill } from '../../components/Pill';
import type { PillTone } from '../../components/Pill';
import { useToast } from '../../components/Toast';
import { DeleteAccountPage, ExportRow } from './AccountData';
import { UnavailableList } from './Availability';
import { RetentionPage } from './Retention';
import { TagsPage, TagsRow, TagsSection } from './Tags';
import { useCalendarCall } from './useCalendarCall';
import './settings.css';
import { Button, Keys } from '../../components/ds/Button';
import { Segmented } from '../../components/ds/Controls';
import { Card } from '../../components/ds/Layout';
import { PageRow, RowButton, SettingPart, SettingRow, SwitchRow } from './Rows';

/** One group of settings: a card with its title inside. */
function Group(props: { title: string; children: ReactNode }) {
  return (
    <Card title={props.title} className="settinggroup">
      {props.children}
    </Card>
  );
}

/** The one action filled on the page: the first that needs doing, of signing in, connecting Google Calendar and updating. */
type First = 'sign-in' | 'connect' | 'update';
function useFirst(): First {
  const { sync } = useApp();
  const { data } = useQuery(
    async (sql) => ({ out: isSignedOut(await syncStatus(sql)), calendar: await getRecord(sql, 'calendar', CALENDAR_ID) }),
    [],
    { status: true },
  );
  if (!sync || !data) return 'update';
  if (data.out) return 'sign-in';
  return data.calendar?.connected && !revoked(data.calendar) ? 'update' : 'connect';
}

const revoked = (calendar: { last_error?: string | null } | undefined) => calendar?.last_error === 'calendar_revoked';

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
  other_account: { pill: 'Not synced', tone: 'red', line: 'This device has data from another account.' },
  too_large: { pill: 'Partly synced', tone: 'amber', line: 'One item is too long to sync. Everything else syncs, and it will too once shortened.' },
  account_deleted: { pill: 'Account deleted', tone: 'grey', line: 'Your account and its data were deleted, here too.' },
  update_required: { pill: 'Not synced', tone: 'red', line: 'Update Multiscale to sync.' },
  error: { pill: 'Not synced', tone: 'red', line: "Sync didn't work. It will try again." },
};

const noSyncs = () => () => {};

/** How sync stands, and signing in and out. */
function Account(props: { first: First }) {
  const { sync, clock, history } = useApp();
  const { data } = useQuery(async (sql) => ({ status: await syncStatus(sql), account: await getMeta(sql, META.account) }), [], { status: true });
  // Any sync, the button's or one the app started, so pressing it then never asks for a second.
  const syncing = useSyncExternalStore(sync?.onSyncing ?? noSyncs, () => sync?.syncing() ?? false);
  if (!data) return null;
  const { status, account } = data;
  // Never signed in on this device, it isn't signed out: there's nothing to come back to.
  const never = !account && !status.lastSyncAt;
  // A code this build doesn't know, written by a newer one before a switch back to this, reads as any other failure.
  const state = status.lastError
    ? never && (status.lastError === 'sign_in_expired' || status.lastError === 'sign_in_failed')
      ? { ...SYNC_STATE[status.lastError], pill: 'Not signed in', ...(status.lastError === 'sign_in_expired' ? { line: 'Sign in to sync your devices.' } : {}) }
      : (SYNC_STATE[status.lastError] ?? SYNC_STATE.error)
    : status.lastSyncAt
      ? { pill: 'Synced', tone: 'green' as const, line: null }
      : { pill: 'Not synced yet', tone: 'grey' as const, line: null };
  const signedOut = isSignedOut(status);
  const lines = (state.line || status.lastSyncAt) && (
    <>
      {state.line && <span>{state.line}</span>}
      {status.lastSyncAt && <span>Last synced {when(status.lastSyncAt, clock)}</span>}
    </>
  );
  return (
    <Group title="Account">
      <SettingRow
        name={<Pill tone={state.tone}>{state.pill}</Pill>}
        meta={lines}
        trailing={
          sync &&
          (signedOut ? (
            <Button size="compact" variant={props.first === 'sign-in' ? 'primary' : 'secondary'} type="button" onClick={() => void sync.signIn()}>
              Sign in
            </Button>
          ) : (
            <>
              <Button size="compact" type="button" busy={syncing} onClick={() => void sync.syncNow()}>
                Sync now
              </Button>
              <span className="sr" role="status">
                {syncing ? 'Syncing.' : ''}
              </span>
              {/* Signing in again, as another account, asks before anything here is deleted (app/SwitchAccount.tsx). */}
              <Button size="compact" type="button" onClick={() => void sync.signIn({ again: true })}>
                Switch accounts…
              </Button>
              <Button
                size="compact"
                type="button"
                onClick={() => {
                  history.clear();
                  void sync.signOut();
                }}
              >
                Sign out
              </Button>
            </>
          ))
        }
      />
    </Group>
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

function Planning(props: { layout: Layout }) {
  const nav = useNav();
  const { data: summary } = useQuery(hoursSummary, []);
  const { data: settings } = useQuery((sql) => getSettings(sql), []);
  const setAim = useMutation((w, minutes: number) => updateSettings(w, { one_offs_weekly_aim: minutes || null }));
  return (
    <Group title="Planning">
      <SettingPart title="Unavailable hours">
        {summary && <p className="settingmeta">{summary}</p>}
        <UnavailableList />
      </SettingPart>
      {settings && (
        <>
          <div className="setting">
            <EstimateSlider kind="aim" label="Weekly one offs aim" noneLabel="No aim" value={settings.one_offs_weekly_aim} onChange={(m) => void setAim.run(m)} />
          </div>
          <SettingRow
            name="Planning cadence"
            meta={cadenceLabel(settings.plan_cadence)}
            trailing={
              <RowButton
                word={settings.plan_cadence ? 'Change' : 'Set'}
                name={settings.plan_cadence ? 'Change planning cadence' : 'Set your planning cadence'}
                onClick={() => nav.go('plan', { cadence: 'edit' })}
              />
            }
          />
        </>
      )}
      <Away layout={props.layout} />
    </Group>
  );
}

const CALENDAR_ERRORS: Record<string, string> = {
  calendar_revoked: 'Google access was removed.',
  calendar_rate_limited: 'Google asked to slow down. It will try again soon.',
  calendar_failed: "Couldn't read your calendars. It will try again.",
  too_many_events: 'Some events were left out. There were too many to read.',
};

const MODES = [
  ['block', 'Blocks my time'],
  ['info', 'Information only'],
  ['ignore', 'Hidden'],
] as const satisfies readonly (readonly [CalendarMode, string])[];

function Calendar(props: { first: First }) {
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
  const gone = revoked(calendar);
  const error = calendar?.last_error && !gone ? (CALENDAR_ERRORS[calendar.last_error] ?? "Couldn't read your calendars. It will try again.") : null;
  const connect = sync && (
    <Button size="compact" variant={props.first === 'connect' ? 'primary' : 'secondary'} type="button" pending={busy} onClick={() => void call(sync.connectCalendar)}>
      Connect
    </Button>
  );
  return (
    <Group title="Google Calendar">
      {gone && (
        <div className="attn warn">
          <span role="status">{CALENDAR_ERRORS.calendar_revoked}</span>
          {connect}
        </div>
      )}
      {calendar?.connected ? (
        <SettingRow
          name="Connected. Blocks go to your Time blocks calendar."
          meta={calendar.synced_at && `Last pushed ${when(calendar.synced_at, clock)}`}
          trailing={
            sync && (
              <>
                <Button size="compact" type="button" pending={busy} onClick={() => void call(sync.refreshCalendar)}>
                  Refresh
                </Button>
                <Button size="compact" variant="destructive" type="button" pending={busy} aria-expanded={confirming} onClick={() => setConfirming(!confirming)}>
                  Disconnect
                </Button>
              </>
            )
          }
        />
      ) : (
        <SettingRow name="Not connected." trailing={!gone && connect} />
      )}
      {sync && calendar?.connected && confirming && (
        <div className="setting stack8">
          <p>Your blocks stay here, and the Time blocks calendar is removed from Google. You can connect again any time.</p>
          <div className="btnrow">
            <Button size="compact" type="button" onClick={() => setConfirming(false)}>
              Cancel
            </Button>
            <Button size="compact" variant="destructive" filled type="button" pending={busy} onClick={() => void call(sync.disconnectCalendar).then(() => setConfirming(false))}>
              Disconnect Google Calendar
            </Button>
          </div>
        </div>
      )}
      {error && (
        <div className="attn warn" role="status">
          {error}
        </div>
      )}
      {calendar?.connected && sources.length > 0 && (
        <SettingPart title="Your calendars">
          {sources.map((s) => (
            <SettingRow
              key={s.id}
              name={s.name}
              trailing={<Segmented<CalendarMode> label={s.name} options={MODES} value={s.mode} onChange={(mode) => void setMode.run(s.id, mode)} />}
            />
          ))}
        </SettingPart>
      )}
    </Group>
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
    <SettingPart title="Away dates">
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
        return <SettingRow key={a.id} name={text} trailing={<RowButton word="Remove" name={`Remove ${text}`} onClick={() => void remove(a.id, text)} />} />;
      })}
      <p className="settingmeta">Reminders are muted, practices aren't placed, and pace and reliability exclude these dates.</p>
    </SettingPart>
  );
}

/** Whether the app, or this site in a browser, may notify, with the way to turn it on. Allowed, there's no row. */
function NotificationsRow(props: { access: NotificationAccess; kind: PlatformKind; onAllowed(): void }) {
  const { access, kind, onAllowed } = props;
  const state = useSyncExternalStore(access.onChange, access.state);
  // The row goes once it's allowed, so focus goes on to the first reminder.
  const pressed = useRef(false);
  useEffect(() => {
    if (state !== 'granted' || !pressed.current) return;
    pressed.current = false;
    onAllowed();
  }, [state, onAllowed]);
  if (state === 'granted') return null;
  if (state === 'denied' && kind === 'web') return <SettingRow name="Notifications are blocked in this browser's settings" />;
  const go = () => {
    pressed.current = true;
    void (state === 'denied' ? access.openSettings?.() : access.ask());
  };
  return (
    <SettingRow
      name={kind === 'web' ? 'Notifications are off in this browser' : 'Notifications are off for Multiscale'}
      trailing={
        state === 'denied' ? (
          <Button size="compact" type="button" onClick={go}>
            {kind === 'ios' ? 'Open iPhone Settings' : 'Open System Settings'}
          </Button>
        ) : (
          <RowButton word="Turn on" name="Turn on notifications" onClick={go} />
        )
      }
    />
  );
}

/** How long before or after, under its switch: its name and value, then the slider at full width. */
function DelaySlider(props: { label: string; name: string; value: number; onChange(minutes: number): void }) {
  const id = useId();
  const words = `${props.value} minutes`;
  return (
    <div className="stack8 delay">
      <div className="between">
        <label htmlFor={id}>{props.label}</label>
        <span className="strong" aria-hidden>
          {words}
        </span>
      </div>
      <input
        id={id}
        type="range"
        min={5}
        max={15}
        step={5}
        value={props.value}
        aria-label={props.name}
        aria-valuetext={words}
        onChange={(event) => props.onChange(Number(event.target.value))}
      />
    </div>
  );
}

/** The heads-up before blocks start and end, kept on this device. */
function HeadsUp(props: { switchRef: RefObject<HTMLButtonElement | null> }) {
  const [on, setOn] = useHeadsUpOn();
  const lead = useHeadsUp();
  const [, setMin] = useHeadsUpMinState();
  return (
    <SwitchRow switchRef={props.switchRef} label="Notify before block start and end" meta="For this device only." checked={on} onChange={setOn}>
      {lead && <DelaySlider label="Before" name="Before block start and end" value={lead} onChange={setMin} />}
    </SwitchRow>
  );
}

function Reminders() {
  const { platform } = useApp();
  const { data: settings } = useQuery((sql) => getSettings(sql), []);
  const headsUp = useRef<HTMLButtonElement>(null);
  const allowed = useCallback(() => headsUp.current?.focus(), []);
  const set = useMutation(async (w, patch: Partial<ReminderSettings>) => {
    const { reminders } = await getSettings(w.sql);
    await updateSettings(w, { reminders: { ...reminders, ...patch } });
  });
  if (!settings) return null;
  const r = settings.reminders;
  const access = platform.notifications.permission;
  const toggle = (key: 'block_start' | 'check_in' | 'block_end') => ({ checked: r[key], onChange: (on: boolean) => void set.run({ [key]: on }) });
  return (
    <Group title="Reminders">
      {access && <NotificationsRow access={access} kind={platform.kind} onAllowed={allowed} />}
      {/* A browser that can't show a page's notifications gets no heads-up. */}
      {(platform.kind !== 'web' || access) && <HeadsUp switchRef={headsUp} />}
      <SwitchRow label="Notify at block start" {...toggle('block_start')} />
      <SwitchRow
        label="Ask if I've started, unless I already tapped Start"
        meta={r.check_in ? `A paused block also gets one reminder after ${PAUSE_REMINDER_MIN} minutes.` : undefined}
        {...toggle('check_in')}
      >
        {r.check_in && <DelaySlider label="After" name="After" value={r.check_in_delay_min} onChange={(m) => void set.run({ check_in_delay_min: m })} />}
      </SwitchRow>
      <SwitchRow label="Ask at block end" {...toggle('block_end')} />
      <SwitchRow label="Remind me when next week's planning has no time" checked={r.planning !== false} onChange={(on) => void set.run({ planning: on })} />
    </Group>
  );
}

const APPEARANCES: readonly (readonly [AppearanceName, string])[] = [
  ['system', 'System'],
  ['light', 'Light'],
  ['dark', 'Dark'],
];

const TEXT_SIZES: readonly (readonly [TextSize, string])[] = [
  ['default', 'Default'],
  ['large', 'Large'],
  ['larger', 'Larger'],
];

function Appearance(props: { layout: Layout }) {
  const appearance = useAppearance();
  const size = useTextSize();
  return (
    <Group title="Appearance">
      <SettingRow
        name="System follows this device."
        trailing={<Segmented<AppearanceName> label="Appearance" options={APPEARANCES} value={appearance} onChange={setAppearance} />}
      />
      {/* The phone follows its own text size setting. */}
      {props.layout === 'desktop' && (
        <SettingRow name="Text size" trailing={<Segmented<TextSize> label="Text size" options={TEXT_SIZES} value={size} onChange={setTextSize} />} />
      )}
    </Group>
  );
}

/** Desktop: the Mac app's capture shortcut, then whether Process and Today's P take single keys. */
function Keyboard() {
  const [on, set] = useProcessKeys();
  return (
    <Group title="Keyboard">
      <CaptureKeys />
      <SwitchRow
        label="Single-key shortcuts"
        meta="S skips in Process, P pauses on Today. Off: hold Option or Alt with the key."
        checked={on}
        onChange={set}
      />
    </Group>
  );
}

/** Recent errors and syncs on this device as a file, for looking into a problem (core/diagnosticLog.ts). */
function Diagnostics() {
  const { platform, db, clock } = useApp();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      const text = await diagnosticReport(db, diagnosticLog, { userAgent: navigator.userAgent });
      await (platform.saveFile ?? downloadFile)(`multiscale-diagnostics-${today(clock)}.json`, text);
    } catch (error) {
      console.error('Exporting the diagnostic log failed', error);
      toast.show("Couldn't export the diagnostic log.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <SettingRow
      name="Diagnostic log"
      meta={`This device's errors and syncs from the last ${MAX_LOG_AGE_DAYS} days.`}
      trailing={<RowButton word="Export" name="Export diagnostic log" pending={busy} onClick={() => void save()} />}
    />
  );
}

const UPDATE_LINE: Record<UpdateStatus['state'], string | null> = {
  idle: null,
  checking: 'Checking for updates.',
  current: 'Up to date.',
  failed: "Couldn't check for updates. It tries again later.",
  ready: 'An update is ready. It starts the next time Multiscale opens.',
  'needs-app': 'Version {v} needs a new version of the app.',
  'app-downloading': 'Downloading an update… {p}%',
  'app-ready': 'An update is ready. It installs the next time Multiscale quits or your Mac restarts.',
};
/** A Mac app from before it could replace itself. The iPhone gets its app from TestFlight. */
const NEEDS_MAC_APP = "This update needs the new Mac app. It's the last one you install by hand.";

type UpdateAction = 'restart' | 'move' | 'install' | 'dmg' | 'how-to';
interface UpdateCard {
  line: string;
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
      return { line: UPDATE_LINE[status.state]!, actions: [], check: true };
    case 'app-downloading':
      return { line: UPDATE_LINE['app-downloading']!.replace('{p}', String(status.state === 'app-downloading' ? status.percent : 0)), actions: [], check: false };
    case 'app-ready':
      return { line: UPDATE_LINE['app-ready']!, actions: ['restart'], check: false };
    case 'needs-admin':
      return { line: "Updating Multiscale needs an administrator's password. Update the app asks macOS for it, then restarts Multiscale.", actions: ['install', 'dmg'], check: false };
    case 'older-app':
      return { line: "You're using an older version of the app. It stays on this version until you choose Update the app.", actions: ['install'], check: true };
    case 'app-download':
      return { line: "Couldn't download the update. It tries again later.", actions: status.state === 'failed' && (status.failures ?? 0) >= 3 ? ['dmg'] : [], check: true };
    case 'app-space':
      return { line: "Couldn't download the update: this Mac is out of space. It tries again later.", actions: [], check: true };
    case 'app-signature':
    case 'app-mismatch':
      return { line: "The update didn't pass its safety check, so it wasn't installed. It tries again with the next update.", actions: ['dmg'], check: true };
    case 'app-install':
      return { line: "The update didn't install. It tries again the next time Multiscale quits.", actions: ['restart', 'dmg'], check: false };
    default:
      return null;
  }
}

/** Desktop: the keys that open capture from anywhere. Change listens for the next keys pressed. */
function CaptureKeys() {
  const { shortcut, change } = useCaptureShortcut();
  const [listening, setListening] = useState(false);
  const [said, setSaid] = useState<ReactNode>(null);
  if (!shortcut) return null;
  const taken = (accelerator: string) => (
    <>
      Another app uses <Keys keys={shortcutLabel(accelerator)} />.
    </>
  );
  const choose = async (accelerator: string) => {
    setListening(false);
    setSaid((await change(accelerator)) ? <>Capture opens with <Keys keys={shortcutLabel(accelerator)} /> now.</> : taken(accelerator));
  };
  const onKeyDown = (event: ReactKeyboardEvent) => {
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Escape') return setListening(false);
    const accelerator = shortcutFromKeys(event);
    if (accelerator) void choose(accelerator);
  };
  return (
    <SettingRow
      name="Capture shortcut"
      meta={
        <>
          {!shortcut.registered && !said && <span>{taken(shortcut.accelerator)}</span>}
          <span role="status">{said}</span>
        </>
      }
      trailing={
        <>
          <Keys keys={shortcutLabel(shortcut.accelerator)} cap />
          {listening ? (
            // Focus has to be on it to hear the keys.
            <Button size="compact" type="button" autoFocus onKeyDown={onKeyDown} onBlur={() => setListening(false)}>
              Press the new keys, or Escape
            </Button>
          ) : (
            <RowButton
              word="Change"
              name="Change capture shortcut"
              onClick={() => {
                setSaid(null);
                setListening(true);
              }}
            />
          )}
          {shortcut.accelerator !== DEFAULT_SHORTCUT && (
            <Button size="compact" type="button" onClick={() => void choose(DEFAULT_SHORTCUT)}>
              Use <Keys keys={shortcutLabel(DEFAULT_SHORTCUT)} />
            </Button>
          )}
        </>
      }
    />
  );
}

/** The running version, by the day it was built, where its updates are at, and checking or switching now. */
function Updates(props: { updates: Updater; first: First }) {
  const { updates } = props;
  const { platform, build } = useApp();
  const row = useRef<HTMLDivElement>(null);
  useUpdatesRow(row);
  const status = useSyncExternalStore(updates.subscribe, updates.status);
  const [howTo, setHowTo] = useState(false);
  const [restarting, setRestarting] = useState(false);
  const [said, setSaid] = useState('');
  const app = updates.app;
  const card = app ? appCard(status, app.place()) : null;
  const download = status.state === 'needs-app' && updates.download ? ('dmg' in status && status.dmg) || updates.download : undefined;
  const line = card?.line ?? (download ? NEEDS_MAC_APP : UPDATE_LINE[status.state]?.replace('{v}', 'build' in status && status.build ? buildVersion(status.build) : ''));
  const dmg = ('dmg' in status && status.dmg) || updates.download;
  const btn = { size: 'compact' as const };
  const lead = { ...btn, variant: props.first === 'update' ? ('primary' as const) : ('secondary' as const) };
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
          <Button key={kind} {...lead} type="button" busy={restarting} onClick={() => {
            setRestarting(true);
            setSaid('Restarting to update.');
            if (app && status.state !== 'ready') return void app.restart();
            noteRestart();
            void updates.apply();
          }}>
            Restart to update
          </Button>
        );
      case 'move':
        return (
          <Button key={kind} {...lead} type="button" onClick={() => void app?.move()}>
            Move to Applications
          </Button>
        );
      case 'install':
        return (
          <Button key={kind} {...lead} type="button" onClick={() => void app?.install()}>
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
          <Button key={kind} {...lead} type="button" onClick={() => setHowTo(true)}>
            How to update
          </Button>
        );
    }
  };
  const check = card ? card.check : true;
  return (
    <SettingRow
      landing={{ ref: row, label: 'Version and updates' }}
      name="Version and updates"
      meta={
        <>
          <span>
            {build ? buildVersion(build) : updates.version}
            {line && `. ${line}`}
          </span>
          {status.state === 'app-downloading' && (
            <span className="updbar" role="progressbar" aria-label="Downloading an update" aria-valuemin={0} aria-valuemax={100} aria-valuenow={status.percent}>
              <i style={{ width: `${status.percent}%` }} />
            </span>
          )}
          <span className="sr" role="status">
            {said}
          </span>
        </>
      }
      trailing={
        <>
          {check && (
            <Button {...btn} type="button" busy={status.state === 'checking'} onClick={() => void updates.check()}>
              Check for updates
            </Button>
          )}
          {/* The one that gets the update last, where a row's main button goes. */}
          {[...actions].reverse().map(action)}
        </>
      }
    >
      {howTo && download && <HowToUpdate download={download} onClose={() => setHowTo(false)} />}
    </SettingRow>
  );
}

function About(props: { layout: Layout; first: First }) {
  const { updates, privacyUrl, sync } = useApp();
  const nav = useNav();
  const { data: status } = useQuery((sql) => syncStatus(sql), [], { status: true });
  const signedIn = !!sync && !!status?.lastSyncAt && !isSignedOut(status);
  return (
    <Group title="About">
      {updates && <Updates updates={updates} first={props.first} />}
      {signedIn && <ExportRow />}
      <PageRow name="Data retention" onOpen={() => nav.go('settings', { page: 'retention' })} />
      <Diagnostics />
      {/* App Review wants the privacy policy findable in the app (guideline 5.1.1(i)). AGPL-3.0: the app shows where its
          source is. A target="_blank" link opens in the system browser on Electron and iOS too. */}
      <div className="setting row links">
        {privacyUrl && (
          <a className="source" href={privacyUrl} target="_blank" rel="noreferrer">
            Privacy policy
          </a>
        )}
        <a className="source" href="https://github.com/BSchrift/open-multiscale-planning" target="_blank" rel="noreferrer">
          Source code
        </a>
      </div>
      {signedIn && (
        <div className="setting">
          <Button size="compact" variant="destructive" type="button" onClick={() => nav.go('settings', { page: 'delete-account' })}>
            Delete my account and data
          </Button>
        </div>
      )}
    </Group>
  );
}

export default function Screen(props: ScreenProps) {
  const { layout } = props;
  const first = useFirst();
  if (props.params.page === 'retention') return <RetentionPage layout={layout} />;
  if (props.params.page === 'delete-account') return <DeleteAccountPage layout={layout} />;
  if (props.params.page === 'tags') return <TagsPage layout={layout} />;
  return (
    <div className={layout === 'phone' ? 'stack settings' : 'wrap stack settings'}>
      <h1>Settings</h1>
      <Account first={first} />
      <Planning layout={layout} />
      <Calendar first={first} />
      <Reminders />
      <Appearance layout={layout} />
      {layout === 'desktop' && <Keyboard />}
      {layout === 'phone' ? <TagsRow /> : <TagsSection />}
      <About layout={layout} first={first} />
    </div>
  );
}
