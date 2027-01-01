import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import type { AppConfig } from './core/appConfig';
import { systemClock } from './core/clock';
import { refreshStatistics } from './core/db';
import { diagnosticLog, watchErrors } from './core/diagnosticLog';
import { applyRemote, getRecord, transact } from './core/records';
import { configureRetention } from './core/retention';
import type { Fields, RecordChange, RecordType } from './core/types';
import { startAppSync } from './core/syncRunner';
import { createPlatform } from './platform';
import { startAppUpdates } from './platform/appUpdates';
import { AREAS } from './ui/app/registry';
import { diagnosticsKept } from './ui/app/diagnostics';
import { forgetScreenState } from './ui/app/screenState';
import { Shell } from './ui/app/Shell';
import { AppProvider } from './ui/app/store';
import './ui/styles/index.css';

declare const __APP_CONFIG__: AppConfig;

// First, so startup's own errors are kept for Settings > Export diagnostic log.
watchErrors(diagnosticLog, window, console);
diagnosticLog.add('info', 'app', `Started version ${__APP_CONFIG__.version ?? 'unknown'}`);

const opening = createPlatform(__APP_CONFIG__.env);
// Over-the-air updates, in the apps of an environment that publishes them. Before anything else here can fail.
const updates = startAppUpdates(__APP_CONFIG__, opening);

const root = createRoot(document.getElementById('root')!);
// Before anything writes: every write works out the record's expiry from it.
configureRetention(__APP_CONFIG__.retention ?? null);

opening.then(
  (platform) => {
    // An app doesn't zoom: WebKit would zoom in on a focused field, and a pinch could leave the screen zoomed in.
    // The iPhone app's text follows the phone's text-size setting (tokens.css).
    if (platform.kind === 'ios') document.documentElement.dataset.platform = 'ios';
    if (platform.kind === 'ios') document.querySelector('meta[name=viewport]')?.setAttribute('content', 'width=device-width, initial-scale=1, viewport-fit=cover, maximum-scale=1, user-scalable=no');
    // Lets Playwright seed and read records in dev builds, in the performance runner's build (vite build --mode perf) and
    // in the Mac app's test build (vite build --mode e2e). Production bundles drop this branch.
    if (import.meta.env.DEV || import.meta.env.MODE === 'perf' || import.meta.env.MODE === 'e2e') {
      Object.assign(window, {
        // Every screen's code, which the browser loads in turn once the app has drawn and the apps load when opened.
        multiscaleLoadScreens: async () => {
          const loaded = await Promise.all(Object.values(AREAS).map((a) => a.Screen.preload?.() ?? true));
          if (loaded.includes(false)) throw new Error("A screen's code didn't load");
        },
        multiscaleSeed: (records: readonly { type: RecordType; id?: string; fields: Fields<RecordType> }[]) =>
          transact(platform.db, systemClock, async (w) => {
            for (const r of records) await w.create(r.type, r.fields, r.id);
          }),
        multiscaleRecord: (type: RecordType, id: string) => getRecord(platform.db, type, id),
        // What this device has written and not sent, which for one that isn't signed in is all it ever wrote.
        multiscaleWritten: () => platform.db.all('SELECT type, record_id, field, clock FROM outbox ORDER BY clock, record_id, field'),
        // A history straight into the database, as a sync would apply it, clocks and all (core/history-testing.ts).
        multiscaleApply: async (changes: readonly RecordChange[]) => {
          await applyRemote(platform.db, changes);
          // As a sync does. SQLite otherwise plans by the near-empty database the page opened with, and single reads of five
          // years of data take seconds, which no one using the app meets: a tick on Today took 26 to show in CI.
          await refreshStatistics(platform.db);
          platform.db.notifyChanged({ source: 'remote' });
        },
      });
    }
    const { version, build } = __APP_CONFIG__;
    // What the exported diagnostic log says about this build and device.
    diagnosticLog.describe({
      app: { version, build, env: __APP_CONFIG__.env },
      platform: platform.kind,
      database: platform.database,
      features: {
        overTheAirUpdates: !!updates,
        attachments: !platform.filesBlocked,
        shareImport: !!platform.shareImport,
        retention: Object.fromEntries(Object.entries(__APP_CONFIG__.retention ?? {}).map(([name, period]) => [name, period.iso])),
      },
    });
    root.render(
      <StrictMode>
        <AppProvider platform={platform} clock={systemClock} sync={startAppSync(platform, systemClock, __APP_CONFIG__, { forget: forgetScreenState, reports: diagnosticsKept(), ...(updates ? { updates } : {}) })} updates={updates} build={build} privacyUrl={__APP_CONFIG__.privacyUrl}>
          <Shell />
        </AppProvider>
      </StrictMode>,
    );
  },
  (error: unknown) => {
    console.error('Startup failed', error);
    const elsewhere = error instanceof Error && error.name === 'InAnotherTab';
    root.render(<div className="boot">{elsewhere ? error.message : "Couldn't open your data. Restart the app to try again."}</div>);
  },
);
