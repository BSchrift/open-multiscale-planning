import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { FitBlock } from './FitBlock';
import type { Fit } from './model';

afterEach(cleanup);

const fit = (planned: number, capacity: number | null): Fit => ({
  plans: [],
  startsLater: () => false,
  planned,
  ahead: { start: '2027-01-01', end: '2027-03-31' } as Fit['ahead'],
  weeks: 13,
  pace: capacity == null ? null : { perWeek: Math.round(capacity / 13), weeks: 1, unanswered: 0 },
  capacity,
  over: capacity != null && planned > capacity,
  noTasks: 0,
});

// The key names each kind of mark the bars draw, and only those drawn.
const key = () => [...document.querySelectorAll('.fitkey > span')].map((s) => s.textContent);

describe('the key to the bars', () => {
  for (const whole of [false, true]) {
    describe(whole ? 'on Finish' : 'pinned', () => {
      it('names the planned fill and the pace outline when it fits', () => {
        render(<FitBlock fit={fit(120, 1560)} whole={whole} />);
        expect(key()).toEqual(['Fits your pace', 'Your pace']);
      });

      it('adds the stripes when planned runs past your pace', () => {
        render(<FitBlock fit={fit(2700, 960)} whole={whole} />);
        expect(key()).toEqual(['Fits your pace', 'Over your pace', 'Your pace']);
      });

      it('leaves out the fill when nothing is planned', () => {
        render(<FitBlock fit={fit(0, 1020)} whole={whole} />);
        expect(key()).toEqual(['Your pace']);
      });

      it('has no key with no pace, as there are no bars', () => {
        render(<FitBlock fit={fit(120, null)} whole={whole} />);
        expect(key()).toEqual([]);
      });

      it('is hidden from screen readers, which read the totals and how it stands', () => {
        render(<FitBlock fit={fit(2700, 960)} whole={whole} />);
        expect(document.querySelector('.fitkey')).toHaveAttribute('aria-hidden', 'true');
        expect(screen.getByRole('region', { name: 'Does it fit?' })).toHaveTextContent('Over by about 29h.');
      });
    });
  }
});
