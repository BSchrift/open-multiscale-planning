// Reset this week's plan, or next week's: shown only while the week has something to reset, it asks first in place, in
// one line of what goes, then takes it out with one Undo (core/weekReset.ts). Planning then starts
// fresh: the week asks to be planned again, and planning on this device opens on its first step, which Undo puts back.

import { useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import type { PlanChange } from '../../../core/plan';
import { hasReset, weekReset } from '../../../core/weekReset';
import type { WeekReset } from '../../../core/weekReset';
import { plural } from '../../../core/words';
import { useApp, useStickyState } from '../../app/store';
import { Button } from '../../components/ds/Button';
import { ConfirmQuestion } from '../../components/ds/Questions';
import type { WeekData } from './data';
import { useWeekActions } from './useWeekActions';

const list = new Intl.ListFormat('en-GB');

/** The confirm's one line: "Takes out 4 picked tasks and 6 blocks to come." */
function resetLine(r: WeekReset, name: string): string {
  const goes = [
    ...(r.picks.length ? [plural(r.picks.length, 'picked task')] : []),
    ...(r.blocks.length ? [`${plural(r.blocks.length, 'block')} to come`] : []),
    ...(r.aims ? [`the aims set for ${name}`] : []),
  ];
  return `Takes out ${list.format(goes)}.`;
}

/** "Reset this week's plan: 4 tasks and 6 blocks removed." The reverse has one write for each record taken out. */
function resetMessage(name: string, reverse: PlanChange): string {
  const of = (type: string) => reverse.writes.filter((w) => w.type === type).length;
  const parts = [of('week_pick') ? plural(of('week_pick'), 'task') : '', of('time_block') ? plural(of('time_block'), 'block') : ''].filter(Boolean);
  return `Reset ${name}'s plan${parts.length ? `: ${parts.join(' and ')} removed` : ''}.`;
}

/** The button and its confirm, for this week (offset 0) or next week (1). Nothing for other weeks or with nothing to reset. */
/** Whether this week or next has a plan to reset, so ResetWeek has something to offer. */
export function resetShown(data: WeekData, offset: number, now: number) {
  return (offset === 0 || offset === 1) && hasReset(weekReset(data.week, data.weekPlans.find((p) => p.week_start === data.week), data.picks, data.blocks, now));
}

/**
 * Reset this week's or next week's plan, with a confirm and Undo. With `asking` given, there's no button: a menu item
 * elsewhere opens the confirm, as Week's ⋯ and the phone's Today do, and Undo puts focus on `menu`, the menu's button.
 */
export function ResetWeek(props: {
  data: WeekData;
  offset: number;
  className?: string;
  asking?: { open: boolean; set(open: boolean): void };
  menu?: RefObject<HTMLButtonElement | null>;
}) {
  const { data, offset } = props;
  const { clock } = useApp();
  const act = useWeekActions();
  const [askingHere, setAskingHere] = useState(false);
  const asking = props.asking ? props.asking.open : askingHere;
  const setAsking = props.asking ? props.asking.set : setAskingHere;
  const [step, setStep] = useStickyState<number>(`planning.step.${data.week}`, 0);
  const button = useRef<HTMLButtonElement>(null);
  // Undo brings the button back, and focus with it, rather than leaving it on the page.
  const refocus = useRef(false);
  const r = weekReset(data.week, data.weekPlans.find((p) => p.week_start === data.week), data.picks, data.blocks, clock.now());
  const shown = (offset === 0 || offset === 1) && hasReset(r);
  // What had focus as it asked, such as a menu's button, which Cancel gives it back to.
  const opener = useRef<HTMLElement | null>(null);
  // Read as the question is first drawn, before Cancel takes focus in the same commit.
  if (!asking) opener.current = null;
  else if (!opener.current && document.activeElement instanceof HTMLElement) opener.current = document.activeElement;
  useEffect(() => {
    if (!shown || !refocus.current) return;
    refocus.current = false;
    (props.menu ?? button).current?.focus();
  }, [shown, props.menu]);
  if (!shown) return null;

  const name = offset === 0 ? 'this week' : 'next week';
  const label = `Reset ${name}'s plan`;
  const confirm = () => {
    const was = step;
    setAsking(false);
    setStep(0);
    void act.reset(
      data.week,
      (reverse) => resetMessage(name, reverse),
      () => {
        setStep(was);
        refocus.current = true;
      },
    );
  };
  const cancel = () => {
    setAsking(false);
    (props.menu?.current ?? button.current ?? opener.current)?.focus();
  };
  return (
    <>
      {!props.asking && (
        <Button ref={button} className={props.className} type="button" onClick={() => setAsking(true)}>
          {label}…
        </Button>
      )}
      {/* In place, as an ellipsis control's question is: one line, a primary Yes, reset, and Cancel with Esc. */}
      {asking && (
        <div className="card stack">
          <ConfirmQuestion question={`${label}?`} line={resetLine(r, name)} yes="Yes, reset" onYes={confirm} onCancel={cancel} />
        </div>
      )}
    </>
  );
}
