import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { WeekNumbers } from '../../../core/weekNumbers';
import { numbersWords } from '../../../core/weekNumbers';
import { FitBar } from './FitBar';

afterEach(cleanup);

const week = (free: number) => ({ planned: { project: 600, practice: 150, one_off: 75, total: 825 }, free, available: 98 * 60, events: 1000, share: 825 / (825 + free) }) as unknown as WeekNumbers;
const widths = (c: HTMLElement) => [...c.querySelectorAll<HTMLElement>('.meterfill')].map((f) => [f.className.replace('meterfill ', ''), f.style.width]);

describe('FitBar', () => {
  it("fills by kind against the open time it's named against, so the bar, its name and the pair give one total", () => {
    const { container } = render(<FitBar numbers={week(3195)} state="calm" />);
    const bar = screen.getByRole('meter', { name: 'Planned this week' });
    expect(bar).toHaveAttribute('aria-valuetext', '13 hours 45 minutes planned of 67 hours');
    expect([bar.getAttribute('aria-valuenow'), bar.getAttribute('aria-valuemax')]).toEqual(['825', '4020']);
    expect(widths(container).map(([k]) => k)).toEqual(['k-project', 'k-practice', 'k-oneoff']);
    expect(numbersWords(week(3195))).toMatchObject({ planned: '13h 45m planned', rest: '53h 15m free', line: '13h 45m planned of 67h' });
  });

  it('draws a change pale after the fill before it is made, and is all fill past full', () => {
    const { container, rerender } = render(<FitBar numbers={week(3195)} state="calm" extra={402} apart />);
    expect(widths(container).at(-1)).toEqual(['extra', '10%']);
    expect(screen.queryByRole('meter')).toBeNull();
    rerender(<FitBar numbers={week(-120)} state="over" apart />);
    expect(container.querySelector('.fitmeter')).toHaveClass('over');
    const total = widths(container).reduce((sum, [, w]) => sum + parseFloat(w!), 0);
    expect(total).toBeCloseTo(100);
  });
});
