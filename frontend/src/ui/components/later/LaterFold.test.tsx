import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { LaterFold } from './LaterFold';

function Group(props: { count: number }) {
  const [open, setOpen] = useState(false);
  return (
    <section>
      <LaterFold count={props.count} open={open} controls="later-rows" onToggle={() => setOpen(!open)} />
      {open && <div id="later-rows">Fix the fence</div>}
    </section>
  );
}

describe('LaterFold', () => {
  it('is one closed button named with its count that opens its group', async () => {
    render(<Group count={9} />);
    const fold = screen.getByRole('button', { name: 'Later, 9' });
    expect(fold).toHaveAttribute('aria-expanded', 'false');
    expect(fold).toHaveTextContent('Later9');
    expect(screen.getByRole('heading', { level: 2 })).toContainElement(fold);
    await userEvent.click(fold);
    expect(fold).toHaveAttribute('aria-expanded', 'true');
    expect(fold).toHaveAttribute('aria-controls', 'later-rows');
    expect(screen.getByText('Fix the fence')).toBeInTheDocument();
  });
});
