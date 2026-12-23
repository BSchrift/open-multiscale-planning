import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { FitBlock, stretchFitLine } from './FitBlock';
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
  for (const sheet of [false, true]) {
    describe(sheet ? 'in its sheet' : 'on Finish', () => {
      it('names the planned fill and the pace outline when it fits', () => {
        render(<FitBlock fit={fit(120, 1560)} sheet={sheet} />);
        expect(key()).toEqual(['Fits your pace', 'Your pace']);
      });

      it('adds the stripes when planned runs past your pace', () => {
        render(<FitBlock fit={fit(2700, 960)} sheet={sheet} />);
        expect(key()).toEqual(['Fits your pace', 'Over your pace', 'Your pace']);
      });

      it('leaves out the fill when nothing is planned', () => {
        render(<FitBlock fit={fit(0, 1020)} sheet={sheet} />);
        expect(key()).toEqual(['Your pace']);
      });

      it('has no key with no pace, as there are no bars', () => {
        render(<FitBlock fit={fit(120, null)} sheet={sheet} />);
        expect(key()).toEqual([]);
      });

      it('is hidden from screen readers, which read the totals and how it stands', () => {
        render(<FitBlock fit={fit(2700, 960)} sheet={sheet} />);
        expect(document.querySelector('.fitkey')).toHaveAttribute('aria-hidden', 'true');
        expect(screen.getByText('Over by about 29h.')).toBeInTheDocument();
        // In its sheet, whose title says it, it isn't titled twice.
        expect(screen.queryAllByRole('heading', { name: 'Does it fit?' })).toHaveLength(sheet ? 0 : 1);
      });
    });
  }
});

describe('the pinned line', () => {
  it('leads with how it stands, then planned against your pace, and says it in full words', () => {
    expect(stretchFitLine(fit(120, 1140))).toEqual({ state: 'calm', lead: 'Fits', line: '2h planned of 19h', said: 'Fits, 2 hours planned of 19 hours' });
    expect(stretchFitLine(fit(1080, 1140))).toEqual({ state: 'nearly', lead: 'Nearly full', line: '18h planned of 19h', said: 'Nearly full, 18 hours planned of 19 hours' });
    expect(stretchFitLine(fit(1680, 1140))).toEqual({ state: 'over', lead: 'Over by 9h', line: '28h planned of 19h', said: 'Over by 9 hours, 28 hours planned of 19 hours' });
    expect(stretchFitLine(fit(1150, 1140))).toMatchObject({ lead: 'Over by less than 1h' });
  });

  it('says there is no pace yet to answer with, and answers with nothing planned too', () => {
    expect(stretchFitLine(fit(720, null))).toMatchObject({ lead: 'No pace yet', line: '12h planned' });
    expect(stretchFitLine(fit(0, null))).toMatchObject({ lead: 'No pace yet', line: '0h planned' });
    expect(stretchFitLine(fit(0, 1140))).toMatchObject({ lead: 'Fits', line: '0h planned of 19h' });
  });
});
