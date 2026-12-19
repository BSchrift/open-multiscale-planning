// The shared parts on the reference page (docs/design.md): every part that replaces a hand-built version, in each of
// its states, so a change to any of them shows in review.

import { useState } from 'react';
import type { ReactNode } from 'react';
import {
  ActionBar,
  AnswerButtons,
  AnswerStrip,
  BarColumns,
  Button,
  CalendarKey,
  Card,
  ChoiceField,
  ConfirmQuestion,
  Empty,
  ErrorState,
  FlowFrame,
  FoldHeader,
  FormRow,
  KindMark,
  ListRow,
  Meter,
  NowMarker,
  PageHead,
  Pill,
  PlacePicker,
  PlacingBar,
  Prompt,
  RowQuestion,
  SheetHead,
  Stepper,
  TimeNav,
  Timeline,
  TimelineKey,
  TimeOffers,
  Toggle,
  ToScheduleList,
  Tooltip,
} from '../ui/components/ds';

function Part(props: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2>{props.title}</h2>
      <div className="stack8">{props.children}</div>
    </section>
  );
}

const ACTIONS = [
  { id: 'plan', label: 'Plan next week', run: () => {} },
  { id: 'stats', label: "See this week's analytics", run: () => {} },
  { id: 'shift', label: 'Shift days', run: () => {} },
  { id: 'reset', label: "Reset this week's plan…", run: () => {}, danger: true },
];

export function Parts() {
  const [view, setView] = useState<'calendar' | 'list'>('calendar');
  const [start, setStart] = useState<'end' | 'now'>('end');
  const [day, setDay] = useState('tue');
  const [left, setLeft] = useState(45);
  const [errands, setErrands] = useState(true);
  const [fold, setFold] = useState(false);
  const [step, setStep] = useState('pick');
  return (
    <>
      <Part title="Buttons, system B">
        <div className="refgrid">
          <Button variant="chrome" icon="chevron-left" label="Previous week" />
          <Button variant="chrome" icon="zoom-in" label="Zoom in" />
          <Button variant="chrome" icon="more" label="More actions" />
          <Button variant="quiet">Plan today</Button>
          <Button variant="primary" aria-disabled>
            Place here
          </Button>
          <Button aria-disabled>Disabled</Button>
          <Pill tone="grey" icon="done">
            Done
          </Pill>
          <Pill tone="red" icon="warning">
            Overdue
          </Pill>
          <Pill tone="amber" icon="warning">
            Behind
          </Pill>
        </div>
        <div className="refgrid">
          <Toggle pressed={errands} onChange={setErrands}>
            Errands
          </Toggle>
          <Toggle pressed={false} onChange={() => {}}>
            Calls
          </Toggle>
        </div>
        <ActionBar quiet={<Button variant="quiet">Back</Button>} secondary={<Button>Skip for now</Button>} primary={<Button variant="primary">Save</Button>} message="Your changes aren't saved." />
        <ActionBar commit secondary={<Button>Back</Button>} primary={<Button variant="primary">Choose where it goes…</Button>} />
      </Part>

      <Part title="Choices and fields">
        <ChoiceField<'calendar' | 'list'> label="Timeline view" options={[['calendar', 'Calendar'], ['list', 'List']]} value={view} onChange={setView} />
        <ChoiceField<'end' | 'now'>
          label="When should it start?"
          showLabel
          options={[['end', 'When this plan ends, Dec 28'], ['now', 'End this plan now and start again']]}
          value={start}
          onChange={setStart}
        />
        <ChoiceField
          label="Day"
          showLabel
          options={[['mon', 'Monday'], ['tue', 'Tuesday'], ['wed', 'Wednesday'], ['thu', 'Thursday'], ['fri', 'Friday']]}
          value={day}
          onChange={setDay}
        />
        <FormRow label="Title" error="Give it a title">
          {(field) => <input className="field" {...field} placeholder="Call the bank" />}
        </FormRow>
        <FormRow label="Notes" help="Only you see these">
          {(field) => <input className="field" {...field} />}
        </FormRow>
      </Part>

      <Part title="Page head and time">
        <PageHead title="This week" date={<TimeNav unit="week" at="2026-12-07" current="2026-12-14" onGo={() => {}} label="Dec 7 to 13" />} actions={ACTIONS} onCapture={() => {}} />
        <PageHead title="Done" meta="Friday, December 18" date={<TimeNav unit="day" at="2026-12-18" current="2026-12-19" last="2026-12-19" onGo={() => {}} label="Dec 18" />} />
      </Part>

      <Part title="Cards, folds, rows and empty lists">
        <Card title="To schedule" meta="3 to place · 4h 30m" action={<Button variant="quiet">Plan today</Button>}>
          <ListRow leading={<KindMark kind="project" />} title="Write the report" meta="Kitchen renovation · 2h left" trailing={<Button size="compact">Schedule…</Button>} />
          <ListRow leading={<KindMark kind="practice" />} title="Feed the starter" meta="3 sessions left" trailing={<Button size="compact">Schedule…</Button>} />
          <ListRow leading={<KindMark kind="oneoff" />} title="Call the bank" meta="15m" trailing={<Button size="compact">Schedule…</Button>} />
          <ListRow leading={<KindMark kind="inbox" />} title="Look up a bike shop" meta="Inbox" />
        </Card>
        <Card title="Today">
          <ListRow time="9am" title="Standup" meta="Calendar" />
          <ListRow time="10am" leading={<KindMark kind="project" />} title="Write the report" meta="10am to 12pm" trailing={<Button variant="icon" icon="chevron-right" label="Write the report" />} />
        </Card>
        <FoldHeader label="Done" count={3} scope="Kitchen renovation" open={fold} onToggle={() => setFold(!fold)} />
        <Card title="One offs">
          <Empty action={{ label: 'Add a one off', run: () => {} }}>Nothing here yet.</Empty>
        </Card>
        <ErrorState level={2} title="Couldn't load your week" action={{ label: 'Try again', run: () => {} }} />
      </Part>

      <Part title="Kinds, meters and columns">
        <CalendarKey strip />
        <Meter
          label="This week"
          value={590}
          max={5880}
          valueText="9 hours 50 minutes planned: 6 hours projects, 2 hours practices, 1 hour 50 minutes one offs; 88 hours 10 minutes free"
          line="9h 50m planned · 88h 10m free"
          parts={[
            { kind: 'project', value: 2160 },
            { kind: 'practice', value: 720 },
            { kind: 'oneoff', value: 660 },
          ]}
        />
        <Meter label="Weekly aim" value={180} max={300} valueText="3 hours of 5 hours" kind="practice" />
        <BarColumns
          label="This week by day"
          kind="project"
          columns={['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'].map((d, i) => ({
            name: `${d}, ${[2, 3, 1, 4, 2, 0, 1][i]} hours`,
            label: d.slice(0, 3),
            second: `${[2, 3, 1, 4, 2, 0, 1][i]}h`,
            value: [2, 3, 1, 4, 2, 0, 1][i]!,
            chosen: i === 3,
          }))}
        />
        <Timeline
          label="Plan"
          start="2026-11-30"
          end="2027-01-24"
          today="2026-12-19"
          thisWeek="2026-12-14"
          weeks={['2026-11-30', '2026-12-14', '2026-12-28', '2027-01-11'].map((at) => ({ at, label: at.slice(5).replace('-', '/') }))}
          rows={[
            {
              id: 'k',
              name: 'Kitchen renovation, Nov 30 to Jan 17',
              kind: 'project',
              from: '2026-11-30',
              to: '2027-01-17',
              marks: [
                { at: '2026-12-11', state: { on: true, late: true }, name: 'Tiles chosen' },
                { at: '2026-12-31', state: { on: true }, name: 'Cabinets in' },
                { at: '2027-01-17', state: { done: true }, name: 'Project end' },
              ],
            },
            { id: 'b', name: 'Bake bread, Dec 7 to Jan 3', kind: 'practice', from: '2026-12-07', to: '2027-01-03', marks: [{ at: '2026-12-24', state: {}, name: 'First loaf' }] },
          ]}
        />
        <TimelineKey />
      </Part>

      <Part title="Questions">
        <div className="refsheet">
          <ConfirmQuestion question="Delete Call the bank?" line="Its notes go with it." yes="Yes, delete" destructive onYes={() => {}} onCancel={() => {}} />
        </div>
        <div className="refsheet">
          <ConfirmQuestion
            question="Drop Outline done?"
            yes="Drop milestone"
            destructive
            onYes={() => {}}
            onCancel={() => {}}
            choice={{ label: 'Its open tasks', options: [['move', 'Move to First draft, Dec 20'], ['drop', 'Drop them, 3h off the project']], value: 'move', onChange: () => {} }}
          />
        </div>
        <div className="refsheet">
          <Prompt question="Have you started?">
            <Button variant="primary" icon="done">
              Yes, started
            </Button>
            <Button>Not yet</Button>
          </Prompt>
        </div>
        <RowQuestion question="Still want this?" keep="Keep" drop="Drop" onKeep={() => {}} onDrop={() => {}} />
      </Part>

      <Part title="Answers and steppers">
        <AnswerButtons name="Write the report" filled="done" onAnswer={() => {}} />
        <AnswerButtons name="Feed the starter" practice compact onAnswer={() => {}} />
        <Stepper
          value={left}
          onChange={setLeft}
          step={5}
          min={5}
          max={120}
          shown={(m) => `${m}m left`}
          said={(m) => `${m} minutes left`}
          less="5 minutes less"
          more="5 minutes more"
          label="How much is left?"
        />
        <AnswerStrip title="To answer" count={2}>
          <ListRow leading={<KindMark kind="project" />} title="Write the report" meta="Yesterday, 2pm to 4pm" trailing={<AnswerButtons name="Write the report" compact onAnswer={() => {}} />} />
          <ListRow leading={<KindMark kind="practice" />} title="Feed the starter" meta="Today, 8am" trailing={<AnswerButtons name="Feed the starter" practice compact onAnswer={() => {}} />} />
        </AnswerStrip>
      </Part>

      <Part title="Calendar parts">
        <TimeOffers
          label="Suggested times"
          offers={[
            { id: 'a', short: 'Fri 5pm', said: 'Friday, December 18 at 5pm' },
            { id: 'b', short: 'Sat 10am', said: 'Saturday, December 19 at 10am' },
            { id: 'c', short: 'Mon 9am', said: 'Monday, December 21 at 9am' },
          ]}
          onPick={() => {}}
          more={{ label: 'Choose a time', run: () => {} }}
        />
        <div className="refstatic">
          <div className="refnow">
            <NowMarker top={12} minutes={13 * 60 + 5} />
          </div>
          <div className="refnow">
            <NowMarker top={12} minutes={13 * 60 + 5} words="Busy until 1:30pm" place="below" />
          </div>
          <div className="refnow">
            <NowMarker top={12} minutes={13 * 60 + 5} words="Free until 3pm" place="slot" />
          </div>
          <PlacingBar name="Write the report" meta="Kitchen renovation · Thu 2pm to 4pm" status="Thursday, 2pm to 4pm" place="Place here" onPlace={() => {}} cancel={{ label: 'Cancel', run: () => {} }} />
          <PlacingBar name="Feed the starter" meta="Practice · Thu 7am" status="Overlaps Standup" place="Move here" canPlace={false} onPlace={() => {}} cancel={{ label: 'Skip Thursday', run: () => {} }} />
        </div>
        <ToScheduleList
          label="To schedule"
          empty="Nothing left to schedule."
          variant="card"
          action={() => <Button size="compact">Schedule…</Button>}
          groups={[
            {
              items: [
                { id: '1', title: 'Write the report', kind: 'project', meta: '2h left' },
                { id: '2', title: 'Feed the starter', kind: 'practice', meta: '3 sessions left' },
              ],
            },
          ]}
        />
      </Part>

      <Part title="Sheets, flows and the place picker">
        <div className="refsheet sheet stack8" role="dialog" aria-label="Belongs to">
          <SheetHead title="Belongs to" onClose={() => {}} />
          <PlacePicker
            label="Places"
            chosen="p1"
            groups={[
              { places: [{ id: 'inbox', name: 'Inbox', kind: 'inbox' }, { id: 'oneoffs', name: 'One offs', kind: 'oneoff' }] },
              { label: 'Bake bread', places: [{ id: 'p1', name: 'Make a starter', kind: 'project' }, { id: 'm1', name: 'First loaf', depth: 1 }, { id: 't1', name: 'Buy flour', depth: 1 }] },
            ]}
            onPick={() => {}}
          />
          <ActionBar secondary={<Button>Cancel</Button>} primary={<Button variant="primary">Save</Button>} />
        </div>
        <div className="refflow">
          <FlowFrame
            exit={<Button variant="quiet">Save and exit</Button>}
            title="Plan the week"
            dates={<Button variant="link">Dec 21 to 27</Button>}
            steps={[
              { id: 'review', label: 'Review' },
              { id: 'pick', label: 'Pick', count: 4 },
              { id: 'schedule', label: 'Schedule', count: 6 },
            ]}
            step={step}
            onStep={setStep}
            fit={<Meter label="Does it fit" value={590} max={5880} valueText="Fits, 9 hours 50 minutes planned, 88 hours 10 minutes free" line="Fits · 9h 50m planned · 88h 10m free" kind="project" />}
            add={{ label: 'Add task', run: () => {} }}
            commit
            secondary={<Button>Back</Button>}
            primary={<Button variant="primary">Continue</Button>}
          >
            <p>Pick what goes into the week.</p>
          </FlowFrame>
        </div>
        <div className="refgrid">
          <Tooltip text="Write the report, 10am to 12pm">
            <Button size="compact">Write the…</Button>
          </Tooltip>
          <span className="tooltip refstatictip">Write the report, 10am to 12pm</span>
        </div>
      </Part>
    </>
  );
}
