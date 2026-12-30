// Settings' rows that show a tutorial again, each on its own. It starts where the tutorial does: planning the week, Today,
// or planning a stretch. Offline, a browser may not have the tour's code yet: then it says so, and nothing else changes.

import { useId } from 'react';
import { useNav } from '../../app/nav';
import { useToast } from '../../components/Toast';
import { Button } from '../../components/ds/Button';
import { TourHost } from '../../tour/load';
import { showAgain } from '../../tour/progress';
import { TOURS } from '../../tour/tours';
import type { TourId } from '../../tour/tours';
import { voice } from '../../tour/words';
import { SettingRow } from './Rows';

const words = voice.settings;

export function Tutorials() {
  const nav = useNav();
  const toast = useToast();
  const id = useId();
  const start = (tour: TourId) => (tour === 'around' ? nav.selectTab('today') : nav.openFlow(tour === 'first-week' ? 'planning' : 'plan'));
  return (
    <section className="stack8" aria-labelledby={id}>
      <h2 id={id}>{words.heading}</h2>
      <div className="card settinggroup">
        {TOURS.map((tour) => (
          <SettingRow
            key={tour.id}
            name={words[tour.id]}
            trailing={
              <Button
                size="compact"
                type="button"
                label={`${words.again}: ${words[tour.id]}`}
                onClick={async () => {
                  if (!(await TourHost.preload())) return toast.show("Couldn't show the tutorial. Check your connection.");
                  showAgain(tour);
                  start(tour.id);
                }}
              >
                {words.again}
              </Button>
            }
          />
        ))}
      </div>
    </section>
  );
}
