import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { PopupSections, SummaryRow } from './PopupSections';

afterEach(cleanup);

const parts = { block: 'block ', when: 'when ', where: 'where ', tags: 'tags ', details: 'details ', attachments: 'attachments ' };

describe('PopupSections', () => {
  it('keeps one order, whatever a popup has', () => {
    const { container, rerender } = render(<PopupSections {...parts} />);
    expect(container.textContent).toBe('block when where tags details attachments ');
    rerender(<PopupSections block="block " when="when " where="where " details="details " />);
    expect(container.textContent).toBe('block when where details ');
  });

  it('puts attachments right under the first section when it opens with any', () => {
    const { container } = render(<PopupSections {...parts} attachedFirst />);
    expect(container.textContent).toBe('block attachments when where tags details ');
  });
});

describe('SummaryRow', () => {
  it('is one row in its own words that opens its fields in place', async () => {
    render(
      <SummaryRow label="When" value="30m every day" said="30 minutes every day">
        <input aria-label="Starts at" />
      </SummaryRow>,
    );
    const row = screen.getByRole('button', { name: 'When, 30 minutes every day', expanded: false });
    expect(screen.queryByLabelText('Starts at')).toBeNull();
    await userEvent.click(row);
    expect(row).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByLabelText('Starts at')).toBeVisible();
    await userEvent.click(row);
    expect(screen.queryByLabelText('Starts at')).toBeNull();
  });

  it('stays open while a field in it has an error', async () => {
    render(
      <SummaryRow label="When" value="30m every day" open>
        <input aria-label="Starts at" />
      </SummaryRow>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'When, 30m every day' }));
    expect(screen.getByLabelText('Starts at')).toBeVisible();
  });
});
