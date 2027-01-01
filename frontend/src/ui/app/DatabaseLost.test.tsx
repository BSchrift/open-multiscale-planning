import { act, cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { DatabaseLost } from './DatabaseLost';
import { renderInApp } from './testing';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('says the page needs reloading, and again when something else fails after it was put away', async () => {
  let lose = () => {};
  const t = await renderInApp(<DatabaseLost />, { onDatabaseLost: (listener) => ((lose = listener), () => undefined) });
  expect(t).toBeTruthy();
  expect(screen.queryByRole('dialog')).toBeNull();
  act(() => lose());
  const dialog = screen.getByRole('dialog', { name: "Couldn't open your data" });
  expect(dialog).toHaveTextContent('Reload the page.');
  await userEvent.click(screen.getByRole('button', { name: 'Close' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  act(() => lose());
  const reload = vi.fn();
  vi.stubGlobal('location', { ...location, reload });
  await userEvent.click(screen.getByRole('button', { name: 'Reload' }));
  expect(reload).toHaveBeenCalledOnce();
});
