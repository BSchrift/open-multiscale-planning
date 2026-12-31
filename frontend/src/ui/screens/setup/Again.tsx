// First run's two pages again, for somebody already set up who has asked for the tutorial that begins there. They're the same
// pages, on the account as it is: nothing changes but what they change. What's typed goes to the Inbox, and they can leave
// at any point, back to where they were.

import { useEffect, useRef, useState } from 'react';
import { useNav } from '../../app/nav';
import type { Layout } from '../../app/registry';
import { useMutation, useStickyState } from '../../app/store';
import { Button } from '../../components/ds/Button';
import { CalendarHours } from './CalendarHours';
import { Mind, useMind } from './Mind';
import type { Then } from './Mind';
import { AGAIN, saveThoughts } from './thoughts';
import type { Thought } from './thoughts';

export function SetupAgain(props: { layout: Layout; close(): void }) {
  const { layout, close } = props;
  const nav = useNav();
  const [step, setStep] = useState<'hours' | 'mind'>('hours');
  const [, keep] = useStickyState(AGAIN, step);
  useEffect(() => keep(step), [keep, step]);
  const heading = useRef<HTMLHeadingElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const thoughts = useMind();
  const save = useMutation(async (w, all: readonly Thought[]) => {
    await saveThoughts(w, all);
    return true;
  });
  const leaving = useRef(false);
  const leave = async (then: Then) => {
    if (leaving.current) return;
    leaving.current = true;
    const all = thoughts.take();
    const saved = !all.length || (await save.run(all));
    leaving.current = false;
    if (!saved) return;
    if (then === 'planning') return nav.openFlow('planning', { step: 'inbox', tour: 'yes' });
    close();
    if (then === 'goals') nav.go('plan');
  };
  useEffect(() => {
    root.current?.closest('.flowpane')?.scrollTo?.({ top: 0 });
    root.current?.querySelector('.scroll')?.scrollTo?.({ top: 0 });
  }, [step]);
  return (
    <div ref={root} className="setupagain">
      <div className="flowtop">
        <Button variant="quiet" type="button" onClick={() => void leave(null)}>
          Save and exit
        </Button>
      </div>
      <div className="scroll">
        <div className={`${layout === 'phone' ? 'stack setup' : 'wrap stack setup'}${step === 'mind' ? ' mindstep' : ''}`}>
          {step === 'hours' ? (
            <CalendarHours layout={layout} heading={heading} onDone={() => setStep('mind')} />
          ) : (
            // There may be nothing to add, and there's planning to be shown all the same.
            <Mind {...thoughts} layout={layout} ready onBack={() => setStep('hours')} onDone={(then) => void leave(then)} />
          )}
        </div>
      </div>
    </div>
  );
}
