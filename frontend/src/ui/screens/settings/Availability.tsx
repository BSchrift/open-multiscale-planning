// The unavailable list: times closed to projects, one offs or both. Settings and first-run setup both edit it here.

import { formatTimeOfDay } from '../../../core/dates';
import { getSettings, SETTINGS_ID, updateSettings } from '../../../core/records';
import type { Writer } from '../../../core/records';
import type { AvailabilityBlock, TimeOfDay } from '../../../core/types';
import type { Layout } from '../../app/registry';
import { useMutation, useQuery } from '../../app/store';
import { useToast } from '../../components/Toast';
import './settings.css';
import { Button } from '../../components/ds/Button';
import { Checkbox } from '../../components/ds/Checkbox';

const NEW_BLOCK: AvailabilityBlock = { days: 'all', from: 12 * 60, to: 13 * 60, projects: true, one_offs: true };

/** Reads the list inside the transaction, so quick changes in a row never write over each other. Returns it as it was. */
async function editList(w: Writer, edit: (list: AvailabilityBlock[]) => AvailabilityBlock[]) {
  const { availability } = await getSettings(w.sql);
  await updateSettings(w, { availability: edit(availability) });
  return availability;
}

const blockName = (b: AvailabilityBlock) => `${formatTimeOfDay(b.from)} to ${formatTimeOfDay(b.to)}`;

const LAST = 1410;
const TICKS = [0, 360, 720, 1080];
// Where a time sits on the track: the handles' centres run from half a handle in to half a handle short of the end.
const at = (minutes: TimeOfDay) => `calc(var(--thumb) / 2 + (100% - var(--thumb)) * ${minutes / LAST})`;
const span = (from: TimeOfDay, to: TimeOfDay) => `calc((100% - var(--thumb)) * ${(to - from) / LAST})`;

/** One track with a handle at each end of the block. A block that passes midnight is shaded at both ends of the day. */
function HoursSlider(props: { block: AvailabilityBlock; onChange(patch: Partial<AvailabilityBlock>): void }) {
  const { from, to } = props.block;
  const windows: [TimeOfDay, TimeOfDay][] = from <= to ? [[from, to]] : [[from, LAST], [0, to]];
  const handle = (end: 'from' | 'to', label: string) => (
    <input
      type="range"
      aria-label={label}
      min={0}
      max={LAST}
      step={30}
      value={props.block[end]}
      aria-valuetext={formatTimeOfDay(props.block[end])}
      onChange={(event) => props.onChange({ [end]: Number(event.target.value) })}
    />
  );
  return (
    <div className="hourslider" role="group" aria-label="Hours">
      <div className="hourtrack">
        {windows.map(([a, b]) => (
          <span key={a} className="timewindow" style={{ left: at(a), width: span(a, b) }} />
        ))}
        {handle('from', 'From')}
        {handle('to', 'To')}
      </div>
      <div className="hourticks" aria-hidden="true">
        {TICKS.map((m) => (
          <span key={m} style={{ left: at(m) }}>
            {formatTimeOfDay(m)}
          </span>
        ))}
      </div>
    </div>
  );
}

function BlockRow(props: { block: AvailabilityBlock; layout: Layout; onChange(patch: Partial<AvailabilityBlock>): void; onRemove(): void }) {
  const { block: b, layout, onChange } = props;
  const name = blockName(b);
  const days = (
    <select className="field" aria-label="Days" value={b.days} onChange={(event) => onChange({ days: event.target.value as AvailabilityBlock['days'] })}>
      <option value="all">Every day</option>
      <option value="weekdays">Weekdays</option>
      <option value="weekends">Weekends</option>
    </select>
  );
  const remove = (
    <Button size="compact" type="button" aria-label={`Remove ${name}`} onClick={props.onRemove}>
      Remove
    </Button>
  );
  // A tick closes this time to that kind of work, so the ticks sit under what they mean.
  const kinds = (
    <fieldset className={`closedto ${layout === 'phone' ? 'stack8' : 'row'}`}>
      <legend>Closed to</legend>
      <label className="taskrow">
        <Checkbox checked={b.projects} onChange={() => onChange({ projects: !b.projects })} />
        <span>Projects</span>
      </label>
      <label className="taskrow mhead">
        <Checkbox checked={b.one_offs} onChange={() => onChange({ one_offs: !b.one_offs })} />
        <span>One offs</span>
      </label>
    </fieldset>
  );
  const sliders = <HoursSlider block={b} onChange={onChange} />;
  if (layout === 'phone') {
    return (
      <div className="rowline stack8 unavrow" role="group" aria-label={`Unavailable, ${name}`}>
        <div className="between">
          <span className="strong">{name}</span>
          {remove}
        </div>
        {days}
        {sliders}
        {kinds}
      </div>
    );
  }
  return (
    <div className="setrow unavrow" role="group" aria-label={`Unavailable, ${name}`}>
      <div className="row small">
        <span className="strong">{name}</span>
        {days}
      </div>
      {sliders}
      <div className="row">
        {kinds}
        {remove}
      </div>
    </div>
  );
}

export function UnavailableList(props: { layout: Layout }) {
  const { data: settings } = useQuery((sql) => getSettings(sql), []);
  const edit = useMutation((w, change: (list: AvailabilityBlock[]) => AvailabilityBlock[]) => editList(w, change));
  const toast = useToast();
  // Undo puts the block back as it was, in its place.
  const remove = async (i: number) => {
    const block = (await edit.run((list) => list.filter((_, j) => j !== i)))?.[i];
    if (!block) return;
    // shortcut: its own code, with nothing for the history to check and no redo, since a plan change can't write settings;
    // make it a plain reverse once RecordWrite takes them.
    const apply = async (w: Writer) => (await editList(w, (list) => [...list.slice(0, i), block, ...list.slice(i)]), null);
    const step = { name: 'Remove', subject: { type: 'settings' as const, id: SETTINGS_ID }, reverse: { writes: [] }, wrote: [], apply };
    toast.show(`Removed unavailable time ${blockName(block)}.`, { step, focusUndo: true });
  };
  if (!settings) return null;
  return (
    <>
      {settings.availability.map((block, i) => (
        <BlockRow
          // Blocks have no ids; a row's place in the list is what identifies it.
          key={i}
          block={block}
          layout={props.layout}
          onChange={(patch) => void edit.run((list) => list.map((x, j) => (j === i ? { ...x, ...patch } : x)))}
          onRemove={() => void remove(i)}
        />
      ))}
      <div className={props.layout === 'phone' ? undefined : 'setrow'}>
        <Button size="compact" type="button" onClick={() => void edit.run((list) => [...list, NEW_BLOCK])}>
          Add unavailable time
        </Button>
      </div>
    </>
  );
}
