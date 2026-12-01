// Shift rest of today: a preview of later blocks moved past a calendar clash, applied in one go with Undo. Or the clash
// dismissed, until it changes.

import { useRef } from 'react';
import type { RefObject } from 'react';
import { formatTimeOfDay } from '../../../core/dates';
import { applyPlanChange } from '../../../core/plan';
import type { PlanChange } from '../../../core/plan';
import { applyShift, conflictKey, shiftRestOfToday } from '../../../core/queue';
import type { ShiftPlan } from '../../../core/queue';
import { useNav } from '../../app/nav';
import { useApp, useMutation, useStickyState } from '../../app/store';
import { formatRange } from '../../components/blocks/describe';
import { useToast } from '../../components/Toast';
import { Button } from '../../components/ds/Button';
import type { TodayData } from './data';

/**
 * Today's conflict, passing over those dismissed: each stays hidden until it changes, since another block, event or
 * time is a new conflict. Dismissing changes nothing in the plan, so like Connect Google Calendar's Skip for now it's
 * kept on this device rather than synced. Returns the conflict to show, what dismisses it, with Undo, and the dismiss
 * button, for Undo to focus again.
 */
export function useConflict(data: TodayData): [ShiftPlan | null, () => void, RefObject<HTMLButtonElement | null>] {
  const { clock } = useApp();
  const toast = useToast();
  const button = useRef<HTMLButtonElement>(null);
  const [dismissed, setDismissed] = useStickyState<string[]>('today.dismissedConflicts', []);
  const shift = shiftRestOfToday(data.blocks, data.events, data.settings.availability, clock, dismissed);
  const dismiss = () => {
    if (!shift) return;
    const { conflict } = shift;
    setDismissed([...shift.dismissed, conflictKey(conflict)]);
    // Its button goes with the row, so focus goes to Undo, and from Undo, which goes with its toast, back to the button.
    toast.show(`Dismissed the conflict with ${'event' in conflict ? conflict.event.title : conflict.running.title}. Your plan is unchanged.`, {
      undo: () => {
        setDismissed(dismissed);
        requestAnimationFrame(() => button.current?.focus());
      },
      focusUndo: true,
    });
  };
  return [shift, dismiss, button];
}

export function ShiftPanel(props: { plan: ShiftPlan; connected: boolean; onClose(): void }) {
  const { plan, onClose } = props;
  const { clock, layout } = useApp();
  const nav = useNav();
  const toast = useToast();
  // Applies the shift, or with a change given, its Undo.
  const write = useMutation((w, undo: PlanChange | null) => (undo ? applyPlanChange(w, undo) : applyShift(w, plan.moves)));
  const zone = clock.zone();
  const phone = layout === 'phone';

  const apply = async () => {
    const reverse = await write.run(null);
    if (!reverse) return;
    onClose();
    toast.show(props.connected ? 'Rest of today shifted. Time blocks calendar will update.' : 'Rest of today shifted.', {
      undo: () => write.run(reverse),
    });
  };

  return (
    <div className="panel stack" role="region" aria-label="Shift rest of today">
      <h2>Shift rest of today</h2>
      <ul className="stack8 shiftlist">
        {plan.moves.map((m) => {
          const times = (
            <>
              <span className="done">{formatRange(m.block.start, m.block.end, zone)}</span> now {formatRange(m.start, m.end, zone)}
            </>
          );
          return phone ? (
            <li key={m.block.id}>
              <div>{m.block.title}</div>
              <div className="small quiet">{times}</div>
            </li>
          ) : (
            <li key={m.block.id} className="between">
              <span>{m.block.title}</span>
              <span className="quiet">{times}</span>
            </li>
          );
        })}
      </ul>
      {plan.runs_past !== null && <p className="small">That runs past {formatTimeOfDay(plan.runs_past)}.</p>}
      <div className="row">
        <Button variant="primary" className={phone ? ' grow' : ''} type="button" disabled={write.pending} onClick={() => void apply()}>
          Apply
        </Button>
        <Button type="button" onClick={() => nav.go('week', { edit: 'this' })}>
          Edit
        </Button>
        <Button type="button" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
