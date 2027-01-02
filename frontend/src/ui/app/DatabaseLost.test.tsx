import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { CantOpenData, DatabaseLost } from './DatabaseLost';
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

it('in place of the app, when its data cannot be opened as it starts, says to reload on the web and to restart the apps', async () => {
  const reload = vi.fn();
  vi.stubGlobal('location', { ...location, reload });
  const { container } = render(<CantOpenData web />);
  expect(container).toHaveTextContent(/^Couldn't open your data\. Reload the page\.Reload$/);
  await userEvent.click(screen.getByRole('button', { name: 'Reload' }));
  expect(reload).toHaveBeenCalledOnce();
  cleanup();
  expect(render(<CantOpenData web={false} />).container).toHaveTextContent(/^Couldn't open your data\. Restart the app to try again\.$/);
  expect(screen.queryByRole('button')).toBeNull();
});
