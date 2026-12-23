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
  DayLabel,
  Empty,
  ErrorState,
  FieldButton,
  FlowFrame,
  FoldHeader,
  FormRow,
  Keycap,
  KindMark,
  ListRow,
  Meter,
  NowMarker,
  PageHead,
  Pill,
  PinnedBar,
  PlaceList,
  PlacePicker,
  PlacingBar,
  Prompt,
  RowQuestion,
  SheetHead,
  STATES,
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

const PLACES = [
  { places: [{ id: 'inbox', name: 'Inbox', kind: 'inbox' }, { id: 'oneoffs', name: 'One offs', kind: 'oneoff' }] },
  { label: 'Bake bread', places: [{ id: 'p1', name: 'Make a starter', kind: 'project' }, { id: 'm1', name: 'First loaf', depth: 1 }, { id: 't1', name: 'Buy flour', depth: 1 }] },
] as const;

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
          <Button variant="icon" icon="chevron-left" label="Previous week" />
          <Button variant="icon" icon="zoom-in" label="Zoom in" />
          <Button variant="icon" icon="more" label="More actions" />
          <Button variant="quiet">Plan today</Button>
          <Button variant="primary" aria-disabled>
            Place here
          </Button>
          <Button aria-disabled>Disabled</Button>
          <Button variant="icon" outlined icon="plus" label="Add task" />
          <Button keys="Enter">Save</Button>
          <Button variant="primary" busy>
            Sign in
          </Button>
        </div>
        <div className="refgrid">
          {Object.keys(STATES).map((state) => (
            <Pill key={state}>{state}</Pill>
          ))}
          <Pill tone="grey">New</Pill>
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
          options={[['end', 'When this plan ends', 'Dec 28'], ['now', 'Now', 'This plan ends today']]}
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
        <PlacePicker label="Belongs to" groups={PLACES} chosen="p1" onPick={() => {}} />
        <FieldButton label="Day" value="Sat Nov 7" icon="calendar" onOpen={() => {}} />
        <FieldButton label="Due" value="Add date" empty icon="calendar" onOpen={() => {}} />
        <FormRow label="Title" error="Give it a title">
          {(field) => <input className="field" {...field} placeholder="Call the bank" />}
        </FormRow>
        <FormRow label="Notes" help="Only you see these">
          {(field) => <input className="field" {...field} />}
        </FormRow>
      </Part>

      <Part title="Page head and time">
        <PageHead title="This week" summary="4h 30m to place" meta={<TimeNav unit="week" at="2026-12-07" current="2026-12-14" onGo={() => {}} label="Dec 7 to 13" />} actions={ACTIONS} onCapture={() => {}} />
        <PageHead title="Done" meta={<TimeNav unit="day" at="2026-12-19" current="2026-12-19" last="2026-12-19" onGo={() => {}} label="Saturday Dec 19" />} />
      </Part>

      <Part title="Cards, folds, rows and empty lists">
        <Card title="To schedule" meta="3 to place · 4h 30m" action={<Button variant="quiet">Plan today</Button>}>
          <ListRow onOpen={() => {}} states={['has details']} leading={<KindMark kind="project" />} title="Write the report" meta="Kitchen renovation · 2h left" metaSaid="Kitchen renovation, 2 hours left" trailing={<Button size="compact">Schedule…</Button>} />
          <ListRow leading={<KindMark kind="practice" />} title="Feed the starter" meta="3 sessions left" trailing={<Button size="compact">Schedule…</Button>} />
          <ListRow leading={<KindMark kind="oneoff" />} title="Call the bank" meta="15m" trailing={<Button size="compact">Schedule…</Button>} />
          <ListRow leading={<KindMark kind="inbox" />} title="Look up a bike shop" meta="Inbox" />
        </Card>
        <Card title="Today">
          <ListRow time="9am" title="Standup" meta="Calendar" />
          <ListRow time="10am" leading={<KindMark kind="project" />} title="Write the report" meta="10am to 12pm" />
        </Card>
        <Card title="More">
          <ListRow title="One offs" goes="page" onOpen={() => {}} />
          <ListRow title="Analytics" goes="page" onOpen={() => {}} />
        </Card>
        <FoldHeader label="Done" count={3} scope="Kitchen renovation" open={fold} onToggle={() => setFold(!fold)} />
        <Card title="One offs">
          <Empty action={{ label: 'Add a one off', run: () => {} }}>Nothing here yet.</Empty>
        </Card>
        <Empty card>No notes this month.</Empty>
        <ErrorState level={2} title="Couldn't load your week" action={{ label: 'Try again', run: () => {} }} />
      </Part>

      <Part title="Kinds, meters and columns">
        <CalendarKey strip />
        <Meter
          label="This week"
          value={590}
          total={5880}
          valueWord="planned"
          note={{ shown: '88h 10m free', said: '88 hours 10 minutes free' }}
          parts={[
            { kind: 'project', value: 360 },
            { kind: 'practice', value: 120 },
            { kind: 'oneoff', value: 110 },
          ]}
        />
        <Meter label="Bake bread" value={170} total={300} valueWord="worked" totalWord="planned" kind="practice" current />
        <Meter label="Kitchen renovation" value={3} total={8} valueWord="done" totalWord="tasks" count kind="project" bare />
        <BarColumns
          label="This week by day"
          kind="project"
          columns={['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'].map((d, i) => ({
            name: `${d}, ${[2, 3, 1, 4, 2, 0, 1][i]} hours`,
            label: d.slice(0, 3),
            second: `${[2, 3, 1, 4, 2, 0, 1][i]}h`,
            value: [2, 3, 1, 4, 2, 0, 1][i]!,
            current: i === 3,
          }))}
        />
        <Timeline
          label="Plan"
          start="2026-11-30"
          end="2027-01-24"
          today="2026-12-19"
          thisWeek="2026-12-14"
          band={{ from: '2026-12-14', to: '2027-01-10', label: 'Dec 14 to Jan 10' }}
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
          <ConfirmQuestion question="Delete Call the bank?" line="Its notes go with it." yes="Yes, delete" onYes={() => {}} onCancel={() => {}} />
        </div>
        <div className="refsheet">
          <ConfirmQuestion
            question="Drop Outline done?"
            yes="Yes, drop"
            onYes={() => {}}
            onCancel={() => {}}
            choice={{ label: 'Its open tasks', options: [['move', 'Move to First draft, Dec 20'], ['drop', 'Drop them, 3h off the project']], value: 'move', onChange: () => {} }}
          />
        </div>
        <div className="refsheet">
          <ConfirmQuestion question="Mark Kitchen renovation done?" yes="Yes, mark done" onYes={() => {}} onCancel={() => {}} />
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
        <AnswerStrip count={2}>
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
          <NowMarker />
          <NowMarker busyUntil="3pm" />
          <PlacingBar name="Write the report" meta="Kitchen renovation · Thu 2pm to 4pm" status="Thursday, 2pm to 4pm" place="Place here" onPlace={() => {}} cancel={{ label: 'Cancel', run: () => {} }} />
          <PlacingBar name="Feed the starter" meta="Practice · Thu 7am" status="Overlaps Standup" place="Move here" canPlace={false} onPlace={() => {}} cancel={{ label: 'Skip Thursday', run: () => {} }} />
        </div>
        <ToScheduleList
          as="card"
          waiting={{ today: 2, week: 7, since: false }}
          onWeek={() => {}}
          end={<Button>Change this week's plan</Button>}
          onOpen={() => {}}
          groups={[
            { label: 'Today', items: [{ id: '2', title: 'Feed the starter', kind: 'practice', meta: '3 sessions left' }] },
            { label: 'Any day', items: [{ id: '1', title: 'Write the report', kind: 'project', meta: '2h left' }] },
          ]}
        />
        <ToScheduleList as="card" waiting={{ today: 0, week: 5, since: false }} onWeek={() => {}} end={<Button>Change this week's plan</Button>} groups={[]} />
        <ToScheduleList
          as="band"
          count="2 · 3h 30m"
          empty="Everything this week is on the calendar."
          onOpen={() => {}}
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
        <div className="refsheet sheet framed" role="dialog" aria-label="Move to">
          <PinnedBar edge="top">
            <SheetHead title="Move to" onClose={() => {}} />
          </PinnedBar>
          <div className="sheetbody">
            <PlaceList label="Places" chosen="p1" groups={PLACES} onPick={() => {}} add={{ project: () => {}, practice: () => {} }} />
          </div>
          <PinnedBar edge="bottom">
            <ActionBar secondary={<Button>Cancel</Button>} primary={<Button variant="primary">Save</Button>} />
          </PinnedBar>
        </div>
        <div className="refflow">
          <FlowFrame
            exit={<Button variant="quiet">Save and exit</Button>}
            title="Plan the week"
            dates={<Button variant="link">Dec 21 to 27</Button>}
            steps={[
              { id: 'review', label: 'Review' },
              { id: 'pick', label: 'Pick', count: { n: 4, said: '4 items' } },
              { id: 'schedule', label: 'Schedule', count: { n: 6, said: '6 to place' } },
            ]}
            step={step}
            onStep={setStep}
            fit={<Meter label="Does it fit" value={590} total={5880} valueWord="planned" note={{ shown: 'Fits', said: 'fits' }} kind="project" />}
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
          <Keycap keys="Alt+Space" read />
          <Keycap keys="Enter" read />
          <span>
            <DayLabel name="Sat Dec 19" today />
          </span>
        </div>
      </Part>
    </>
  );
}
