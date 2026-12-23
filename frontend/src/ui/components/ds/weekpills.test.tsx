import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WeekChoice } from './WeekPills';
import { WeekPills } from './WeekPills';

afterEach(cleanup);

describe('WeekPills', () => {
  function Pills(props: { onChange?(week: WeekChoice): void; keys?: { this: string; next: string } }) {
    const [week, setWeek] = useState<WeekChoice>(null);
    return (
      <WeekPills
        value={week}
        onChange={(next) => {
          setWeek(next);
          props.onChange?.(next);
        }}
        {...(props.keys ? { keys: props.keys } : {})}
      />
    );
  }

  it('is a group of two toggles named in full, with "Add to" shown but not read', () => {
    render(<Pills keys={{ this: 'Alt+W', next: 'Alt+N' }} />);
    const group = screen.getByRole('group', { name: 'Add to a week' });
    const pills = within(group).getAllByRole('button');
    expect(pills.map((p) => p.getAttribute('aria-label'))).toEqual(['Add to this week', 'Add to next week']);
    expect(pills.map((p) => p.textContent)).toEqual(['This week', 'Next week']);
    expect(pills.map((p) => p.getAttribute('aria-pressed'))).toEqual(['false', 'false']);
    expect(pills.map((p) => p.getAttribute('aria-keyshortcuts'))).toEqual(['Alt+W', 'Alt+N']);
    expect(within(group).getByText('Add to')).toHaveAttribute('aria-hidden', 'true');
  });

  it('turns a pill on, the other off, and the one on off again, so at most one is on', async () => {
    const onChange = vi.fn();
    render(<Pills onChange={onChange} />);
    const thisWeek = screen.getByRole('button', { name: 'Add to this week' });
    const nextWeek = screen.getByRole('button', { name: 'Add to next week' });
    await userEvent.click(thisWeek);
    expect(thisWeek).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(nextWeek);
    expect(thisWeek).toHaveAttribute('aria-pressed', 'false');
    expect(nextWeek).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(nextWeek);
    expect(nextWeek).toHaveAttribute('aria-pressed', 'false');
    expect(onChange.mock.calls).toEqual([['this'], ['next'], [null]]);
  });

  it('keeps each pill as wide as its strong text, so choosing one moves nothing', () => {
    render(<Pills />);
    for (const pill of screen.getAllByRole('button')) expect(pill.querySelector('.weekface')).toHaveAttribute('data-text', pill.textContent);
  });

  it('given dates, shows each week by its name and says its dates after it, unless the dates are its name', () => {
    render(<WeekPills value={null} onChange={() => undefined} names={['Next week', 'Nov 16 to 22']} dates={['Nov 9 to 15', 'Nov 16 to 22']} />);
    const pills = screen.getAllByRole('button');
    expect(pills.map((p) => p.textContent)).toEqual(['Next week', 'Nov 16 to 22']);
    expect(pills.map((p) => p.getAttribute('aria-label'))).toEqual(['Add to next week, Nov 9 to 15', 'Add to Nov 16 to 22']);
  });

  it('with letterKeys, takes W and N while a pill has focus, named by aria-keyshortcuts, and keeps them from the page', async () => {
    const onChange = vi.fn();
    const page = vi.fn();
    render(
      <div onKeyDown={page}>
        <WeekPills value={null} onChange={onChange} names={['Nov 2 to 8', 'Nov 9 to 15']} letterKeys />
      </div>,
    );
    const first = screen.getByRole('button', { name: 'Add to Nov 2 to 8' });
    expect(first).toHaveAttribute('aria-keyshortcuts', 'W');
    expect(screen.getByRole('button', { name: 'Add to Nov 9 to 15' })).toHaveAttribute('aria-keyshortcuts', 'N');
    first.focus();
    await userEvent.keyboard('n');
    await userEvent.keyboard('w');
    expect(onChange.mock.calls).toEqual([['next'], ['this']]);
    expect(page).not.toHaveBeenCalled();
  });
});
