// Said when the browser closed the database's file under the page and it couldn't be opened again, as nothing can be read or
// saved from then on. Put away, to copy something typed, it's back the next time something fails.

import { useEffect, useState } from 'react';
import { Button } from '../components/ds/Button';
import { Sheet } from '../components/Sheet';
import { useApp } from './store';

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
