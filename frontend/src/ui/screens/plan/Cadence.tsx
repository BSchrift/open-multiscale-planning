// How often to plan. On the Plan page and in Settings it's a draft in a sheet until saved, since with a plan in place it
// also asks when the change starts. In the flow's first step each change is saved at once.

import { useId, useState } from 'react';
import { addDays, formatDate, formatDay, isDay } from '../../../core/dates';
import { cadenceLabel, changeCadence, stretchFrom } from '../../../core/plan';
import type { Stretch } from '../../../core/plan';
import type { CadenceUnit, Fields, LocalDate, PlanCadence, Settings } from '../../../core/types';
import { SETTINGS_ID, updateSettings } from '../../../core/records';
import type { Writer } from '../../../core/records';
import { useMutation } from '../../app/store';
import { useToast } from '../../components/Toast';
import { ActionBar } from '../../components/ds/ActionBar';
import { Button } from '../../components/ds/Button';
import { Segmented, Switch } from '../../components/ds/Controls';
import { DateField } from '../../components/ds/Fields';
import { Sheet } from '../../components/Sheet';

const maxEvery = (unit: CadenceUnit) => (unit === 'weeks' ? 26 : 12);

export interface CadenceDraft {
  every: number;
  unit: CadenceUnit;
  anchor: LocalDate;
}

/** Calendar quarters, or every so many weeks or months, from a date when asked. */
export function CadenceFields(props: { value: CadenceDraft; showAnchor: boolean; onChange(next: CadenceDraft): void }) {
  const { value, onChange } = props;
  const ids = { every: useId() };
  const word = cadenceLabel(value);
  const every = value.unit !== 'quarters';
  return (
    <div className="stack8 cadfields">
      <div className="cadfield">
        <span className="fieldlabel" aria-hidden="true">
          How often
        </span>
        <Segmented
          label="How often"
          options={[
            ['quarters', 'Calendar quarters'],
            ['every', 'Every few weeks or months'],
          ]}
          value={every ? 'every' : 'quarters'}
          onChange={(mode) => onChange({ ...value, unit: mode === 'quarters' ? 'quarters' : 'months' })}
        />
      </div>
      {every && (
        <div className="cadfield">
          {/* One row that reads Every 6 weeks, the unit chosen in it, then the slider for the number. */}
          <div className="cadevery">
            <label className="strong" htmlFor={ids.every}>
              {`Every ${value.every}`}
            </label>
            <Segmented
              label="Weeks or months"
              options={[
                ['weeks', value.every === 1 ? 'week' : 'weeks'],
                ['months', value.every === 1 ? 'month' : 'months'],
              ]}
              value={value.unit as 'weeks' | 'months'}
              onChange={(unit) => onChange({ ...value, unit, every: Math.min(value.every, maxEvery(unit)) })}
            />
          </div>
          <input
            id={ids.every}
            className="wideslider"
            type="range"
            min={1}
            max={maxEvery(value.unit)}
            value={value.every}
            aria-label="Every"
            aria-valuetext={word}
            onChange={(event) => onChange({ ...value, every: Math.max(1, Number(event.target.value) || 1) })}
          />
        </div>
      )}
      {props.showAnchor && <DateField label="Starting" value={value.anchor} shown={formatDay} onChange={(anchor) => isDay(anchor) && onChange({ ...value, anchor })} />}
    </div>
  );
}

/** What a stored cadence looks like as a draft, with today's tomorrow as the start when it has none. */
export function draftOf(cadence: PlanCadence | null, on: LocalDate): CadenceDraft {
  return { every: cadence?.every ?? 1, unit: cadence?.unit ?? 'quarters', anchor: cadence?.anchor ?? addDays(on, 1) };
}

/**
 * The planning cadence, in a sheet opened from Plan's More and from Settings, which comes back where it opened. Saving
 * with "end this plan now" goes straight into planning.
 */
export function CadenceEditor(props: { settings: Settings; cur: Stretch | null; on: LocalDate; onClose(): void; onRestart(): void }) {
  const { settings, cur, on } = props;
  const toast = useToast();
  const [scheduled, setScheduled] = useState(!!settings.plan_cadence);
  const [saved] = useState(() => draftOf(settings.plan_cadence, on));
  const [draft, setDraft] = useState(saved);
  const [when, setWhen] = useState<'end' | 'now'>('end');
  const save = useMutation((w, fields: Fields<'settings'>) => updateSettings(w, fields));
  const now = !!cur && when === 'now';
  const from = !cur ? draft.anchor : now ? addDays(on, 1) : addDays(cur.end, 1);
  const first = stretchFrom(from, draft);
  const changed = scheduled ? now || !settings.plan_cadence || cadenceLabel(draft) !== cadenceLabel(saved) || draft.anchor !== saved.anchor : !!settings.plan_cadence;

  const submit = async () => {
    const cadence = scheduled ? { every: draft.every, unit: draft.unit, anchor: draft.anchor } : null;
    const was = { plan_cadence: settings.plan_cadence, plan_stretch: settings.plan_stretch };
    if ((await save.run(changeCadence(settings, cadence, now ? 'now' : 'end', on))) === undefined) return;
    props.onClose();
    // Undo puts the cadence and the stretches back. A settings write isn't a RecordWrite, so it applies its own code,
    // unchecked and with no redo, as Analytics' Stop suggesting them does.
    const step = {
      name: 'Change planning cadence',
      subject: { type: 'settings' as const, id: SETTINGS_ID },
      reverse: { writes: [] },
      wrote: [],
      apply: (w: Writer) => updateSettings(w, was).then(() => null),
    };
    if (scheduled && cur && now) props.onRestart();
    toast.show('Changed planning cadence.', { step });
  };

  return (
    <Sheet
      title="Planning cadence"
      dirty={changed}
      onClose={props.onClose}
      footer={
        <ActionBar
          primary={
            <Button variant="primary" type="button" onClick={submit}>
              {scheduled && now ? 'End this plan and start again' : 'Save'}
            </Button>
          }
        >
          <Button type="button" onClick={props.onClose}>
            Cancel
          </Button>
        </ActionBar>
      }
    >
      <div className="stack8 cadsheet">
        <Switch checked={scheduled} onChange={setScheduled} label="Plan on a cadence" />
        {!scheduled && cur && <p className="small quiet">{`No cadence after ${formatDay(cur.end)}.`}</p>}
        {scheduled && (
          <>
            <CadenceFields value={draft} showAnchor={!cur} onChange={setDraft} />
            {cur && (
              <div className="cadfield">
                <span className="fieldlabel" aria-hidden="true">
                  When should it start?
                </span>
                <Segmented<'end' | 'now'>
                  label="When should it start?"
                  options={[
                    ['end', 'When this plan ends'],
                    ['now', 'Now'],
                  ]}
                  value={when}
                  onChange={setWhen}
                />
              </div>
            )}
            <p className="small">
              {now ? 'New stretch' : 'Next stretch'}: {formatDate(first.start)} to {formatDate(first.end)}
            </p>
          </>
        )}
      </div>
    </Sheet>
  );
}
