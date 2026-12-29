// What the page does only in the Mac app, loaded there alone: it runs the menu bar's commands, says what an update
// brought, and draws the two dialogs Help opens, What's new and Keyboard shortcuts. The menu bar itself is macOS's
// (electron/menuBar.ts); each command does what the button for it does. While a dialog is open, the commands are greyed
// out, as they'd leave it half done.

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { buildVersion } from '../../core/updates';
import { LAST_BUILD_KEY, latestEntries, readSeen, unseenEntries, writeSeen } from '../../core/whatsNew';
import { DEFAULT_SHORTCUT, shortcutLabel } from '../../platform/shortcut';
import { WHATS_NEW } from '../../whatsNew';
import { watchLayers, topLayer } from '../components/layers';
import { Keys } from '../components/ds/Button';
import { Sheet } from '../components/Sheet';
import { typing, useToast } from '../components/Toast';
import { capText, processKeys } from '../screens/process/Keys';
import '../screens/process/process.css';
import { useCaptureShortcut } from './captureShortcut';
import { goTo, useNav } from './nav';
import { useProcessKeys } from './processKeys';
import { DESKTOP_TABS, tabLabel } from './registry';
import type { TabId } from './registry';
import { useApp } from './store';

type Dialog = 'whats-new' | 'shortcuts';

/** Runs the menu bar's commands, by their ids in electron/menuBar.ts. */
function useMenuBar(open: (dialog: Dialog) => void) {
  const nav = useNav();
  const { platform, updates } = useApp();
  const dialog = useSyncExternalStore(watchLayers, () => !!topLayer());
  const run = (id: string, byKey: boolean) => {
    if (id === 'capture') nav.openOverlay('capture');
    // ⌘K in a field stays the field's, as making a link.
    else if (id === 'search' && !(byKey && typing(document.activeElement))) nav.openOverlay('search');
    else if (id === 'settings') goTo(nav, 'settings');
    else if (id === 'updates') {
      goTo(nav, 'settings');
      void updates?.check();
      showUpdates();
    } else if (id === 'whats-new' || id === 'shortcuts') open(id);
    else if (id.startsWith('go:')) goTo(nav, id.slice(3) as TabId);
  };
  const latest = useRef(run);
  latest.current = run;
  const on = !dialog;
  useEffect(() => platform.onMenu?.({ updates: !!updates, on }, (id, byKey) => latest.current(id, byKey)), [platform, updates, on]);
}

/** Settings' Updates, in view with focus on it, once Settings has drawn. */
function showUpdates(tries = 60) {
  requestAnimationFrame(() => {
    const section = [...document.querySelectorAll('.pane[aria-hidden="false"] .settings h2')].find((h) => h.textContent === 'Updates')?.closest('section');
    if (!section) return void (tries && showUpdates(tries - 1));
    section.scrollIntoView?.({ block: 'center' });
    section.querySelector<HTMLElement>('button')?.focus({ preventScroll: true });
  });
}

/** The build this Mac ran last, kept as this one's from now on. */
function lastBuild(build: number): number {
  try {
    const last = Number(localStorage.getItem(LAST_BUILD_KEY) ?? NaN);
    localStorage.setItem(LAST_BUILD_KEY, String(build));
    return last;
  } catch {
    return NaN;
  }
}

/**
 * "Updated to 2026.12.15." the first time the window shows after an update, since it may open hidden at login, whether
 * the app replaced itself or only its web bundle did, with What's new when it brought lines this Mac hasn't seen. It's on
 * Settings when Restart to update was pressed there. And, after a move to Applications, that the disk image can go.
 */
function useUpdated(open: (dialog: Dialog) => void) {
  const { updates, build } = useApp();
  const nav = useNav();
  const toast = useToast();
  useEffect(() => {
    let say: (() => void) | null = null;
    let stop = false;
    const show = () => {
      if (stop || !say || document.visibilityState !== 'visible') return;
      const said = say;
      say = null;
      said();
    };
    const updatedTo = (to: number) => () =>
      toast.show(`Updated to ${buildVersion(to)}.`, unseenEntries(WHATS_NEW, readSeen()).length ? { act: { label: "What's new", run: () => open('whats-new') } } : { stay: true });
    const newBuild = build && lastBuild(build) < build ? build : null;
    void Promise.all([updates?.app?.updated(), updates?.app?.moved()]).then(([updated, moved]) => {
      if (stop) return;
      if (updated?.settings) nav.selectTab('settings');
      const to = updated?.to ?? newBuild;
      say = to ? updatedTo(to) : moved ? () => toast.show('Moved Multiscale to Applications.') : null;
      show();
      document.addEventListener('visibilitychange', show);
    });
    return () => {
      stop = true;
      document.removeEventListener('visibilitychange', show);
    };
    // Once, at launch: nav changes as someone moves around, and the answers don't.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [updates, toast]);
}

/** The newest lines, seen or not, any this Mac hasn't seen first among them. */
function WhatsNewDialog(props: { onClose(): void }) {
  const { build } = useApp();
  const [lines] = useState(() => latestEntries(WHATS_NEW, readSeen()));
  useEffect(() => writeSeen(WHATS_NEW), []);
  return (
    <Sheet title="What's new" onClose={props.onClose}>
      {build ? <p className="small quiet">Version {buildVersion(build)}</p> : null}
      <ul className="whatsnew">
        {lines.map((line) => (
          <li key={line.id}>{line.text}</li>
        ))}
      </ul>
    </Sheet>
  );
}

/** Every key the app takes, in groups: the places, the app's own, a block's and Process's. */
function ShortcutsDialog(props: { onClose(): void }) {
  const { shortcut } = useCaptureShortcut();
  const [alone] = useProcessKeys();
  const cap = (k: string) => capText(k, alone);
  const groups: [string, [string, string][]][] = [
    ['Go to', [...DESKTOP_TABS.slice(0, 9).map((tab, i): [string, string] => [`⌘${i + 1}`, tabLabel(tab)]), ['⌘,', tabLabel('settings')]]],
    [
      'Anywhere',
      [
        [shortcutLabel(shortcut?.accelerator ?? DEFAULT_SHORTCUT), 'Capture, from any app'],
        ['⌘K', 'Search'],
        ['⌘F', "Find in this screen's list"],
        ['⌘Z', 'Undo'],
        ['⌥T', 'Filter by tag'],
        ['⇧F10', "Open a block's or row's menu"],
      ],
    ],
    [
      'Blocks',
      [
        [cap('P'), 'Pause or resume the block in progress'],
        ['↑', 'Move earlier'],
        ['↓', 'Move later'],
        ['⇧↑', 'Make shorter'],
        ['⇧↓', 'Make longer'],
      ],
    ],
    ...processKeys(cap, [['W', 'This week'], ['N', 'Next week']], true).map(([title, keys]): [string, [string, string][]] => [`Process: ${title.toLowerCase()}`, keys]),
  ];
  return (
    <Sheet title="Keyboard shortcuts" className="pxallkeys" onClose={props.onClose}>
      <KeyGroups groups={groups} />
    </Sheet>
  );
}

/** Groups of keys and what each does, as Process's All keys draws them. */
function KeyGroups(props: { groups: readonly (readonly [string, readonly (readonly [string, string])[]])[] }) {
  return (
    <div className="pxkeygroups">
      {props.groups.map(([title, keys]) => (
        <section key={title} aria-label={title}>
          <h3 className="pkhead">{title}</h3>
          <dl className="pxkeys">
            {keys.map(([k, what]) => (
              <div key={`${k} ${what}`}>
                <dt>
                  <Keys keys={k} cap />
                </dt>
                <dd>{what}</dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </div>
  );
}

export function Mac() {
  const [dialog, setDialog] = useState<Dialog | null>(null);
  useMenuBar(setDialog);
  useUpdated(setDialog);
  const close = () => setDialog(null);
  return dialog === 'whats-new' ? <WhatsNewDialog onClose={close} /> : dialog === 'shortcuts' ? <ShortcutsDialog onClose={close} /> : null;
}
