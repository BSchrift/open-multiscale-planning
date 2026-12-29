import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { expectOnePrimary } from '../../app/testing';
import { Pill, STATES } from '../Pill';
import { ActionBar, Button, CalendarKey, ConfirmQuestion, FoldHeader, KindMark, Meter, Stepper } from '.';

afterEach(cleanup);
const css = readFileSync(join(import.meta.dirname, 'ds.css'), 'utf8');

describe('ConfirmQuestion', () => {
  it('asks as an alertdialog named by its question, focus on Cancel, Esc backing out, Enter cancelling', async () => {
    const onYes = vi.fn();
    const onCancel = vi.fn();
    render(<ConfirmQuestion question="Delete Buy milk?" line="It goes from One offs." yes="Yes, delete" verb="destructive" onYes={onYes} onCancel={onCancel} />);
    const q = screen.getByRole('alertdialog', { name: 'Delete Buy milk?' });
    expect(q).toHaveAccessibleDescription('It goes from One offs.');
    const cancel = screen.getByRole('button', { name: 'Cancel' });
    expect(cancel).toHaveFocus();
    // esc shows on Cancel; Return never on Yes.
    expect(cancel.getAttribute('aria-keyshortcuts')).toBe('Escape');
    const yes = screen.getByRole('button', { name: 'Yes, delete' });
    expect(yes.className).toBe('btn pri danger');
    expect(yes.querySelector('kbd')).toBeNull();
    await userEvent.keyboard('{Enter}');
    expect(onCancel).toHaveBeenCalledOnce();
    await userEvent.keyboard('{Escape}');
    expect(onCancel).toHaveBeenCalledTimes(2);
    expect(onYes).not.toHaveBeenCalled();
  });

  it('fills Yes in the accent for every other question, and offers one stacked choice', () => {
    function Drop() {
      const [to, setTo] = useState<'move' | 'drop'>('move');
      return (
        <ConfirmQuestion<'move' | 'drop'>
          question="Reset this week's plan?"
          line="Its blocks come off the calendar."
          yes="Yes, reset"
          verb="primary"
          onYes={() => {}}
          onCancel={() => {}}
          choice={{ label: 'Its open tasks', options: [['move', 'Move to Second coat, Nov 27'], ['drop', 'Drop them, 2h off the project']], value: to, onChange: setTo }}
        />
      );
    }
    render(<Drop />);
    expect(screen.getByRole('button', { name: 'Yes, reset' }).className).toBe('btn pri');
    expect(screen.getByRole('radiogroup', { name: 'Its open tasks' })).toHaveClass('seg stacked');
  });
});

describe('Stepper', () => {
  it('names minus and plus in full, says the value in words as a status, and is off at its ends', async () => {
    function Left() {
      const [m, setM] = useState(5);
      return (
        <>
          <h2 id="q">How much is left?</h2>
          <Stepper labelledBy="q" value={m} steps={[5, 10, 15]} onChange={setM} shown={(n) => `${n}m`} said={(n) => `${n} minutes left`} less="5 minutes less" more="5 minutes more" row="Write the report" />
        </>
      );
    }
    render(<Left />);
    const group = screen.getByRole('group', { name: 'How much is left?' });
    const less = screen.getByRole('button', { name: '5 minutes less: Write the report' });
    expect(less).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('status')).toHaveTextContent('5 minutes left');
    await userEvent.click(screen.getByRole('button', { name: '5 minutes more: Write the report' }));
    expect(screen.getByRole('status')).toHaveTextContent('10 minutes left');
    expect(less).not.toHaveAttribute('aria-disabled');
    expect(group.querySelector('.stepval > [aria-hidden="true"]')).toHaveTextContent('10m');
    // At its end the button says so and keeps focus.
    const more = screen.getByRole('button', { name: '5 minutes more: Write the report' });
    await userEvent.click(more);
    await userEvent.click(more);
    expect(screen.getByRole('status')).toHaveTextContent('15 minutes left');
    expect(more).toHaveAttribute('aria-disabled', 'true');
    expect(more).toHaveFocus();
  });
});

describe('FoldHeader', () => {
  it('is a button with aria-expanded, named by label and count, its chevron straight after', async () => {
    function Fold() {
      const [open, setOpen] = useState(false);
      return <FoldHeader label="Done" count={3} list="Kitchen renovation" open={open} onToggle={() => setOpen(!open)} />;
    }
    render(<Fold />);
    const fold = screen.getByRole('button', { name: 'Done, 3: Kitchen renovation' });
    expect(fold).toHaveAttribute('aria-expanded', 'false');
    expect(fold.lastElementChild?.getAttribute('data-icon')).toBe('chevron-down');
    await userEvent.click(fold);
    expect(fold).toHaveAttribute('aria-expanded', 'true');
    expect(fold.lastElementChild?.getAttribute('data-icon')).toBe('chevron-up');
  });
});

describe('Meter', () => {
  it('wraps bar and line in one meter, named by what it measures, its value in words', () => {
    render(
      <Meter label="This week" now={590} max={5880} parts={{ oneoff: 110, project: 360, practice: 120 }} said="9 hours 50 minutes planned: 6 hours projects, 2 hours practices, 1 hour 50 minutes one offs">
        9h 50m planned · 88h 10m free
      </Meter>,
    );
    const meter = screen.getByRole('meter', { name: 'This week' });
    expect(meter).toHaveAttribute('aria-valuenow', '590');
    expect(meter).toHaveAttribute('aria-valuemax', '5880');
    expect(meter).toHaveAttribute('aria-valuetext', '9 hours 50 minutes planned: 6 hours projects, 2 hours practices, 1 hour 50 minutes one offs');
    // The kinds in their one order, whatever order they came in, with a 2px gap in the surface's colour.
    expect([...meter.querySelectorAll('.meterfill')].map((f) => f.className)).toEqual(['meterfill k-project', 'meterfill k-practice', 'meterfill k-oneoff']);
    expect(css).toMatch(/\.meterfill \+ \.meterfill \{[^}]*border-left: var\(--border-emphasis\) solid var\(--meter-surface\)/);
    // Each shows, however small: 4px of its colour besides the gap.
    expect(css).toMatch(/\.meterfill \{[^}]*flex: 0 1 auto;[^}]*min-width: var\(--space-1\)/);
    expect(css).toMatch(/\.meterfill \+ \.meterfill \{[^}]*min-width: calc\(var\(--space-1\) \+ var\(--border-emphasis\)\)/);
    expect(css).toMatch(/\.meter \{[^}]*height: var\(--meter-h\);[^}]*border-radius: var\(--radius-pill\);[^}]*background: var\(--wash\)/);
  });

  it('draws nothing for nothing yet', () => {
    render(<Meter label="Bake bread" now={0} max={300} />);
    expect(screen.getByRole('meter', { name: 'Bake bread' }).querySelector('.meterfill')).toBeNull();
  });
});

describe('KindMark and CalendarKey', () => {
  it('mark a kind by its edge pattern, and key every kind, then the strip, in the singular', () => {
    const { container } = render(
      <>
        <KindMark kind="practice" />
        <CalendarKey strip />
      </>,
    );
    expect(container.querySelector('.kindmark.k-practice')).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByRole('list', { name: 'Kinds' })).toHaveTextContent('ProjectPracticeOne offEventInformation');
    expect(screen.getByRole('list', { name: 'Day strip' })).toHaveTextContent('FreePlannedBusyUnavailableThis taskSuggested');
    expect(css).toMatch(/\.keyblock,\s*\.keyswatch \{[^}]*width: max\(12px, 0\.75em\);[^}]*height: max\(16px, 1em\)/);
  });
});

describe('Pill', () => {
  it("draws a state with its table's mark and word, never an action's mark, and other words alone", () => {
    const { container } = render(
      <>
        <Pill tone="red">Overdue</Pill>
        <Pill tone="grey">Deleted</Pill>
        <Pill tone="grey">Dropped</Pill>
        <Pill tone="reason">Outside this stretch</Pill>
      </>,
    );
    const [overdue, deleted, dropped, reason] = [...container.querySelectorAll('.pill')];
    expect(overdue!.querySelector('[data-icon="warning"]')).not.toBeNull();
    expect(deleted!.querySelector('svg')).toBeNull();
    expect(dropped!.querySelector('[data-icon="dropped"]')).not.toBeNull();
    expect(Object.values(STATES).map((s) => s.icon)).not.toEqual(expect.arrayContaining(['close', 'bin', 'minus', 'plus', 'undo']));
    expect(reason!.querySelector('svg')).toBeNull();
    expect(reason).toHaveClass('p-reason');
  });
});

describe('expectOnePrimary', () => {
  it('fails a view with two filled buttons, and passes one behind an open layer', () => {
    const { container, rerender } = render(
      <>
        <Button variant="primary">Start planning</Button>
        <Button variant="primary">Start</Button>
      </>,
    );
    expect(() => expectOnePrimary(container)).toThrow('Two filled buttons in one view: "Start planning", "Start"');
    rerender(
      <>
        <div inert>
          <Button variant="primary">Start planning</Button>
        </div>
        <Button variant="primary">Save</Button>
      </>,
    );
    expect(() => expectOnePrimary(container)).not.toThrow();
  });
});

describe('ActionBar', () => {
  it('puts the primary last beside the others, and first in the DOM at the large text sizes', () => {
    const bar = () => (
      <ActionBar primary={<Button variant="primary">Save</Button>}>
        <Button>Cancel</Button>
      </ActionBar>
    );
    const { container, unmount } = render(bar());
    expect([...container.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Cancel', 'Save']);
    unmount();
    // The probe reads the text size from the layout's root: 28px is AX1's Body.
    const root = document.createElement('div');
    root.dataset.layout = 'phone';
    root.style.fontSize = '28px';
    document.body.append(root);
    const large = render(bar(), { container: root });
    expect([...large.container.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Save', 'Cancel']);
    root.remove();
  });
});
