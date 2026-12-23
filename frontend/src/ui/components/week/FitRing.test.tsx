import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { FitRing } from './FitRing';

afterEach(cleanup);

const C = 2 * Math.PI * 15;
/** How far round each arc goes, as a share of the circle. */
const arcs = (svg: Element) =>
  Object.fromEntries(
    [...svg.querySelectorAll('circle')].map((c) => [c.getAttribute('class'), c.hasAttribute('stroke-dasharray') ? Number((Number(c.getAttribute('stroke-dasharray')!.split(' ')[0]) / C).toFixed(2)) : 1]),
  );

describe('FitRing', () => {
  it('fills an arc on its track with the share used, hidden from screen readers since its words say it', () => {
    const { container } = render(<FitRing share={0.4} state="calm" />);
    const svg = container.querySelector('svg')!;
    expect(svg).toHaveClass('fitring', 'calm');
    expect(svg).toHaveAttribute('aria-hidden', 'true');
    expect(arcs(svg)).toEqual({ ftrack: 1, ffill: 0.4 });
  });

  it('draws a change not yet made pale after the fill, never past full', () => {
    const { container } = render(<FitRing share={0.7} state="calm" extra={0.5} />);
    expect(arcs(container.querySelector('svg')!)).toEqual({ ftrack: 1, fnew: 1, ffill: 0.7 });
  });

  it('reads Nearly full where asked, and past full fills the whole ring with a line for how far over', () => {
    expect(render(<FitRing share={0.9} state="nearly" />).container.querySelector('svg')).toHaveClass('nearly');
    const over = render(<FitRing share={1.25} state="over" extra={0.2} />).container.querySelectorAll('svg')[0]!;
    expect(over).toHaveClass('over');
    expect(arcs(over)).toEqual({ ftrack: 1, ffill: 1, flap: 0.25 });
  });
});
