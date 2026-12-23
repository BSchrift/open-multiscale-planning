import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Card, Chip, Empty, Icon, ItemRow, Loading, ListRow, Segmented, Switch, TextField } from '.';

import { expectItemRows } from '../../app/testing';

afterEach(cleanup);
const css = readFileSync(join(import.meta.dirname, 'ds.css'), 'utf8');

describe('Chip', () => {
  it('is a toggle that says whether it’s on', async () => {
    const onClick = vi.fn();
    render(<Chip pressed={false} onClick={onClick}>Mon</Chip>);
    const chip = screen.getByRole('button', { name: 'Mon' });
    expect(chip).toHaveAttribute('aria-pressed', 'false');
    expect(chip).toHaveClass('chip');
    await userEvent.click(chip);
    expect(onClick).toHaveBeenCalledOnce();
  });
});

describe('Card', () => {
  it('is a section named by its heading, with its actions beside it', () => {
    render(
      <Card title="To schedule" actions={<button type="button">Schedule…</button>}>
        <p>Nothing waiting.</p>
      </Card>,
    );
    const card = screen.getByRole('region', { name: 'To schedule' });
    expect(card).toHaveClass('card');
    expect(card.querySelector('.cardhead button')).toHaveTextContent('Schedule…');
  });
});

describe('ListRow', () => {
  it('puts its title and meta first and its trailing icons in one column', () => {
    render(<ListRow title="Call the bank" meta="15m estimate" trailing={<Icon name="chevron-right" />} />);
    const row = screen.getByText('Call the bank').closest('.lrow')!;
    expect(row.querySelector('.lrowmeta')).toHaveTextContent('15m estimate');
    expect(row.querySelector('.lrowtrail svg')).not.toBeNull();
    // A fixed column, so a pencil and a chevron line up from row to row.
    expect(css).toMatch(/\.lrow \{[^}]*grid-template-columns: minmax\(0, 1fr\) auto/);
  });
});

describe('TextField', () => {
  it('labels its field and ties its help and error to it', () => {
    render(<TextField label="Title" value="" onChange={() => {}} help="Short and specific" error="Give it a title" />);
    const field = screen.getByRole('textbox', { name: 'Title' });
    expect(field).toHaveAccessibleDescription('Short and specific Give it a title');
    expect(field).toHaveAttribute('aria-invalid', 'true');
    // The error carries the warning icon, and the field a 2px --danger edge.
    expect(screen.getByText('Give it a title').querySelector('[data-icon="warning"]')).not.toBeNull();
    const shell = readFileSync(join(import.meta.dirname, '../../styles/shell.css'), 'utf8');
    expect(shell).toMatch(/\[aria-invalid='true'\] \{[^}]*border-color: var\(--danger\);[^}]*box-shadow: inset 0 0 0 var\(--border-hairline\) var\(--danger\)/);
    expect(shell).toMatch(/::placeholder \{[^}]*color: var\(--ink-3\);[^}]*opacity: 1/);
  });
});

describe('Switch', () => {
  it('is a switch that turns on and off, named by its label', async () => {
    function On() {
      const [on, setOn] = useState(false);
      return <Switch checked={on} onChange={setOn} label="Add to this week" />;
    }
    render(<On />);
    const sw = screen.getByRole('switch', { name: 'Add to this week' });
    expect(sw).toHaveAttribute('aria-checked', 'false');
    await userEvent.click(sw);
    expect(sw).toHaveAttribute('aria-checked', 'true');
  });
});

describe('Segmented', () => {
  it('is a radio group with one tab stop, the arrow keys choosing', async () => {
    function View() {
      const [view, setView] = useState<'calendar' | 'list'>('calendar');
      return <Segmented<'calendar' | 'list'> label="Timeline view" options={[['calendar', 'Calendar'], ['list', 'List']]} value={view} onChange={setView} />;
    }
    render(<View />);
    const group = screen.getByRole('radiogroup', { name: 'Timeline view' });
    expect(group).toHaveClass('seg');
    const [calendar, list] = [screen.getByRole('radio', { name: 'Calendar' }), screen.getByRole('radio', { name: 'List' })];
    expect(calendar).toHaveAttribute('aria-checked', 'true');
    expect(list).toHaveAttribute('tabindex', '-1');
    await userEvent.tab();
    expect(calendar).toHaveFocus();
    await userEvent.keyboard('{ArrowRight}');
    expect(list).toHaveFocus();
    expect(list).toHaveAttribute('aria-checked', 'true');
    await userEvent.keyboard('{ArrowDown}');
    expect(calendar).toHaveAttribute('aria-checked', 'true');
    await userEvent.click(list);
    expect(list).toHaveAttribute('aria-checked', 'true');
  });

  it('stacks its options one a line, for sentence options and at the large text sizes, with Chip’s chosen look', () => {
    render(<Segmented<'end' | 'now'> stacked label="When should it start?" options={[['end', 'When this plan ends, Dec 21'], ['now', 'End this plan now and start again']]} value="end" onChange={() => {}} />);
    expect(screen.getByRole('radiogroup', { name: 'When should it start?' })).toHaveClass('seg stacked');
    expect(css).toMatch(/\.seg\.stacked,\s*:root\[data-text='large'\] \.seg \{[^}]*flex-direction: column/);
    expect(css).toMatch(/\.seg > button\[aria-checked='true'\] \{[^}]*background: var\(--accent-tint\)/);
  });
});

describe('ItemRow', () => {
  const row = (extra = {}) => (
    <ItemRow id="t1" title="Collect the sources" states={['has details', 'done']} marks={<Icon name="notes" />} onOpen={() => {}} meta="1h · Due Wed" metaSaid="1 hour, due Wednesday" trailing={<button type="button">Choose a time</button>} {...extra} />
  );
  it('is opened by its title, named by it then its marks, with its meta and its action beside that button', () => {
    render(row());
    const title = screen.getByRole('button', { name: 'Collect the sources, has details, done' });
    expect(title).toHaveAttribute('aria-haspopup', 'dialog');
    expect(title).not.toHaveAccessibleDescription();
    expect(screen.getByText('1 hour, due Wednesday')).not.toHaveAttribute('aria-hidden');
    expect(title.contains(screen.getByRole('button', { name: 'Choose a time' }))).toBe(false);
    expect(document.querySelector('.itemrow [data-icon^="chevron"]')).toBeNull();
    expectItemRows();
  });

  it('is refused with a control in its title, or a meta line nobody hears', () => {
    const { container } = render(row({ meta: <span aria-hidden="true">1h</span>, metaSaid: undefined }));
    expect(() => expectItemRows(container)).toThrow('hidden from screen readers');
    cleanup();
    render(row({ marks: <button type="button">x</button> }));
    expect(() => expectItemRows()).toThrow('nested');
  });
});

describe('Loading and Empty', () => {
  it('draws the head at once, a spinner after half a second, and says so only when it is slow', () => {
    vi.useFakeTimers();
    render(<Loading title="Analytics" said="Preparing your export." />);
    expect(screen.getByRole('heading', { level: 1, name: 'Analytics' })).toBeVisible();
    expect(document.querySelector('.spinner')).toBeNull();
    act(() => void vi.advanceTimersByTime(600));
    expect(document.querySelector('.spinner')).not.toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent('');
    act(() => void vi.advanceTimersByTime(4000));
    expect(screen.getByRole('status')).toHaveTextContent('Preparing your export.');
    vi.useRealTimers();
  });

  it('says an empty list in one line', () => {
    render(<Empty>Nothing done yet today.</Empty>);
    expect(screen.getByText('Nothing done yet today.').tagName).toBe('P');
  });
});
