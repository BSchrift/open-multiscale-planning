import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { systemClock } from '../../../core/clock';
import type { Platform } from '../../../platform/types';
import { AppProvider, PaneShown } from '../../app/store';
import type { Layout } from '../../app/registry';
import { Sheet } from '../Sheet';
import {
  ActionBar,
  AnswerButtons,
  BarColumns,
  Button,
  CalendarKey,
  ChoiceField,
  ConfirmQuestion,
  Empty,
  ErrorState,
  FoldHeader,
  FormRow,
  ListRow,
  Meter,
  PageHead,
  PinnedBar,
  PlacePicker,
  PlacingBar,
  Prompt,
  RowQuestion,
  SheetHead,
  Stepper,
  TimeNav,
  ToScheduleList,
  Toggle,
  Tooltip,
} from '.';

const large = vi.hoisted(() => ({ on: false }));
vi.mock('../../app/largeText', () => ({ useLargeText: () => large.on }));

afterEach(() => {
  cleanup();
  large.on = false;
});

function On(props: { layout?: Layout; children: ReactNode }) {
  const layout = props.layout ?? 'desktop';
  return (
    <AppProvider platform={{ kind: 'web' } as Platform} clock={systemClock} layout={layout}>
      <div data-layout={layout}>{props.children}</div>
    </AppProvider>
  );
}

const names = (els: HTMLElement[]) => els.map((el) => el.getAttribute('aria-label') ?? el.textContent);

describe('ActionBar', () => {
  const bar = (
    <ActionBar quiet={<Button variant="quiet">Back</Button>} secondary={<Button>Skip</Button>} primary={<Button variant="primary">Finish</Button>} message="Your changes aren't saved." />
  );

  it('draws quiet, secondary, then the one primary at the end, with the form message said at once', () => {
    render(bar);
    expect(names(screen.getAllByRole('button'))).toEqual(['Back', 'Skip', 'Finish']);
    expect(screen.getByRole('alert')).toHaveTextContent("Your changes aren't saved.");
  });

  it('puts the primary first in the DOM at large text, so focus and reading order match the stacked bar', () => {
    large.on = true;
    const { container } = render(bar);
    expect(names(screen.getAllByRole('button'))).toEqual(['Finish', 'Skip', 'Back']);
    expect(container.querySelector('.actionbar')).toHaveAttribute('data-text', 'large');
  });

  it('gives a commit bar the class that sets every button to the commit height', () => {
    const { container } = render(<ActionBar commit primary={<Button variant="primary">Choose where it goes…</Button>} secondary={<Button>Back</Button>} />);
    expect(container.querySelector('.actionbar')).toHaveClass('commit');
  });
});

describe('PinnedBar', () => {
  it('docks the toast above a pinned foot, and not above a head', () => {
    const { container } = render(
      <div style={{ overflowY: 'auto' }}>
        <PinnedBar edge="top">Head</PinnedBar>
        <PinnedBar edge="bottom">Foot</PinnedBar>
      </div>,
    );
    const [head, foot] = [...container.querySelectorAll('.pinnedbar')];
    expect(foot).toHaveAttribute('data-dock');
    expect(head).not.toHaveAttribute('data-dock');
    expect(head).toHaveAttribute('data-pinned', 'top');
  });
});

describe('TimeNav', () => {
  it('names its arrows, keeps them in the Tab order at a limit, and offers This week only from another week', async () => {
    const go = vi.fn();
    const { rerender } = render(<TimeNav unit="week" at="2026-12-14" current="2026-12-14" last="2026-12-14" onGo={go} label="Dec 14 to 20" />);
    const next = screen.getByRole('button', { name: 'Next week' });
    expect(next).toHaveAttribute('aria-disabled', 'true');
    expect(next).not.toBeDisabled();
    await userEvent.click(next);
    expect(go).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'This week' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Previous week' }));
    expect(go).toHaveBeenCalledWith('2026-12-07');
    rerender(<TimeNav unit="week" at="2026-12-07" current="2026-12-14" onGo={go} />);
    await userEvent.click(screen.getByRole('button', { name: 'This week' }));
    expect(go).toHaveBeenLastCalledWith('2026-12-14');
    expect(screen.getByRole('group', { name: 'Change week' })).toBeVisible();
  });

  it('steps a day, with Today', () => {
    render(<TimeNav unit="day" at="2026-12-18" current="2026-12-19" onGo={() => {}} />);
    expect(screen.getByRole('button', { name: 'Previous day' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Today' })).toBeVisible();
  });
});

describe('PageHead', () => {
  const actions = [
    { id: 'plan', label: 'Plan next week', run: vi.fn() },
    { id: 'stats', label: "See this week's analytics", run: vi.fn() },
    { id: 'shift', label: 'Shift days', run: vi.fn() },
    { id: 'reset', label: "Reset this week's plan…", run: vi.fn(), danger: true },
  ];

  it('shows the first two actions on desktop and the rest under More, a danger one last after a separator', async () => {
    render(
      <On>
        <PageHead title="This week" actions={actions} />
      </On>,
    );
    expect(screen.getByRole('heading', { level: 1, name: 'This week' })).toHaveAttribute('tabindex', '-1');
    expect(screen.getByRole('button', { name: 'Plan next week' })).toBeVisible();
    expect(screen.getByRole('button', { name: "See this week's analytics" })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Shift days' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'More actions' }));
    const menu = screen.getByRole('menu');
    expect(within(menu).getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Shift days', "Reset this week's plan…"]);
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Shift days' }));
    expect(actions[2]!.run).toHaveBeenCalled();
  });

  it('puts Capture first on phone and every action, in the same order, in the page menu', async () => {
    const capture = vi.fn();
    render(
      <On layout="phone">
        <PageHead title="This week" actions={actions} onCapture={capture} />
      </On>,
    );
    const buttons = screen.getAllByRole('button');
    expect(buttons[0]).toHaveAccessibleName('Capture');
    await userEvent.click(buttons[0]!);
    expect(capture).toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Page menu' }));
    expect(within(screen.getByRole('menu')).getAllByRole('menuitem').map((i) => i.textContent)).toEqual(actions.map((a) => a.label));
  });
});

describe('FoldHeader', () => {
  it('is a button with aria-expanded, named by label, count and the list it folds', async () => {
    function Fold() {
      const [open, setOpen] = useState(false);
      return <FoldHeader label="Done" count={3} scope="Kitchen renovation" open={open} onToggle={() => setOpen(!open)} />;
    }
    render(<Fold />);
    const fold = screen.getByRole('button', { name: 'Done, 3: Kitchen renovation' });
    expect(fold).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(fold);
    expect(fold).toHaveAttribute('aria-expanded', 'true');
    expect(fold.querySelector('[data-icon]')).toHaveAttribute('data-icon', 'chevron-up');
  });
});

describe('ListRow', () => {
  it('lines up a leading column, a timed row’s time, the title and meta, and one trailing column', () => {
    const { container } = render(<ListRow time="9am" leading={<span>K</span>} title="Write the report" meta="1h" trailing={<Button>Start</Button>} />);
    const row = container.querySelector('.lrow')!;
    expect(row).toHaveClass('lead', 'timed');
    expect([...row.children].map((c) => c.className)).toEqual(['lrowtime', 'lrowlead', 'lrowmain', 'lrowtrail']);
  });
});

describe('Meter', () => {
  it('is one meter, named by what it measures, with its line in full words and full past the whole', () => {
    render(<Meter label="This week" value={590} max={5880} valueText="9 hours 50 minutes planned, 88 hours 10 minutes free" line="9h 50m planned" parts={[{ kind: 'project', value: 360 }, { kind: 'practice', value: 230 }]} />);
    const meter = screen.getByRole('meter', { name: 'This week' });
    expect(meter).toHaveAttribute('aria-valuenow', '590');
    expect(meter).toHaveAttribute('aria-valuemax', '5880');
    expect(meter).toHaveAttribute('aria-valuetext', '9 hours 50 minutes planned, 88 hours 10 minutes free');
    expect(meter.querySelector('.meterline')).toHaveAttribute('aria-hidden', 'true');
    expect(meter.querySelectorAll('.meterfill')).toHaveLength(2);
    cleanup();
    render(<Meter label="Over" value={70} max={60} valueText="70 minutes planned, 10 minutes over" />);
    const over = screen.getByRole('meter', { name: 'Over' });
    expect([over.getAttribute('aria-valuenow'), over.getAttribute('aria-valuemax')]).toEqual(['70', '70']);
  });

  it('names each fixed column in full, and says which is chosen', () => {
    render(
      <BarColumns
        label="This week by day"
        columns={[
          { name: 'Monday, 2 hours', label: 'M', value: 120 },
          { name: 'Tuesday, 30 minutes', label: 'T', value: 30, chosen: true },
        ]}
      />,
    );
    expect(screen.getAllByRole('listitem').map((li) => li.getAttribute('aria-label'))).toEqual(['Monday, 2 hours', 'Tuesday, 30 minutes, selected']);
  });
});

describe('the questions', () => {
  it('ConfirmQuestion is an alertdialog labelled by its question, focus on Cancel, Esc backing out', async () => {
    const yes = vi.fn();
    const cancel = vi.fn();
    render(<ConfirmQuestion question="Delete Call the bank?" line="Its notes go with it." yes="Yes, delete" destructive onYes={yes} onCancel={cancel} />);
    const q = screen.getByRole('alertdialog', { name: 'Delete Call the bank?' });
    expect(q).toHaveAccessibleDescription('Its notes go with it.');
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
    expect(screen.getByRole('button', { name: 'Yes, delete' })).toHaveClass('pri', 'danger');
    await userEvent.keyboard('{Enter}');
    expect(cancel).toHaveBeenCalledTimes(1);
    await userEvent.keyboard('{Escape}');
    expect(cancel).toHaveBeenCalledTimes(2);
    expect(yes).not.toHaveBeenCalled();
  });

  it('ConfirmQuestion asks its one choice as a stacked radio group', () => {
    render(
      <ConfirmQuestion
        question="Drop Outline done?"
        yes="Drop milestone"
        destructive
        onYes={() => {}}
        onCancel={() => {}}
        choice={{ label: 'Its open tasks', options: [['move', 'Move to First draft, Dec 20'], ['drop', 'Drop them, 3h off the project']], value: 'move', onChange: () => {} }}
      />,
    );
    const group = screen.getByRole('radiogroup', { name: 'Its open tasks' });
    expect(group).toHaveClass('stacked');
    expect(within(group).getByRole('radio', { name: 'Move to First draft, Dec 20' })).toHaveAttribute('aria-checked', 'true');
  });

  it('a Prompt that arrives by itself is said once and leaves focus; one asked for takes focus on its heading', () => {
    render(
      <Prompt question="Have you started?">
        <Button>Yes, started</Button>
      </Prompt>,
    );
    expect(screen.getByRole('group', { name: 'Have you started?' })).toBeVisible();
    expect(screen.getByRole('status')).toHaveTextContent('Have you started?');
    expect(document.body).toHaveFocus();
    cleanup();
    render(
      <Prompt question="Block ended" asked>
        <Button>Done</Button>
      </Prompt>,
    );
    expect(screen.getByRole('heading', { name: 'Block ended' })).toHaveFocus();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('a RowQuestion keeps with a compact secondary and drops with a destructive outline, with no fill', () => {
    render(<RowQuestion question="Still want this?" keep="Keep" drop="Drop" onKeep={() => {}} onDrop={() => {}} />);
    const group = screen.getByRole('group', { name: 'Still want this?' });
    expect(within(group).getByRole('button', { name: 'Drop' })).toHaveClass('danger');
    expect(within(group).getByRole('button', { name: 'Drop' })).not.toHaveClass('pri');
    expect(within(group).getByRole('button', { name: 'Keep' })).not.toHaveClass('pri');
  });
});

describe('Tooltip', () => {
  it('shows on hover and keyboard focus, describes its trigger, and Esc hides it without moving focus', async () => {
    render(
      <Tooltip text="Write the report, 9am to 11am">
        <button type="button">Write the…</button>
      </Tooltip>,
    );
    const trigger = screen.getByRole('button', { name: 'Write the…' });
    const tip = screen.getByRole('tooltip', { hidden: true });
    expect(trigger).toHaveAttribute('aria-describedby', tip.id);
    expect(tip).not.toBeVisible();
    await userEvent.hover(trigger);
    expect(tip).toBeVisible();
    await userEvent.unhover(trigger);
    expect(tip).not.toBeVisible();
    await userEvent.tab();
    expect(trigger).toHaveFocus();
    expect(tip).toBeVisible();
    await userEvent.keyboard('{Escape}');
    expect(tip).not.toBeVisible();
    expect(trigger).toHaveFocus();
  });
});

describe('answering', () => {
  it('names each answer word first with the block, in the practice words for a practice', () => {
    render(<AnswerButtons name="Write the report" onAnswer={() => {}} filled="done" />);
    expect(names(screen.getAllByRole('button'))).toEqual(['Done: Write the report', 'Partly: Write the report', 'Not done: Write the report']);
    expect(screen.getByRole('button', { name: 'Done: Write the report' })).toHaveClass('pri');
    cleanup();
    render(<AnswerButtons name="Feed the starter" practice onAnswer={() => {}} />);
    expect(names(screen.getAllByRole('button'))).toEqual(['Did it: Feed the starter', 'Some: Feed the starter', 'Skipped: Feed the starter']);
  });

  it('Stepper holds the value in full words in place, hides the short one, and names its buttons with the row', async () => {
    function Step() {
      const [v, setV] = useState(45);
      return (
        <Stepper
          value={v}
          onChange={setV}
          step={5}
          min={5}
          max={50}
          shown={(m) => `${m}m`}
          said={(m) => `${m} minutes left`}
          less="5 minutes less"
          more="5 minutes more"
          name="Write the report"
          label="How much is left?"
        />
      );
    }
    render(<Step />);
    const group = screen.getByRole('group', { name: 'How much is left?' });
    expect(within(group).getByRole('status')).toHaveTextContent('45 minutes left');
    expect(within(group).getByText('45m')).toHaveAttribute('aria-hidden', 'true');
    await userEvent.click(screen.getByRole('button', { name: '5 minutes more: Write the report' }));
    expect(within(group).getByRole('status')).toHaveTextContent('50 minutes left');
    expect(screen.getByRole('button', { name: '5 minutes more: Write the report' })).toHaveAttribute('aria-disabled', 'true');
  });

  it('Stepper takes uneven steps, as an estimate does, and inside a form its buttons never submit it (ts-14 B)', async () => {
    const submit = vi.fn((event: { preventDefault(): void }) => event.preventDefault());
    function Step() {
      const [v, setV] = useState(60);
      return (
        <form onSubmit={submit}>
          <Stepper value={v} onChange={setV} step={5} steps={[15, 30, 60, 120]} min={15} max={120} shown={(m) => `${m}m`} said={(m) => `${m} minutes left`} less="Less" more="More" label="Time left" />
        </form>
      );
    }
    render(<Step />);
    const group = screen.getByRole('group', { name: 'Time left' });
    await userEvent.click(within(group).getByRole('button', { name: 'More' }));
    expect(within(group).getByRole('status')).toHaveTextContent('120 minutes left');
    expect(within(group).getByRole('button', { name: 'More' })).toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(within(group).getByRole('button', { name: 'Less' }));
    await userEvent.click(within(group).getByRole('button', { name: 'Less' }));
    expect(within(group).getByRole('status')).toHaveTextContent('30 minutes left');
    expect(submit).not.toHaveBeenCalled();
  });
});

describe('RowQuestion', () => {
  it('in a list of several, names its group and each button for its row (ts-19 B)', () => {
    render(<RowQuestion question="Still want this?" name="Renew the passport" keep="Keep" drop="Drop" onKeep={() => undefined} onDrop={() => undefined} />);
    const asks = screen.getByRole('group', { name: 'Still want this? Renew the passport' });
    expect(within(asks).getByRole('button', { name: 'Keep Renew the passport' })).toHaveTextContent(/^Keep$/);
    expect(within(asks).getByRole('button', { name: 'Drop Renew the passport' })).toHaveClass('danger');
  });
});

describe('ToScheduleList', () => {
  it('takes a name as the tap path of each row, with no trailing action, and a pointer press for a held drag (ts-11 B)', () => {
    const press = vi.fn();
    render(
      <ToScheduleList
        label="Can go today"
        groups={[{ items: [{ id: 't1', title: 'Rake the leaves', kind: 'oneoff', meta: '1h' }] }]}
        name={(item) => <button type="button">{item.title}</button>}
        onPress={(item) => press(item.id)}
        empty="Nothing is waiting."
      />,
    );
    const list = screen.getByRole('group', { name: 'Can go today' });
    expect(within(list).getAllByRole('button').map((b) => b.textContent)).toEqual(['Rake the leaves']);
    expect(list.querySelector('.lrowtrail')).toBeNull();
    fireEvent.pointerDown(within(list).getByRole('listitem'));
    expect(press).toHaveBeenCalledWith('t1');
  });
});

describe('ChoiceField', () => {
  it('is a radio group of up to three short values, the arrows choosing, with one tab stop', async () => {
    function Choose() {
      const [v, setV] = useState<'calendar' | 'list'>('calendar');
      return <ChoiceField<'calendar' | 'list'> label="Timeline view" options={[['calendar', 'Calendar'], ['list', 'List']]} value={v} onChange={setV} />;
    }
    render(<Choose />);
    const group = screen.getByRole('radiogroup', { name: 'Timeline view' });
    expect(group).not.toHaveClass('stacked');
    const [cal, list] = within(group).getAllByRole('radio');
    expect([cal!.tabIndex, list!.tabIndex]).toEqual([0, -1]);
    cal!.focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(list).toHaveAttribute('aria-checked', 'true');
    expect(list).toHaveFocus();
  });

  it('stacks at large text, and opens a list for more than three, its field named label then value', async () => {
    large.on = true;
    render(<ChoiceField label="Repeat" options={[['day', 'Every day'], ['week', 'Weekdays']]} value="day" onChange={() => {}} />);
    expect(screen.getByRole('radiogroup', { name: 'Repeat' })).toHaveClass('stacked');
    cleanup();
    large.on = false;
    const days = [['mon', 'Monday'], ['tue', 'Tuesday'], ['wed', 'Wednesday'], ['thu', 'Thursday']] as const;
    render(
      <On>
        <ChoiceField label="Day" options={days} value="tue" onChange={() => {}} />
      </On>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Day Tuesday' }));
    expect(within(screen.getByRole('dialog', { name: 'Day' })).getByRole('radio', { name: 'Tuesday' })).toHaveAttribute('aria-checked', 'true');
  });
});

describe('Toggle', () => {
  it('says whether it’s on, with a leading tick only when on', async () => {
    function T() {
      const [on, setOn] = useState(false);
      return (
        <Toggle pressed={on} onChange={setOn}>
          Errands
        </Toggle>
      );
    }
    render(<T />);
    const t = screen.getByRole('button', { name: 'Errands' });
    expect(t.querySelector('[data-icon="done"]')).toBeNull();
    await userEvent.click(t);
    expect(t).toHaveAttribute('aria-pressed', 'true');
    expect(t.querySelector('[data-icon="done"]')).not.toBeNull();
  });
});

describe('FormRow', () => {
  it('labels its field above it and ties help and error to it', () => {
    render(<FormRow label="Title" help="Short and specific" error="Give it a title">{(field) => <input className="field" {...field} />}</FormRow>);
    const input = screen.getByRole('textbox', { name: 'Title' });
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription('Short and specific Give it a title');
  });
});

describe('Empty and ErrorState', () => {
  it('say what is empty or what failed, with at most one action', async () => {
    const run = vi.fn();
    render(<Empty action={{ label: 'Add a one off', run }}>Nothing here yet.</Empty>);
    await userEvent.click(screen.getByRole('button', { name: 'Add a one off' }));
    expect(run).toHaveBeenCalled();
    cleanup();
    render(<ErrorState title="Couldn't open this screen" action={{ label: 'Reload', run }} />);
    expect(screen.getByRole('heading', { level: 1, name: "Couldn't open this screen" })).toBeVisible();
  });
});

describe('PlacingBar', () => {
  it('docks the toast above it, says its time line, and keeps Place here in reach when it can’t place', async () => {
    const place = vi.fn();
    const { container } = render(<PlacingBar name="Write the report" meta="Kitchen renovation · 1h" status="Overlaps Standup" place="Place here" canPlace={false} onPlace={place} cancel={{ label: 'Cancel', run: () => {} }} />);
    expect(container.querySelector('.placingbar')).toHaveAttribute('data-dock');
    expect(screen.getByRole('status')).toHaveTextContent('Overlaps Standup');
    const btn = screen.getByRole('button', { name: 'Place here' });
    expect(btn).toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(btn);
    expect(place).not.toHaveBeenCalled();
    expect(screen.getByRole('region', { name: 'Placing Write the report' })).toBeVisible();
  });
});

describe('CalendarKey', () => {
  it('names the kinds in the singular, then the strip’s states where the calendar has them', () => {
    render(<CalendarKey strip />);
    expect(within(screen.getByRole('list', { name: 'Kinds' })).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'Project', 'Practice', 'One off', 'Inbox item', 'Event', 'Information',
    ]);
    expect(within(screen.getByRole('list', { name: 'Times' })).getAllByRole('listitem')).toHaveLength(6);
  });
});

describe('SheetHead', () => {
  it('has a grabber, the title and the word Close on phone, and a chrome × named Close on desktop', () => {
    const { container } = render(
      <On layout="phone">
        <SheetHead title="Belongs to" onClose={() => {}} />
      </On>,
    );
    expect(container.querySelector('.grabber')).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Close' })).toHaveTextContent('Close');
    cleanup();
    render(
      <On>
        <SheetHead title="Belongs to" onClose={() => {}} />
      </On>,
    );
    const close = screen.getByRole('button', { name: 'Close' });
    expect(close).toHaveClass('chrome');
    expect(close).toHaveTextContent('');
  });
});

describe('PlacePicker', () => {
  it('lists Inbox and One offs first, then each goal over its places, and filters by name', async () => {
    const pick = vi.fn();
    render(
      <PlacePicker
        label="Places"
        groups={[
          { places: [{ id: 'inbox', name: 'Inbox', kind: 'inbox' }, { id: 'oneoffs', name: 'One offs', kind: 'oneoff' }] },
          { label: 'Bake bread', places: [{ id: 'p1', name: 'Make a starter', kind: 'project' }, { id: 'm1', name: 'First loaf', depth: 1 }] },
        ]}
        onPick={pick}
      />,
    );
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Inbox', 'One offs', 'Make a starter', 'First loaf']);
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search places' }), 'loaf');
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['First loaf']);
    await userEvent.click(screen.getByRole('button', { name: 'First loaf' }));
    expect(pick).toHaveBeenCalledWith('m1');
  });
});

describe('the layer stack', () => {
  it('makes the rest of the screen inert while a sheet is open, sparing live regions, and lifts it on close', () => {
    function Page() {
      const [open, setOpen] = useState(true);
      return (
        <>
          <main>
            <button type="button">Behind</button>
          </main>
          <div role="status" data-live="" />
          {open && (
            <Sheet label="Belongs to" onClose={() => setOpen(false)}>
              <p>Sheet</p>
            </Sheet>
          )}
        </>
      );
    }
    const { container } = render(
      <On>
        <Page />
      </On>,
    );
    const sheet = screen.getByRole('dialog', { name: 'Belongs to' });
    expect(Number(sheet.dataset.layer)).toBeGreaterThan(0);
    const main = container.querySelector('main')!;
    expect(main.inert).toBe(true);
    expect((container.querySelector('[data-live]') as HTMLElement).inert).toBeFalsy();
    act(() => void fireEvent.keyDown(sheet, { key: 'Escape' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(main.inert).toBe(false);
  });

  it('leaves the page live while a sheet steps aside for a drag, or is out of sight with its pane', () => {
    function Page(props: { aside: boolean }) {
      return (
        <>
          <main>
            <button type="button">Day</button>
          </main>
          <Sheet label="To schedule" aside={props.aside} onClose={() => {}}>
            <p>Sheet</p>
          </Sheet>
        </>
      );
    }
    const { container, rerender } = render(
      <On>
        <Page aside={false} />
      </On>,
    );
    const main = container.querySelector('main')!;
    expect(main.inert).toBe(true);
    rerender(
      <On>
        <Page aside />
      </On>,
    );
    expect(main.inert).toBe(false);
    rerender(
      <On>
        <Page aside={false} />
      </On>,
    );
    expect(main.inert).toBe(true);
    rerender(
      <On>
        <PaneShown.Provider value={false}>
          <Page aside={false} />
        </PaneShown.Provider>
      </On>,
    );
    expect(main.inert).toBe(false);
  });
});
