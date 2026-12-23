import { render } from '@testing-library/react';
import { expect, it } from 'vitest';
import { useTitle } from './title';

function Named(props: { name: string | null }) {
  useTitle(props.name);
  return null;
}

it('names the window after the screen in front, and goes back to the one behind it', () => {
  const page = render(<Named name="Today" />);
  expect(document.title).toBe('Today – Multiscale');
  const process = render(<Named name="Process Inbox" />);
  expect(document.title).toBe('Process Inbox – Multiscale');
  process.unmount();
  expect(document.title).toBe('Today – Multiscale');
  page.rerender(<Named name="Week" />);
  expect(document.title).toBe('Week – Multiscale');
  page.unmount();
  expect(document.title).toBe('Multiscale');
});
