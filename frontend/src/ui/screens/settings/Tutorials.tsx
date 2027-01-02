// Settings' rows that show a tutorial again, whenever they like, and all three over. Each opens where it starts, setup's two
// pages, Today or planning a stretch, and begins at once. Offline, a browser may not have the tour's code yet, and it may
// never answer: then it says so, and nothing else changes.

import { useId } from 'react';
import { LONG } from '../../app/FlowWait';
import { useNav } from '../../app/nav';
import { useToast } from '../../components/Toast';
import { Button } from '../../components/ds/Button';
import { TourHost } from '../../tour/load';
import { showAgain, startOver } from '../../tour/progress';
import { TOURS } from '../../tour/tours';
import type { TourId } from '../../tour/tours';
import { voice } from '../../tour/words';
import { SettingRow } from './Rows';

const words = voice.settings;

export function Tutorials() {
  const nav = useNav();
  const toast = useToast();
  const id = useId();
  const open: Record<TourId, () => void> = {
    'first-week': () => nav.openFlow('setup', { again: 'yes' }),
    around: () => nav.go('today'),
    'first-stretch': () => nav.openFlow('plan', { tour: 'yes' }),
  };
  const start = async (from: TourId, begin: () => void) => {
    const late = new Promise<boolean>((done) => setTimeout(done, LONG, false));
    if (!(await Promise.race([TourHost.preload(), late]))) return toast.show("Couldn't show the tutorial. Check your connection.");
    begin();
    open[from]();
  };
  const rows = [
    ...TOURS.map((tour) => ({ name: words[tour.id], says: words.again, press: () => start(tour.id, () => showAgain(tour.id)) })),
    { name: words.all, says: words.over, press: () => start('first-week', startOver) },
  ];
  return (
    <section className="stack8" aria-labelledby={id}>
      <h2 id={id}>{words.heading}</h2>
      <div className="card settinggroup">
        {rows.map(({ name, says, press }) => (
          <SettingRow
            key={name}
            name={name}
            trailing={
              <Button size="compact" type="button" label={`${says}: ${name}`} onClick={press}>
                {says}
              </Button>
            }
          />
        ))}
      </div>
    </section>
  );
}
