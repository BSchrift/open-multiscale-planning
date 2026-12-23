// The unavailable list: times closed to projects, one offs or both. Settings and first-run setup both edit it here.

import { closedDays, closedOn } from '../../../core/closedDays';
import { formatTimeOfDay } from '../../../core/dates';
import { getSettings, SETTINGS_ID, updateSettings } from '../../../core/records';
import type { Writer } from '../../../core/records';
import type { AvailabilityBlock, TimeOfDay } from '../../../core/types';
import { useMutation, useQuery } from '../../app/store';
import { useToast } from '../../components/Toast';
import './settings.css';
import { DayChips } from '../../components/DayChips';
import { Button } from '../../components/ds/Button';
import { RowButton } from './Rows';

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

/** One time closed, in lines: when with Remove at its end, the days, the hours, then the work it's closed to. */
function BlockRow(props: { block: AvailabilityBlock; onChange(patch: (b: AvailabilityBlock) => AvailabilityBlock): void; onRemove(): void }) {
  const { block: b, onChange } = props;
  const name = blockName(b);
  // A tick closes this time to that kind of work, so the ticks sit under what they mean.
  const kind = (key: 'projects' | 'one_offs', label: string) => (
    <label className="taskrow">
      <input type="checkbox" checked={b[key]} onChange={() => onChange((x) => ({ ...x, [key]: !b[key] }))} />
      <span>{label}</span>
    </label>
  );
  return (
    <div className="setting unavrow" role="group" aria-label={`Unavailable, ${name}`}>
      <div className="settingline">
        <span className="settingwords strong">{name}</span>
        <div className="settingtrail">
          <RowButton word="Remove" name={`Remove ${name}`} onClick={props.onRemove} />
        </div>
      </div>
      <DayChips legend="Days" days={closedDays(b)} onChange={(days) => onChange(({ days: _set, on: _days, ...x }) => ({ ...x, ...closedOn(days) }))} />
      <HoursSlider block={b} onChange={(patch) => onChange((x) => ({ ...x, ...patch }))} />
      <fieldset className="closedto">
        <legend className="fieldlabel">Closed to</legend>
        <div className="row">
          {kind('projects', 'Projects')}
          {kind('one_offs', 'One offs')}
        </div>
      </fieldset>
    </div>
  );
}

export function UnavailableList() {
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
          onChange={(change) => void edit.run((list) => list.map((x, j) => (j === i ? change(x) : x)))}
          onRemove={() => void remove(i)}
        />
      ))}
      <div className="setting">
        <Button size="compact" type="button" onClick={() => void edit.run((list) => [...list, NEW_BLOCK])}>
          Add unavailable time
        </Button>
      </div>
    </>
  );
}
