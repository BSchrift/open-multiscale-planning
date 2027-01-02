import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { giveBack, KEY_GUARD_MS } from './giveBack';

// Time goes by only when a test says so.
let at = 0;
beforeEach(() => void vi.spyOn(Date, 'now').mockImplementation(() => at));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function page() {
  const [opened, saved] = [vi.fn(), vi.fn()];
  render(
    <>
      <button type="button" onClick={opened}>
        Add note
      </button>
      <form onSubmit={(event) => (event.preventDefault(), saved())}>
        <input aria-label="Name" />
        <button type="submit">Save</button>
      </form>
    </>,
  );
  return { opened, saved, button: screen.getByRole('button', { name: 'Add note' }), field: screen.getByRole('textbox', { name: 'Name' }) };
}

it('the button ignores Enter and Space for half a second when one of them closed the form, and never a click', async () => {
  const { opened, button, field } = page();
  await userEvent.type(field, '{Enter}');
  giveBack(button);
  expect(button).toHaveFocus();
  await userEvent.keyboard('{Enter}');
  await userEvent.keyboard(' ');
  expect(opened).not.toHaveBeenCalled();
  await userEvent.click(button);
  expect(opened).toHaveBeenCalledTimes(1);
  at += KEY_GUARD_MS;
  await userEvent.keyboard('{Enter}');
  expect(opened).toHaveBeenCalledTimes(2);
});

it('closed by Esc or by the pointer, the button takes Enter at once', async () => {
  const { opened, button, field } = page();
  await userEvent.type(field, '{Escape}');
  giveBack(button);
  await userEvent.keyboard('{Enter}');
  expect(opened).toHaveBeenCalledTimes(1);
  await userEvent.click(field);
  giveBack(button);
  await userEvent.keyboard('{Enter}');
  expect(opened).toHaveBeenCalledTimes(2);
});

it('with nothing to go back to but the page, every other press still works', async () => {
  const { saved, field } = page();
  await userEvent.type(field, '{Enter}');
  giveBack(document.body);
  await userEvent.type(field, '{Enter}');
  expect(saved).toHaveBeenCalledTimes(2);
});
