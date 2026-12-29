// An update that needs the Mac app replaced, at the foot of the sidebar, since a login-item app is rarely quit and
// Settings alone would hide it for weeks: on today's apps, the new app to install by hand; on an app that replaces itself,
// a ready update to restart into. Later hides it until the app next opens. Its text goes into a status region that's
// always there, once, as it appears. Loaded apart from the page's first scripts, as only the Mac app has one to show.

import { useEffect, useState, useSyncExternalStore } from 'react';
import type { Updater } from '../../core/updates';
import { Button } from '../components/ds/Button';
import { HowToUpdate } from '../components/HowToUpdate';

const NEW_APP_TITLE = 'Install the new Mac app';
const NEW_APP_LINE = 'One last install by hand. After this, Multiscale updates itself.';
const READY_TITLE = 'Update ready';
const READY_LINE = 'Installs when Multiscale quits or your Mac restarts.';

export function UpdateNotice(props: { updates: Updater }) {
  const { updates } = props;
  const status = useSyncExternalStore(updates.subscribe, updates.status);
  const [later, setLater] = useState(false);
  const [howTo, setHowTo] = useState(false);
  const [restarting, setRestarting] = useState(false);
  const [said, setSaid] = useState('');
  const kind = later ? null : status.state === 'app-ready' && updates.app ? 'ready' : status.state === 'needs-app' && updates.download ? 'new-app' : null;
  const [title, line] = kind === 'ready' ? [READY_TITLE, READY_LINE] : [NEW_APP_TITLE, NEW_APP_LINE];
  useEffect(() => {
    if (kind) setSaid(`${title}. ${line}`);
  }, [kind, title, line]);
  const download = status.state === 'needs-app' ? status.dmg ?? updates.download : undefined;
  return (
    <>
      <div className="sr" role="status">
        {said}
      </div>
      {kind && (
        <div className="updnote">
          <span className="strong">{title}</span>
          <span className="small">{line}</span>
          <div className="row">
            {kind === 'ready' ? (
              <Button variant="primary" size="compact" type="button" busy={restarting} onClick={() => {
                setRestarting(true);
                setSaid('Restarting to update.');
                void updates.app?.restart();
              }}>
                Restart to update
              </Button>
            ) : (
              <Button variant="primary" size="compact" type="button" onClick={() => setHowTo(true)}>
                How to update
              </Button>
            )}
            <Button
              size="compact"
              type="button"
              aria-label="Later, hide the update notice until Multiscale next opens"
              onClick={(event) => {
                // The button goes with the notice, so focus goes to the page someone was on.
                event.currentTarget.closest('nav')?.querySelector<HTMLElement>('[aria-current="page"]')?.focus();
                setLater(true);
                setSaid('Hidden until Multiscale next opens.');
              }}
            >
              Later
            </Button>
          </div>
        </div>
      )}
      {howTo && download && <HowToUpdate download={download} onClose={() => setHowTo(false)} />}
    </>
  );
}
