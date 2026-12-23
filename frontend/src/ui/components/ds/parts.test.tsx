import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { systemClock } from '../../../core/clock';
import type { Platform } from '../../../platform/types';
import { AppProvider, PaneShown } from '../../app/store';
import type { Layout } from '../../app/registry';
import { Menu } from '../Menu';
import { Popover } from '../Popover';
import { Sheet } from '../Sheet';
import { topLayer, useDialogFocus } from '../useDialogFocus';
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
  FieldButton,
  FlowFrame,
  FormRow,
  Icon,
  Keycap,
  keysSaid,
  ListRow,
  Meter,
  meterWords,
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
  ToScheduleList,
  toScheduleState,
  Timeline,
  Toggle,
  Tooltip,
} from '.';
import type { IconName } from '.';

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

  const tabOrder = async () => {
    const order: (string | null)[] = [];
    for (let i = 0; i < 3; i++) {
      await userEvent.tab();
      order.push(document.activeElement!.textContent);
    }
    return order;
  };

  it('is tabbed in the order it reads, side by side and stacked at large text', async () => {
    render(bar);
    expect(await tabOrder()).toEqual(['Back', 'Skip', 'Finish']);
    cleanup();
    large.on = true;
    render(bar);
    expect(await tabOrder()).toEqual(['Finish', 'Skip', 'Back']);
  });

  // jsdom lays nothing out, so each button says how wide it is and the bar how much room it has.
  it('stacks when its buttons are too wide for one row, and not when they fit', () => {
    const width = (el: HTMLElement) => (el.tagName === 'BUTTON' ? 100 : 0);
    const offset = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return width(this);
    });
    const room = vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(250);
    render(bar);
    expect(names(screen.getAllByRole('button'))).toEqual(['Finish', 'Skip', 'Back']);
    cleanup();
    room.mockReturnValue(320);
    render(bar);
    expect(names(screen.getAllByRole('button'))).toEqual(['Back', 'Skip', 'Finish']);
    offset.mockRestore();
    room.mockRestore();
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

  // At the largest text sizes only the tab bar and the primary's bar stay pinned.
  it('unpins its heads before its foot when together they take over half the window, counting one head at a time', () => {
    const heights: Record<string, number> = { One: 200, Two: 150, Foot: 150 };
    const offset = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return heights[this.textContent ?? ''] ?? 0;
    });
    const draw = () => {
      const { container } = render(
        <div style={{ overflowY: 'auto' }}>
          <PinnedBar edge="top">One</PinnedBar>
          <PinnedBar edge="top">Two</PinnedBar>
          <PinnedBar edge="bottom">Foot</PinnedBar>
        </div>,
      );
      return [...container.querySelectorAll('.pinnedbar')].map((bar) => bar.hasAttribute('data-unpinned'));
    };
    // jsdom's window is 768px tall: 200 for the taller head and 150 for the foot fit in 384.
    expect(draw()).toEqual([false, false, false]);
    cleanup();
    heights.Foot = 300;
    expect(draw()).toEqual([true, true, false]);
    cleanup();
    heights.Foot = 400;
    expect(draw()).toEqual([true, true, true]);
    offset.mockRestore();
  });
});

describe('Button', () => {
  it('keeps its words, look and focus while busy, ignores presses, and says what it does once', async () => {
    const run = vi.fn();
    const { rerender } = render(
      <Button variant="primary" busySaid="Signing in." onClick={run}>
        Sign in
      </Button>,
    );
    const btn = screen.getByRole('button', { name: 'Sign in' });
    btn.focus();
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
    rerender(
      <Button variant="primary" busy busySaid="Signing in." onClick={run}>
        Sign in
      </Button>,
    );
    expect(btn).toHaveFocus();
    expect(btn).toHaveClass('pri');
    expect(btn).toHaveTextContent('Sign in');
    expect(btn).toHaveAttribute('aria-busy', 'true');
    expect(btn).toHaveAttribute('aria-disabled', 'true');
    expect(btn).not.toBeDisabled();
    await userEvent.click(btn);
    expect(run).not.toHaveBeenCalled();
    expect(screen.getByRole('status')).toHaveTextContent('Signing in.');
  });

  it("doesn't submit its form while busy", async () => {
    const submit = vi.fn((event: { preventDefault(): void }) => event.preventDefault());
    render(
      <form onSubmit={submit}>
        <Button busy>Save</Button>
      </form>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(submit).not.toHaveBeenCalled();
  });

  it('shows the key that presses it, which screen readers get from the button alone', () => {
    render(<Button keys="Escape">Cancel</Button>);
    const btn = screen.getByRole('button', { name: 'Cancel' });
    expect(btn).toHaveAttribute('aria-keyshortcuts', 'Escape');
    expect(btn.querySelector('.keycap')).toHaveTextContent('esc');
  });

  it('names an icon button in a tooltip after half a second under the pointer, at once on keyboard focus, never on a press', async () => {
    vi.useFakeTimers();
    try {
      render(<Button variant="icon" icon="chevron-left" label="Previous week" />);
      const btn = screen.getByRole('button', { name: 'Previous week' });
      const tip = () => document.querySelector('.tooltip');
      fireEvent.pointerEnter(btn, { pointerType: 'mouse' });
      act(() => void vi.advanceTimersByTime(400));
      expect(tip()).toBeNull();
      act(() => void vi.advanceTimersByTime(200));
      expect(tip()).toHaveTextContent('Previous week');
      // It repeats the name, so it says nothing more.
      expect(tip()).toHaveAttribute('aria-hidden', 'true');
      expect(btn).not.toHaveAttribute('aria-describedby');
      fireEvent.pointerDown(btn, { pointerType: 'mouse' });
      expect(tip()).toBeNull();
      fireEvent.pointerEnter(btn, { pointerType: 'touch' });
      act(() => void vi.advanceTimersByTime(1000));
      expect(tip()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
    cleanup();
    render(<Button variant="icon" icon="chevron-left" label="Previous week" />);
    await userEvent.tab();
    expect(document.querySelector('.tooltip')).toHaveTextContent('Previous week');
  });
});

describe('Keycap', () => {
  it('reads its keys out in words where they are the content', () => {
    render(<Keycap keys="Alt+Space" read />);
    expect(screen.getByText('Option Space')).toBeInTheDocument();
    expect(keysSaid('Enter')).toBe('Return');
  });
});

describe('Pill', () => {
  it("draws a state's own mark before its word, and a plain word alone", () => {
    render(
      <>
        <Pill>Overdue</Pill>
        <Pill>On track</Pill>
        <Pill tone="grey">New</Pill>
      </>,
    );
    expect(screen.getByText('Overdue')).toHaveClass('p-r');
    expect(screen.getByText('Overdue').querySelector('[data-icon]')).toHaveAttribute('data-icon', 'warning');
    expect(screen.getByText('On track').querySelector('[data-icon]')).toBeNull();
    expect(screen.getByText('New').querySelector('[data-icon]')).toBeNull();
  });

  it('gives no two states or answers the same drawing, but for the tones of one mark', () => {
    const marks = new Set(Object.values(STATES).flatMap((s) => (s.icon ? [s.icon] : [])));
    // A state never borrows the drawing of something you press.
    for (const action of ['close', 'bin', 'undo', 'plus', 'minus'] as const) expect(marks).not.toContain(action);
    const drawn = [...marks, 'partly', 'not-done', 'no-answer'].map((name) => {
      const { container } = render(<Icon name={name as IconName} />);
      return container.querySelector('svg')!.innerHTML;
    });
    expect(new Set(drawn).size).toBe(drawn.length);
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
  it('names the window after the page in view, and leaves it as the page goes out of sight', () => {
    const page = (shown: boolean) => (
      <On>
        <PaneShown.Provider value={shown}>
          <PageHead title="Analytics" />
        </PaneShown.Provider>
      </On>
    );
    const { rerender } = render(page(true));
    expect(document.title).toBe('Analytics · Multiscale');
    rerender(page(false));
    expect(document.title).toBe('Multiscale');
  });

  it('folds its title into one line once it has scrolled away, and not at large text', () => {
    let see: ((entries: { isIntersecting: boolean; boundingClientRect: { top: number } }[]) => void) | undefined;
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(callback: typeof see) {
          see = callback;
        }
        observe() {}
        disconnect() {}
      },
    );
    const { container } = render(
      <On>
        <PageHead title="Analytics" />
      </On>,
    );
    expect(container.querySelector('.pageheadfold')).toBeEmptyDOMElement();
    act(() => see!([{ isIntersecting: false, boundingClientRect: { top: -40 } }]));
    expect(container.querySelector('.pageheadfold')).toHaveTextContent('Analytics');
    // The heading is still the only one.
    expect(container.querySelector('.pageheadfold')).toHaveAttribute('aria-hidden', 'true');
    act(() => see!([{ isIntersecting: true, boundingClientRect: { top: 0 } }]));
    expect(container.querySelector('.pageheadfold')).toBeEmptyDOMElement();
    cleanup();
    large.on = true;
    see = undefined;
    render(
      <On>
        <PageHead title="Analytics" />
      </On>,
    );
    expect(see).toBeUndefined();
    vi.unstubAllGlobals();
  });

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

  it('opens from its title, named by it and the states its marks show, with the meta and every control beside it', async () => {
    const open = vi.fn();
    render(<ListRow onOpen={open} title="Collect the sources" states={['has details']} meta="2h left" metaSaid="2 hours left" trailing={<Button size="compact">Schedule…</Button>} />);
    const title = screen.getByRole('button', { name: 'Collect the sources, has details' });
    expect(within(title).queryByRole('button')).toBeNull();
    // Read at a stop of its own, in full words, and not in the button's name or description.
    expect(title).not.toHaveTextContent('2');
    expect(title).not.toHaveAttribute('aria-describedby');
    expect(screen.getByText('2 hours left')).toBeInTheDocument();
    expect(screen.getByText('2h left')).toHaveAttribute('aria-hidden', 'true');
    await userEvent.click(title);
    expect(open).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole('button', { name: 'Schedule…' }));
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('ends in a chevron only where it goes to a page or opens a list', () => {
    const { container } = render(
      <>
        <ListRow title="One offs" goes="page" onOpen={() => {}} />
        <ListRow title="Call the bank" onOpen={() => {}} />
      </>,
    );
    expect([...container.querySelectorAll('.lrow')].map((row) => !!row.querySelector('[data-icon="chevron-right"]'))).toEqual([true, false]);
  });
});

describe('Meter', () => {
  it('is one meter, named by what it measures, its first number named against the total and each part said', () => {
    render(
      <Meter
        label="This week"
        value={590}
        total={5880}
        valueWord="planned"
        note={{ shown: '88h 10m free', said: '88 hours 10 minutes free' }}
        parts={[{ kind: 'project', value: 360 }, { kind: 'practice', value: 230 }]}
      />,
    );
    const meter = screen.getByRole('meter', { name: 'This week' });
    expect(meter).toHaveAttribute('aria-valuenow', '590');
    expect(meter).toHaveAttribute('aria-valuemax', '5880');
    expect(meter).toHaveAttribute('aria-valuetext', '9 hours 50 minutes planned of 98 hours, projects 6 hours, practices 3 hours 50 minutes, 88 hours 10 minutes free');
    expect(meter.querySelector('.meterline')).toHaveTextContent('9h 50m planned of 98h · 88h 10m free');
    expect(meter.querySelector('.meterline')).toHaveAttribute('aria-hidden', 'true');
    expect(meter.querySelectorAll('.meterfill')).toHaveLength(2);
  });

  it('reads full past its total, and can count things and name the total', () => {
    render(<Meter label="Over" value={70} total={60} valueWord="worked" totalWord="planned" bare />);
    const over = screen.getByRole('meter', { name: 'Over' });
    expect([over.getAttribute('aria-valuenow'), over.getAttribute('aria-valuemax')]).toEqual(['70', '70']);
    expect(over).toHaveAttribute('aria-valuetext', '1 hour 10 minutes worked of 1 hour planned');
    expect(over.querySelector('.meterline')).toBeNull();
    expect(meterWords({ value: 3, total: 8, valueWord: 'done', totalWord: 'tasks', count: true }).shown).toBe('3 done of 8 tasks');
  });

  it('names each fixed column in full, and says which is on view', () => {
    render(
      <BarColumns
        label="This week by day"
        columns={[
          { name: 'Monday, 2 hours', label: 'M', value: 120 },
          { name: 'Tuesday, 30 minutes', label: 'T', value: 30, current: true },
        ]}
      />,
    );
    const items = screen.getAllByRole('listitem');
    expect(items.map((li) => li.getAttribute('aria-label'))).toEqual(['Monday, 2 hours', 'Tuesday, 30 minutes']);
    expect(items.map((li) => li.getAttribute('aria-current'))).toEqual([null, 'true']);
  });
});

describe('the questions', () => {
  it('ConfirmQuestion is an alertdialog labelled by its question, focus on Cancel, Esc backing out', async () => {
    const yes = vi.fn();
    const cancel = vi.fn();
    render(<ConfirmQuestion question="Delete Call the bank?" line="Its notes go with it." yes="Yes, delete" onYes={yes} onCancel={cancel} />);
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

  it('ConfirmQuestion fills Yes in red only to drop or delete, and puts Cancel first', () => {
    const look = (yes: string) => {
      cleanup();
      render(<ConfirmQuestion question="Sure?" yes={yes} onYes={() => {}} onCancel={() => {}} />);
      expect(screen.getAllByRole('button').map((b) => b.getAttribute('aria-keyshortcuts'))).toEqual(['Escape', null]);
      return screen.getByRole('button', { name: yes }).classList.contains('danger');
    };
    expect(['Yes, delete', 'Yes, drop', 'Yes, delete and sign in'].map(look)).toEqual([true, true, true]);
    expect(['Yes, mark done', 'Yes, reset'].map(look)).toEqual([false, false]);
  });

  it('ConfirmQuestion asks its one choice as a stacked radio group', () => {
    render(
      <ConfirmQuestion
        question="Drop Outline done?"
        yes="Yes, drop"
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
    expect(screen.queryByRole('tooltip')).toBeNull();
    await userEvent.hover(trigger);
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Write the report, 9am to 11am');
    expect(trigger).toHaveAccessibleDescription('Write the report, 9am to 11am');
    await userEvent.unhover(trigger);
    await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull());
    await userEvent.tab();
    expect(trigger).toHaveFocus();
    expect(screen.getByRole('tooltip')).toBeVisible();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('tooltip')).toBeNull();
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

  it('Stepper takes uneven steps, as an estimate does, and inside a form its buttons never submit it', async () => {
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
  it('in a list of several, names its group and each button for its row', () => {
    render(<RowQuestion question="Still want this?" name="Renew the passport" keep="Keep" drop="Drop" onKeep={() => undefined} onDrop={() => undefined} />);
    const asks = screen.getByRole('group', { name: 'Still want this? Renew the passport' });
    expect(within(asks).getByRole('button', { name: 'Keep: Renew the passport' })).toHaveTextContent(/^Keep$/);
    expect(within(asks).getByRole('button', { name: 'Drop: Renew the passport' })).toHaveClass('danger');
  });
});

describe('ToScheduleList', () => {
  const rake = { id: 't1', title: 'Rake the leaves', kind: 'oneoff', meta: '1h', metaSaid: '1 hour, One off' } as const;
  const waiting = { today: 1, week: 3, since: false };
  const card = (at: Partial<typeof waiting> & { folded?: boolean; kept?: boolean } = {}) =>
    render(<ToScheduleList as="card" waiting={{ ...waiting, ...at }} onWeek={() => undefined} since={<p>Since you planned</p>} end={<button type="button">Change</button>} groups={[{ label: 'Any day', unheaded: true, items: [rake] }]} />);

  it("opens a row from its title, its meta beside it in full words, with a press for a held drag", async () => {
    const [press, open] = [vi.fn(), vi.fn()];
    render(<ToScheduleList groups={[{ label: 'Any day', note: 'Nov 2', items: [rake] }]} onOpen={(x) => open(x.id)} onPress={(x) => press(x.id)} />);
    const group = screen.getByRole('region', { name: 'Any day' });
    expect(within(group).getByRole('heading', { name: 'Any day Nov 2' })).toBeVisible();
    await userEvent.click(within(group).getByRole('button', { name: 'Rake the leaves' }));
    expect(open).toHaveBeenCalledWith('t1');
    expect(press).toHaveBeenCalledWith('t1');
    expect(within(group).getByText('1 hour, One off')).toBeInTheDocument();
  });

  it("holds desktop Today's four states: its rows, its head line alone, folded beside Plan today, and left out", () => {
    expect([toScheduleState(waiting), toScheduleState({ ...waiting, today: 0 }), toScheduleState({ ...waiting, folded: true }), toScheduleState({ today: 0, week: 0, since: false })]).toEqual(['full', 'head', 'folded', 'out']);
    card();
    const full = screen.getByRole('region', { name: 'To schedule' });
    expect(within(full).getByRole('listitem')).toBeVisible();
    expect(full.lastElementChild).toHaveTextContent('Change');
    cleanup();
    card({ folded: true });
    const folded = screen.getByRole('region', { name: 'To schedule' });
    expect(folded.children).toHaveLength(1);
    expect(folded).toHaveTextContent('1 today · 3 this week');
    expect(within(folded).getByRole('button', { name: 'Change' })).toBeVisible();
    cleanup();
    card({ today: 0, week: 0 });
    expect(screen.queryByRole('region')).toBeNull();
  });

  it("as Week's band holds its title, its count and its cards in one row", async () => {
    const open = vi.fn();
    render(<ToScheduleList as="band" count="1 · 1h" empty="Everything this week is on the calendar." groups={[{ items: [{ ...rake, said: 'Rake the leaves, 1h, One off' }] }]} onOpen={(x) => open(x.id)} />);
    const band = screen.getByRole('region', { name: 'To schedule' });
    expect([...band.children].map((el) => el.tagName)).toEqual(['H2', 'DIV']);
    await userEvent.click(within(band).getByRole('button', { name: 'Rake the leaves, 1h, One off' }));
    expect(open).toHaveBeenCalledWith('t1');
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
    const picked = vi.fn();
    cleanup();
    render(
      <On>
        <ChoiceField label="Day" options={days} value="tue" onChange={picked} />
      </On>,
    );
    const field = screen.getByRole('button', { name: 'Day, Tuesday' });
    expect(field).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(field);
    const list = within(screen.getByRole('dialog', { name: 'Day' }));
    expect(list.getByRole('radio', { name: 'Tuesday' })).toHaveAttribute('aria-checked', 'true');
    // The arrows move along the list; it closes only on a choice.
    await userEvent.keyboard('{ArrowDown}{ArrowDown}');
    expect(list.getByRole('radio', { name: 'Thursday' })).toHaveFocus();
    expect(picked).not.toHaveBeenCalled();
    await userEvent.keyboard('{Enter}');
    expect(picked).toHaveBeenCalledWith('thu');
  });

  it("names an option by its words, with its line of detail as the description", () => {
    render(<ChoiceField label="Start" options={[['end', 'When this plan ends', 'Dec 28'], ['now', 'Now']]} value="end" onChange={() => {}} />);
    const option = screen.getByRole('radio', { name: 'When this plan ends' });
    expect(option).toHaveAccessibleDescription('Dec 28');
    expect(screen.getByRole('radiogroup', { name: 'Start' })).toHaveClass('stacked');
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

  it('a date field is named label then value, and says nothing opens, since the picker is the platform’s', () => {
    render(<FieldButton label="Day" value="Sat Nov 7" icon="calendar" onOpen={() => {}} />);
    const field = screen.getByRole('button', { name: 'Day, Sat Nov 7' });
    expect(field).not.toHaveAttribute('aria-expanded');
    expect(field).not.toHaveAttribute('aria-haspopup');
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
  it('has a grabber, the title and the word Close on phone, and a × named Close on desktop', () => {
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
    expect(close).toHaveClass('btn-icon');
    expect(close).toHaveTextContent('');
  });
});

describe('PlacePicker', () => {
  const groups = [
    { places: [{ id: 'inbox', name: 'Inbox', kind: 'inbox' }, { id: 'oneoffs', name: 'One offs', kind: 'oneoff' }] },
    { label: 'Bake bread', places: [{ id: 'p1', name: 'Make a starter', kind: 'project' }, { id: 'm1', name: 'First loaf', depth: 1 }] },
  ] as const;

  it('shows the chosen place in one field named label then value, and lists Inbox and One offs first, then each goal', async () => {
    const pick = vi.fn();
    render(
      <On>
        <PlacePicker label="Belongs to" groups={groups} chosen="p1" onPick={pick} />
      </On>,
    );
    const field = screen.getByRole('button', { name: 'Belongs to, Make a starter' });
    expect(field.querySelector('.kindmark')).toHaveClass('project');
    await userEvent.click(field);
    const list = screen.getByRole('listbox', { name: 'Belongs to' });
    expect(within(list).getAllByRole('option').map((o) => o.getAttribute('aria-label'))).toEqual(['Inbox', 'One offs', 'Make a starter, project', 'First loaf']);
    expect(within(list).getByRole('option', { name: 'Make a starter, project' })).toHaveAttribute('aria-selected', 'true');
    // Focus stays in the search, which finds by name, and Enter takes the match lit.
    const search = screen.getByRole('combobox', { name: 'Search belongs to' });
    expect(search).toHaveFocus();
    await userEvent.type(search, 'loaf{Enter}');
    expect(pick).toHaveBeenCalledWith('m1');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('ends its list with Add project and Add practice where they can be made', () => {
    render(<PlaceList label="Places" groups={groups} onPick={() => {}} add={{ project: () => {}, practice: () => {} }} />);
    expect(names(screen.getAllByRole('button'))).toEqual(['Add project', 'Add practice']);
  });
});

describe('FlowFrame', () => {
  it('has its steps as tabs with one tab stop, the arrows opening each, and says what is left on one', async () => {
    function Flow() {
      const [step, setStep] = useState('review');
      return (
        <On>
          <FlowFrame
            exit={<Button>Save and exit</Button>}
            title="Plan the week"
            steps={[{ id: 'review', label: 'Review' }, { id: 'pick', label: 'Pick' }, { id: 'schedule', label: 'Schedule', count: { n: 4, said: '4 to place' } }]}
            step={step}
            onStep={setStep}
          >
            <p>{step}</p>
          </FlowFrame>
        </On>
      );
    }
    render(<Flow />);
    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((t) => t.tabIndex)).toEqual([0, -1, -1]);
    expect(screen.getByRole('tab', { name: 'Schedule, 4 to place' })).toBeVisible();
    tabs[0]!.focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(tabs[1]).toHaveFocus();
    expect(tabs[1]).toHaveAttribute('aria-selected', 'true');
    await userEvent.keyboard('{End}');
    expect(screen.getByRole('tabpanel', { name: 'Schedule, 4 to place' })).toHaveTextContent('schedule');
  });
});

describe('Timeline', () => {
  it("draws the stretch's band and this week's column as two things, and says the stretch's dates", () => {
    const { container } = render(
      <Timeline
        label="Plan"
        start="2026-11-30"
        end="2027-01-24"
        today="2026-12-19"
        thisWeek="2026-12-14"
        band={{ from: '2026-12-14', to: '2027-01-10', label: 'Dec 14 to Jan 10' }}
        weeks={[]}
        rows={[{ id: 'k', name: 'Kitchen renovation, Nov 30 to Jan 17', kind: 'project', from: '2026-11-30', to: '2027-01-17' }]}
      />,
    );
    // 28 of the 56 days, from the 15th; and 7 of them.
    expect(container.querySelector('.tlband')).toHaveStyle({ left: '25%', width: '50%' });
    expect(container.querySelector('.tlweek')).toHaveStyle({ left: '25%', width: '12.5%' });
    expect(container.querySelector('.tlbandlabel')).toHaveTextContent('Stretch: Dec 14 to Jan 10');
  });
});

describe('a Sheet with its own head and foot', () => {
  it('has its title and Close at the top and its buttons at the bottom, around the content', async () => {
    const close = vi.fn();
    render(
      <On layout="phone">
        <Sheet label="Move to" title="Move to" onClose={close} foot={<ActionBar secondary={<Button>Cancel</Button>} primary={<Button variant="primary">Save</Button>} />}>
          <p>Places</p>
        </Sheet>
      </On>,
    );
    const sheet = screen.getByRole('dialog', { name: 'Move to' });
    expect(within(sheet).getByRole('heading', { name: 'Move to' })).toBeVisible();
    expect(within(sheet).getAllByRole('button').map((b) => b.textContent)).toEqual(['Close', 'Cancel', 'Save']);
    expect([...sheet.children].map((el) => el.className.split(' ')[0])).toEqual(['pinnedbar', 'sheetbody', 'pinnedbar']);
    await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }));
    expect(close).toHaveBeenCalled();
  });

  it('draws the hairline under its head only once the content has scrolled', () => {
    render(
      <On>
        <Sheet label="Move to" title="Move to" onClose={() => {}}>
          <p>Places</p>
        </Sheet>
      </On>,
    );
    // The app's stylesheets, which make a sheet scroll, aren't loaded here, so its scroller is the document.
    const head = document.querySelector('.pinnedbar')!;
    expect(head).not.toHaveAttribute('data-scrolled');
    document.documentElement.scrollTop = 20;
    fireEvent.scroll(document.documentElement);
    expect(head).toHaveAttribute('data-scrolled');
    document.documentElement.scrollTop = 0;
  });
});

describe('the layer stack', () => {
  // Each kind of layer over the page, opened beside it. Process, Capture and Search are dialogs on the same hook.
  function Dialog(props: { onClose(): void }) {
    const ref = useDialogFocus<HTMLDivElement>(props.onClose);
    return (
      <div ref={ref} role="dialog" aria-label="Layer" tabIndex={-1}>
        <p>Layer</p>
      </div>
    );
  }
  const LAYERS: Record<string, (close: () => void) => ReactNode> = {
    'a sheet': (close) => (
      <Sheet label="Layer" onClose={close}>
        <p>Layer</p>
      </Sheet>
    ),
    'a popover': (close) => (
      <Popover label="Layer" onClose={close}>
        <p>Layer</p>
      </Popover>
    ),
    'a full dialog': (close) => <Dialog onClose={close} />,
    'a menu': (close) => <Menu label="Layer" at={{ x: 0, y: 0 }} entries={[{ id: 'a', label: 'Edit' }]} onChoose={close} onClose={close} />,
  };
  it.each(Object.keys(LAYERS).flatMap((name) => (['desktop', 'phone'] as const).map((layout) => [name, layout] as const)))(
    '%s on %s takes the next place in the stack, keeps the page behind out of reach but not the toast, and lifts that on close',
    async (name, layout) => {
      function Page() {
        const [open, setOpen] = useState(false);
        return (
          <>
            <main>
              <button type="button" onClick={() => setOpen(true)}>
                Open
              </button>
            </main>
            <div role="status" data-live="" />
            {open && LAYERS[name]!(() => setOpen(false))}
          </>
        );
      }
      const { container } = render(
        <On layout={layout}>
          <Page />
        </On>,
      );
      const main = container.querySelector('main')!;
      await userEvent.click(screen.getByRole('button', { name: 'Open' }));
      const opened = (screen.queryByRole('dialog', { name: 'Layer' }) ?? screen.getByRole('menu', { name: 'Layer' })) as HTMLElement;
      // On phone a menu is in a sheet, with its head.
      const layer = opened.closest<HTMLElement>('.imenu') ?? opened;
      expect(topLayer()).toBe(layer);
      expect(layer).not.toHaveAttribute('aria-modal');
      expect(main).toHaveAttribute('inert');
      expect(container.querySelector('[data-live]')).not.toHaveAttribute('inert');
      await userEvent.keyboard('{Escape}');
      expect(layer).not.toBeInTheDocument();
      expect(main).not.toHaveAttribute('inert');
    },
  );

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
    expect(main).toHaveAttribute('inert');
    expect(container.querySelector('[data-live]')).not.toHaveAttribute('inert');
    act(() => void fireEvent.keyDown(sheet, { key: 'Escape' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(main).not.toHaveAttribute('inert');
  });

  // A page's sheet drawn again under a task's popup, as Undo brings its card back, isn't the top: the popup stays live.
  it("keeps an overlay's popup over a page's sheet that opens after it", () => {
    const page = (sheet: boolean) => (
      <On>
        <PaneShown.Provider value={true}>
          <main>Page</main>
          {sheet && (
            <Sheet label="To schedule" onClose={() => {}}>
              <p>Sheet</p>
            </Sheet>
          )}
        </PaneShown.Provider>
        <Dialog onClose={() => {}} />
      </On>
    );
    const { container, rerender } = render(page(false));
    const popup = screen.getByRole('dialog', { name: 'Layer' });
    rerender(page(true));
    const sheet = screen.getByRole('dialog', { name: 'To schedule' });
    expect(topLayer()).toBe(popup);
    expect(popup.closest('[inert]')).toBeNull();
    expect(sheet.closest('[inert]')).not.toBeNull();
    expect(container.querySelector('main')).toHaveAttribute('inert');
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
    expect(main).toHaveAttribute('inert');
    rerender(
      <On>
        <Page aside />
      </On>,
    );
    expect(main).not.toHaveAttribute('inert');
    rerender(
      <On>
        <Page aside={false} />
      </On>,
    );
    expect(main).toHaveAttribute('inert');
    rerender(
      <On>
        <PaneShown.Provider value={false}>
          <Page aside={false} />
        </PaneShown.Provider>
      </On>,
    );
    expect(main).not.toHaveAttribute('inert');
  });
});
