import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { renderApp } from '../../app/testing';
import { begun, progressOf, tourOver } from '../../tour/progress';
import { TOURS } from '../../tour/tours';
import { voice } from '../../tour/words';

afterEach(cleanup);
beforeEach(() => localStorage.clear());

const words = voice.settings;
async function rows() {
  await renderApp();
  await userEvent.click(within(await screen.findByRole('navigation', { name: 'Main' })).getByRole('button', { name: 'Settings' }));
  return within(await screen.findByRole('region', { name: words.heading }));
}
const press = async (id: (typeof TOURS)[number]['id']) => userEvent.click((await rows()).getByRole('button', { name: `${words.again}: ${words[id]}` }));

describe("Settings' tutorials", () => {
  it('has a row for each, and a button on each that says which it is', async () => {
    const region = await rows();
    for (const { id } of TOURS) expect(region.getByRole('button', { name: `${words.again}: ${words[id]}` })).toBeVisible();
  });

  it.each(TOURS.map((t) => t.id))('shows %s again from its first page, and leaves the others as they were', async (id) => {
    for (const tour of TOURS) tourOver(tour.id, 'finished');
    await press(id);
    // What's only in setup is behind them, so the page after it comes first.
    await waitFor(() => expect(progressOf(id).asked).toBe(true));
    expect(progressOf(id)).toEqual({ pages: id === 'first-week' ? ['hours', 'mind'] : [], asked: true });
    for (const other of TOURS) if (other.id !== id) expect(progressOf(other.id).over).toBe('finished');
  });

  it('shows the one asked for, and none after it, to somebody from before there were any', async () => {
    for (const { id } of TOURS) expect(begun(id)).toBe(false);
    await press('first-week');
    await waitFor(() => expect(progressOf('first-week')).toMatchObject({ asked: true }));
    expect(progressOf('around').over).toBe('skipped');
    expect(progressOf('first-stretch').over).toBe('skipped');
  });
});
