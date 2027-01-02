// Said when the browser closed the database's file under the page and it couldn't be opened again, as nothing can be read or
// saved from then on. Put away, to copy something typed, it's back the next time something fails.

import { useEffect, useState } from 'react';
import { Button } from '../components/ds/Button';
import { Sheet } from '../components/Sheet';
import { useApp } from './store';

/** In place of the app, when its data can't be opened as it starts. */
export function CantOpenData(props: { web: boolean }) {
  if (!props.web) return <div className="boot">Couldn't open your data. Restart the app to try again.</div>;
  return (
    <div className="boot">
      <div className="stack8">
        <p>Couldn't open your data. Reload the page.</p>
        <Button variant="primary" type="button" onClick={() => location.reload()}>
          Reload
        </Button>
      </div>
    </div>
  );
}

export function DatabaseLost() {
  const { platform } = useApp();
  const [lost, setLost] = useState(false);
  useEffect(() => platform.onDatabaseLost?.(() => setLost(true)), [platform]);
  if (!lost) return null;
  return (
    <Sheet label="Couldn't open your data" onClose={() => setLost(false)}>
      <p>Reload the page.</p>
      <div className="row">
        <Button variant="primary" type="button" onClick={() => location.reload()}>
          Reload
        </Button>
      </div>
    </Sheet>
  );
}
