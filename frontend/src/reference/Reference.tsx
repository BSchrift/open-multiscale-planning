// The design system's reference page (docs/design.md): every component and every block state, on one layout in one
// theme, as the URL chooses. Never shipped: the build's only page is index.html. e2e/reference.spec.ts screenshots it
// at both sizes in both themes, so any change to how a component looks shows up in review.

import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { colourOf, TAG_COLOURS } from '../core/tags';
import type { TagColour, TagFilter as Filter } from '../core/tags';
import { BlockTags } from '../ui/components/blocks/BlockTags';
import { AnswerBadge, blockClass, BlockMarks, Button, Card, Checkbox, Chip, DeleteQuestion, DoneCheck, Icon, ICON_NAMES, ListRow, Pill, Segmented, Switch, TagField, TagFills, TagFilter, TagPill, TagPills, TextField } from '../ui/components/ds';
import type { BlockLook, BlockState } from '../ui/components/ds';
import { OutcomeTag } from '../ui/components/blocks/Outcome';
import { EstimateSlider } from '../ui/components/EstimateSlider';
import { WeekPills } from '../ui/components/ds/WeekPills';
import { InboxClear } from '../ui/components/inbox/InboxClear';
import { SheetHead } from '../ui/components/Sheet';
import { CheckCircle, SelectRow, TaskRow } from '../ui/components/TaskRow';
import { TimeFields } from '../ui/components/TimeFields';
import type { TimeChoice } from '../ui/components/TimeFields';

const ROLES = ['ground', 'card', 'raised', 'ink', 'ink-2', 'ink-3', 'line', 'accent', 'on-accent', 'accent-text', 'accent-mark', 'link', 'accent-tint', 'focus',
  'project', 'project-tint', 'project-ink', 'practice', 'practice-tint', 'practice-ink', 'oneoff', 'oneoff-tint', 'oneoff-ink', 'placing', 'on-placing',
  'danger', 'warn', 'ok', 'ink-action', 'hairline', 'wash', 'pressed', 'danger-tint', 'warn-tint', 'ok-tint', 'placing-tint'];
const STYLES = ['display', 'title', 'heading', 'body', 'label', 'meta', 'caption'];
const MOTION = ['dur-fast', 'dur-medium', 'dur-slow', 'ease', 'motion-distance'];
const KINDS: BlockLook[] = ['project', 'practice', 'oneoff', 'planning', 'inbox', 'event', 'info'];
const STATES: BlockState[] = ['planned', 'now', 'done', 'partly', 'notdone', 'goneby', 'placing', 'drop', 'suggested'];
const RESULT = { done: 'done', partly: 'partly', notdone: 'not' } as const;

/** The motion tokens as the stylesheet sets them: three durations, the one curve, and what every slide multiplies by. */
function Motion() {
  const root = getComputedStyle(document.documentElement);
  return MOTION.map((name) => (
    <div key={name}>
      {name}: {root.getPropertyValue(`--${name}`).trim()}
    </div>
  ));
}

function Part(props: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2>{props.title}</h2>
      <div className="stack8">{props.children}</div>
    </section>
  );
}

// The tags the draft mocks use, in their colours, as if picked in Settings › Tags.
const PICKED: Record<string, TagColour> = { errands: 'yellow', calls: 'green', town: 'blue', hobbies: 'pink', home: 'purple', work: 'red', family: 'orange', gifts: 'teal' };
const tagColourOf = (tag: string) => colourOf(tag, { tag_colours: PICKED });
const KNOWN = [
  { tag: 'errands', n: 3 },
  { tag: 'calls', n: 1 },
  { tag: 'home', n: 9 },
  { tag: 'hobbies', n: 2 },
  { tag: 'town', n: 2 },
  { tag: 'work', n: 1 },
  { tag: 'family', n: 4 },
  { tag: 'gifts', n: 2 },
  { tag: 'quarterly-planning-and-review', n: 1 },
];
const HERE = new Map([
  ['errands', 3],
  ['town', 2],
  ['calls', 1],
  ['hobbies', 1],
  ['home', 1],
  ['work', 1],
]);

function Filtered(props: { id: string; initial: Filter | null; phone: boolean }) {
  const [filter, setFilter] = useState(props.initial);
  return (
    <div className="reftagslot" data-ref={props.id}>
      <TagFilter
        filter={filter}
        onChange={setFilter}
        known={KNOWN.map((t) => t.tag)}
        here={HERE}
        shown={filter ? 3 : 7}
        total={7}
        colourOf={tagColourOf}
        phone={props.phone}
        statusId={`refstatus-${props.id}`}
        onManage={() => {}}
      />
    </div>
  );
}

/** The time slider with its field open, as a click on its value opens it, so the page draws the field. */
function Editing() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.querySelector<HTMLButtonElement>('.estbtn')?.click(), []);
  return (
    <div ref={ref}>
      <EstimateSlider label="Weekly aim" kind="aim" value={1200} onChange={() => {}} />
    </div>
  );
}

function Tags(props: { phone: boolean }) {
  const [tags, setTags] = useState(['errands', 'calls']);
  const [line, setLine] = useState('Return the books #errands #town');
  return (
    <Part title="Tags">
      <div className="refpills stack8">
        {(['meta', 'caption', 'label'] as const).map((size) => (
          <div key={size} className="refgrid">
            {TAG_COLOURS.map((colour) => (
              <TagPill key={colour} tag={colour} colour={colour} size={size} />
            ))}
          </div>
        ))}
        <div className="refgrid">
          {TAG_COLOURS.map((colour) => (
            <TagPill key={colour} tag={colour} colour={colour} onRemove={() => {}} />
          ))}
        </div>
      </div>
      <Card title="Rows">
        <ListRow title="Book the car service" meta={<>15m estimate <TagPills tags={['errands', 'calls']} colourOf={tagColourOf} size="meta" /></>} />
        <ListRow title="Look up a bike repair shop" meta={<TagPills tags={['home', 'hobbies', 'town', 'work']} colourOf={tagColourOf} size="meta" />} />
      </Card>
      <TagFills value={line} colourOf={(tag) => (KNOWN.some((t) => t.tag === tag) ? tagColourOf(tag) : null)} fieldClass="field reftagline">
        <textarea aria-label="Capture" className="field reftagline tagfillsfield" rows={1} value={line} onChange={(e) => setLine(e.target.value)} />
      </TagFills>
      <div className="reftagfield">
        <TagField tags={tags} onChange={setTags} known={KNOWN} colourOf={tagColourOf} phone={props.phone} />
      </div>
      <Filtered id="rest" initial={null} phone={props.phone} />
      <Filtered id="one" initial={{ tags: ['errands'], match: 'any' }} phone={props.phone} />
      <Filtered id="two" initial={{ tags: ['errands', 'work'], match: 'any' }} phone={props.phone} />
      <Filtered id="three" initial={{ tags: ['errands', 'work', 'town'], match: 'all' }} phone={props.phone} />
      <Filtered id="long" initial={{ tags: ['quarterly-planning-and-review'], match: 'any' }} phone={props.phone} />
    </Part>
  );
}

/** A task's day and time as Capture, the task popup and One offs' add form show it: Day, then Time as a set time, and a range. */
function DayAndTime() {
  const [kind, setKind] = useState<TimeChoice>('at');
  const none = { onChange: () => {} };
  return (
    <Part title="A task's day and time">
      <div className="stack8 whenfield">
        <label className="small quiet" htmlFor="refday">
          Day
        </label>
        <div className="whenline">
          <input id="refday" className="field" type="date" value="2026-12-17" {...none} />
          <Button variant="icon" icon="close" label="Clear day" />
        </div>
        <div className="whenadd">
          <Button variant="quiet" size="compact" icon="plus">
            Add end date
          </Button>
        </div>
      </div>
      <TimeFields kind={kind} onKind={setKind} fields={{ start: { value: '18:00', ...none }, from: { value: '09:00', ...none }, to: { value: '17:00', ...none } }} end="18:30" onEnd={() => {}} onClear={() => {}} />
      <TimeFields kind="between" fields={{ start: none, from: { value: '09:00', ...none }, to: { value: '17:00', ...none } }} end="" onEnd={() => {}} onClear={() => {}} />
    </Part>
  );
}

function Block(props: { kind: BlockLook; state: BlockState; short?: boolean; veiled?: boolean; tags?: string[] }) {
  const { kind, state, short, tags = [] } = props;
  const result = RESULT[state as keyof typeof RESULT] ?? null;
  const marks = (
    <>
      <BlockMarks state={state} short={short} look={kind} />
      {!short && <OutcomeTag result={result} />}
      <span className="blktitle">
        {kind} {state}
        {props.veiled ? ' veiled' : ''}
      </span>
    </>
  );
  return (
    <div className={`${blockClass(kind, state, { short })}${props.veiled ? ' veiled' : ''}${tags.length ? ' tagged' : ''}`}>
      {tags.length ? (
        <>
          <span className="blktop">{marks}</span>
          <BlockTags tags={tags} colourOf={tagColourOf} />
        </>
      ) : (
        marks
      )}
    </div>
  );
}

export function Reference(props: { layout: 'desktop' | 'phone' }) {
  const [on, setOn] = useState(true);
  const [view, setView] = useState<'calendar' | 'list'>('calendar');
  return (
    <div className="refpage" data-layout={props.layout}>
      <h1>Design system</h1>

      <Part title="Colour roles">
        <div className="refgrid">
          {ROLES.map((role) => (
            <span key={role} className="refswatch">
              <i style={{ background: `var(--${role})` }} />
              {role}
            </span>
          ))}
        </div>
      </Part>

      <Part title="Text styles">
        {STYLES.map((s) => (
          <div key={s} style={{ fontSize: `var(--fs-${s})`, lineHeight: `var(--lh-${s})` }}>
            {s}: Revise chapter three
          </div>
        ))}
      </Part>

      <Part title="Motion">
        <Motion />
      </Part>

      <Part title="Buttons">
        <div className="refgrid">
          <Button variant="primary">Primary</Button>
          <Button>Secondary</Button>
          <Button variant="quiet">Quiet</Button>
          <Button variant="destructive">Delete</Button>
          <Button variant="destructive" filled>
            Yes, delete
          </Button>
          <Button variant="icon" icon="close" label="Close" />
          <Button icon="plus">Capture</Button>
          <Button iconEnd="chevron-right">Done today</Button>
          <Button variant="link">See this week's analytics</Button>
          <Button disabled>Disabled</Button>
        </div>
        <div className="refgrid">
          <Button variant="primary" size="compact">
            Compact primary
          </Button>
          <Button size="compact">Compact</Button>
          <Button variant="icon" size="compact" icon="pen" label="Rename" />
        </div>
      </Part>

      <Part title="Delete question">
        <DeleteQuestion what="Book the dentist" onYes={() => {}} onCancel={() => {}}>
          Its block comes off the calendar.
        </DeleteQuestion>
      </Part>

      <Part title="Icons">
        {([16, 20, 24] as const).map((size) => (
          <div key={size} className="refgrid">
            {ICON_NAMES.map((name) => (
              <Icon key={name} name={name} size={size} />
            ))}
          </div>
        ))}
      </Part>

      <Part title="Answers">
        <div className="refgrid">
          {(['done', 'partly', 'notdone', 'none'] as const).map((a) => (
            <AnswerBadge key={a} answer={a} />
          ))}
          {(['done', 'partly', 'notdone', 'none'] as const).map((a) => (
            <AnswerBadge key={`s${a}`} answer={a} small />
          ))}
        </div>
      </Part>

      <Part title="Clear check">
        <div className="refgrid">
          <DoneCheck />
          <DoneCheck quiet />
        </div>
        <InboxClear />
      </Part>

      <Part title="Controls">
        <div className="refgrid">
          <Chip pressed>Mon</Chip>
          <Chip pressed={false}>Tue</Chip>
          <Segmented<'calendar' | 'list'> label="Timeline view" options={[['calendar', 'Calendar'], ['list', 'List']]} value={view} onChange={setView} />
          <Switch checked={on} onChange={setOn} label="Add to this week" />
          <Switch checked={false} onChange={() => {}} label="Remind me" />
          <WeekPills value="next" onChange={() => {}} />
          <WeekPills value={null} onChange={() => {}} />
        </div>
        <TextField label="Title" value="Call the bank" onChange={() => {}} help="Short and specific" />
        <TextField label="Estimate" value="" onChange={() => {}} error="Give it an estimate" />
        <EstimateSlider label="Time estimate" value={320} onChange={() => {}} />
        <Editing />
        <div className="refgrid">
          <Pill tone="red">Overdue</Pill>
          <Pill tone="amber">Behind</Pill>
          <Pill tone="green">On track</Pill>
          <Pill tone="grey">Paused</Pill>
        </div>
      </Part>

      <Part title="Ticks and task rows">
        <div className="refgrid">
          <CheckCircle checked={false} label="Call the bank done" onChange={() => {}} />
          <CheckCircle checked label="Fix the gate done" onChange={() => {}} />
          <Checkbox checked={false} aria-label="Remind me" onChange={() => {}} />
          <Checkbox checked aria-label="Ask at block end" onChange={() => {}} />
        </div>
        <div className="card tasklist dllist">
          <TaskRow title="Collect the sources" kind="project" checked={false} line="Nov 12, 1h" onOpen={() => {}} onToggle={() => {}} />
          <TaskRow
            title="Ask the library which of the older reports can be borrowed and for how long"
            kind="project"
            checked={false}
            line="30m"
            pills={<TagPills tags={['errands', 'calls']} colourOf={tagColourOf} size="meta" />}
            details
            onOpen={() => {}}
            onToggle={() => {}}
          />
          <TaskRow title="Post the letter" kind="one_off" checked line="Done today" onOpen={() => {}} onToggle={() => {}} />
          <SelectRow title="Return the drill" kind="one_off" picked line="20m" onPick={() => {}} />
        </div>
      </Part>

      <DayAndTime />

      <Tags phone={props.layout === 'phone'} />

      <Part title="Card and list rows">
        <Card title="Inbox" actions={<Button size="compact">Select</Button>}>
          <ListRow title="Call the bank" trailing={<><Icon name="pen" /><Icon name="chevron-right" /></>} />
          <ListRow title="Fix the gate" meta="2h estimate" trailing={<><Icon name="pen" /><Icon name="chevron-right" /></>} />
        </Card>
      </Part>

      <Part title="Calendar blocks">
        {KINDS.map((kind) => (
          <div key={kind} className="refblocks">
            {(kind === 'event' || kind === 'info' ? (['planned'] as BlockState[]) : STATES).map((state) => (
              <Block key={state} kind={kind} state={state} />
            ))}
          </div>
        ))}
        <div className="refblocks">
          {STATES.map((state) => (
            <Block key={state} kind="project" state={state} short />
          ))}
        </div>
        {/* Tags on blocks, then outside the tag filter: each kind and state under the veil. */}
        <div className="refblocks">
          <Block kind="project" state="planned" tags={['finance', 'work', 'calls']} />
          <Block kind="oneoff" state="planned" tags={['errands', 'home']} />
          <Block kind="practice" state="done" tags={['music']} />
          <Block kind="project" state="planned" tags={['errands', 'home']} veiled />
          <Block kind="practice" state="done" tags={['music']} veiled />
        </div>
        <div className="refblocks">
          {KINDS.map((kind) => (
            <Block key={kind} kind={kind} state="planned" veiled />
          ))}
          {(['done', 'partly', 'notdone', 'goneby'] as BlockState[]).map((state) => (
            <Block key={state} kind="oneoff" state={state} veiled />
          ))}
        </div>
      </Part>

      <Part title="Toast and sheet">
        <div className="toast withaction" style={{ position: 'static' }}>
          <span>Marked done after 19m.</span>
          <button className="toastact" type="button">
            Undo
          </button>
        </div>
        <div className="sheet stack8" role="dialog" aria-label="Block ended" style={{ position: 'static', transform: 'none' }}>
          <SheetHead title="Revise chapter three" under={<div className="small quiet">Block ended</div>} onClose={() => {}} />
          <div className="refgrid">
            <Button variant="primary" icon="done">
              Done
            </Button>
            <Button icon="partly">Partly</Button>
            <Button icon="not-done">Not done</Button>
          </div>
        </div>
      </Part>
    </div>
  );
}
