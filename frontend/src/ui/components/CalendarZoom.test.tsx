import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { ZoomButtons } from './CalendarZoom';
import { HOUR_EDIT, HOUR_REST, hourHeight, hourLabelStep, ZOOM } from './zoom';

afterEach(cleanup);

describe("a calendar's zoom", () => {
  it("has four steps, as multiples of the calendars' shared hour", () => {
    // Today, Week and the Schedule step rest at 40px an hour: 40, 64, 96 and 128px.
    expect(ZOOM.map((z) => hourHeight(HOUR_REST, z))).toEqual([40, 64, 96, 128]);
    // And while blocks are being moved, 48px: each to a whole pixel.
    expect(ZOOM.map((z) => hourHeight(HOUR_EDIT, z))).toEqual([48, 77, 115, 154]);
    // The phone's day keeps its own steps, from 30pt.
    expect(ZOOM.map((z) => hourHeight(30, z))).toEqual([30, 48, 72, 96]);
  });

  it('labels every other hour until an hour is drawn 48px tall, then every hour', () => {
    expect(hourLabelStep(26)).toBe(2);
    expect(hourLabelStep(47)).toBe(2);
    expect(hourLabelStep(48)).toBe(1);
    expect(hourLabelStep(128)).toBe(1);
  });

  it('steps in and out a step at a time with named buttons, each stopping at its end, from wherever a pinch left it', async () => {
    let seen = 0;
    function Zoomed(props: { from: number }) {
      const [zoom, setZoom] = useState(props.from);
      seen = zoom;
      return <ZoomButtons zoom={zoom} onZoom={setZoom} />;
    }
    render(<Zoomed from={ZOOM[0]!} />);
    const group = screen.getByRole('group', { name: 'Calendar zoom' });
    const [zoomOut, zoomIn] = [screen.getByRole('button', { name: 'Zoom out' }), screen.getByRole('button', { name: 'Zoom in' })];
    expect(group).toContainElement(zoomOut);
    expect(zoomOut).toHaveAttribute('title', 'Zoom out');
    expect(zoomIn).toHaveAttribute('title', 'Zoom in');
    expect(zoomOut).toBeDisabled();
    for (const step of [1.6, 2.4, 3.2]) {
      await userEvent.click(zoomIn);
      expect(seen).toBe(step);
    }
    expect(zoomIn).toBeDisabled();
    for (const step of [2.4, 1.6, 1]) {
      await userEvent.click(zoomOut);
      expect(seen).toBe(step);
    }
    expect(zoomOut).toBeDisabled();
    cleanup();
    // Between steps, as a pinch leaves it, each button goes to the next step its way.
    render(<Zoomed from={2} />);
    await userEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(seen).toBe(2.4);
    cleanup();
    render(<Zoomed from={2} />);
    await userEvent.click(screen.getByRole('button', { name: 'Zoom out' }));
    expect(seen).toBe(1.6);
  });
});
