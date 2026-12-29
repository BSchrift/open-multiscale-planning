import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { fixedClock } from '../../../core/clock';
import { AppProvider } from '../../app/store';
import { createTestPlatform } from '../../../platform/testing';
import { useLeave } from './useLeave';

afterEach(cleanup);

it('tells the Mac app the name of what is open and changed, the newest first, and null once nothing is', async () => {
  const setUnsaved = vi.fn();
  const platform = { ...(await createTestPlatform()), setUnsaved };
  const Editor = (props: { changed: boolean; name?: string }) => {
    useLeave(props.changed, () => undefined, () => undefined, undefined, props.name);
    return null;
  };
  const draw = (task: boolean, note: boolean) => (
    <AppProvider platform={platform} clock={fixedClock(0)} layout="desktop">
      <Editor changed={task} name="Return the books" />
      {note && <Editor changed />}
    </AppProvider>
  );
  const { rerender } = render(draw(false, false));
  expect(setUnsaved).not.toHaveBeenCalled();
  rerender(draw(true, false));
  expect(setUnsaved).toHaveBeenLastCalledWith('Return the books');
  // One with no name of its own is still the one asked about.
  rerender(draw(true, true));
  expect(setUnsaved).toHaveBeenLastCalledWith(null);
  rerender(draw(true, false));
  expect(setUnsaved).toHaveBeenLastCalledWith('Return the books');
  rerender(draw(false, false));
  expect(setUnsaved).toHaveBeenLastCalledWith(null);
});
