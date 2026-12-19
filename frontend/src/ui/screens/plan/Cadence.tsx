// How often to plan. On the Plan page and in Settings it's a draft in a sheet until saved, since with a plan in place it
// also asks when the change starts. In the flow's first step each change is saved at once.

import { useId, useRef, useState } from 'react';
import { addDays, formatDate, isDay } from '../../../core/dates';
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
import { Icon } from '../../components/ds/Icon';
import { Sheet } from '../../components/Sheet';
import { dayDate } from './model';

const maxEvery = (unit: CadenceUnit) => (unit === 'weeks' ? 26 : 12);

export interface CadenceDraft {
  every: number;
  unit: CadenceUnit;
  anchor: LocalDate;
}

/**
 * A date chosen with the platform's own picker: a field-styled button in the app's short day ('Tue Nov 3') with the
 * calendar icon, named by its label then the date ('Starting Tue Nov 3'), over a date input it opens.
 */
function DateButton(props: { label: string; value: LocalDate; onChange(next: LocalDate): void }) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const pick = () => {
    const el = input.current;
    if (!el) return;
    // showPicker needs the tap that opened it; where it's missing, the input takes the focus and opens itself.
    if (typeof el.showPicker === 'function') el.showPicker();
    else el.focus();
  };
  return (
    <div className="textfield cadfield">
      <span className="fieldlabel" id={`${id}-label`} aria-hidden="true">
        {props.label}
      </span>
      <span className="datebtn">
        <button type="button" className="field fieldbtn" aria-labelledby={`${id}-label ${id}-value`} onClick={pick}>
          <Icon name="calendar" size="text" />
          <span id={`${id}-value`} className="grow">
            {dayDate(props.value)}
          </span>
        </button>
        <input ref={input} type="date" tabIndex={-1} aria-hidden="true" value={props.value} onChange={(event) => isDay(event.target.value) && props.onChange(event.target.value)} />
      </span>
    </div>
  );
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
          {/* One row: Every 6 [Weeks | Months], then the slider for the number. */}
          <div className="cadevery">
            <label className="strong" htmlFor={ids.every}>
              {`Every ${value.every}`}
            </label>
            <Segmented
              label="Weeks or months"
              options={[
                ['weeks', 'Weeks'],
                ['months', 'Months'],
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
      {props.showAnchor && <DateButton label="Starting" value={value.anchor} onChange={(anchor) => onChange({ ...value, anchor })} />}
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
  const [draft, setDraft] = useState(() => draftOf(settings.plan_cadence, on));
  const [when, setWhen] = useState<'end' | 'now'>('end');
  const save = useMutation((w, fields: Fields<'settings'>) => updateSettings(w, fields));
  const now = !!cur && when === 'now';
  const from = !cur ? draft.anchor : now ? addDays(on, 1) : addDays(cur.end, 1);
  const first = stretchFrom(from, draft);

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
    toast.show(scheduled ? `Set the planning cadence from ${formatDate(from)}.` : 'Turned off the planning cadence.', { step });
  };

  return (
    <Sheet
      title="Planning cadence"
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
        <Switch checked={scheduled} onChange={setScheduled} label="Planning cadence" />
        {!scheduled && <p className="small quiet">{cur ? `No planning cadence after ${formatDate(cur.end)}.` : 'No planning cadence.'}</p>}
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
                  stacked
                  options={[
                    ['end', `When this plan ends, ${formatDate(cur.end)}`],
                    ['now', 'End this plan now and start again'],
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
