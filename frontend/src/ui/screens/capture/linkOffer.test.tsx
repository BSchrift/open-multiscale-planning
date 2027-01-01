import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { listRecords } from '../../../core/records';
import { renderScreen } from '../../app/testing';

// A web address typed or pasted into Capture's name or description, offered under the name as a link, one at a time,
// with a dismiss button. Taken, it's saved with the task and the site's name takes its place in the name; taken or
// dismissed, it's saved as answered, so Process never offers it again.

afterEach(cleanup);

const SLEEP = 'https://www.sleepfoundation.org/sleep-hygiene';
const field = () => screen.getByRole('combobox', { name: /^Capture to/ });
const save = () => screen.getByRole('button', { name: 'Save to Inbox' });
/** What a screen reader hears of the list and the name. */
const heard = () => screen.getByRole('dialog', { name: 'Capture' }).querySelector<HTMLElement>('.sr[aria-live="polite"]')!;
const offer = (site: string) => screen.queryByRole('button', { name: `Add this link: ${site}` });

describe.each(['desktop', 'phone'] as const)('Capture offers a web address as a link, on %s', (layout) => {
  const open = async () => {
    const t = await renderScreen('capture', { layout, presentation: 'overlay', close: vi.fn() });
    await screen.findByRole('combobox', { name: 'Capture to Inbox' });
    return t;
  };

  it('offers an address once it’s ended; taking it keeps focus in the name, puts the site there, and Save keeps the link', async () => {
    const t = await open();
    await userEvent.type(field(), `Read ${SLEEP}`);
    // Nothing while it's still being typed.
    expect(offer('sleepfoundation.org')).toBeNull();
    await userEvent.type(field(), ' before bed');
    expect(offer('sleepfoundation.org')).toBeVisible();
    expect(offer('sleepfoundation.org')!.closest('p')).toHaveTextContent('sleepfoundation.org? Add this link');
    await waitFor(() => expect(heard()).toHaveTextContent('sleepfoundation.org? Add this link.'));

    await userEvent.click(offer('sleepfoundation.org')!);
    expect(field()).toHaveValue('Read sleepfoundation.org before bed');
    expect(field()).toHaveFocus();
    // The caret is where typing left it, at the end.
    expect((field() as HTMLInputElement).selectionStart).toBe('Read sleepfoundation.org before bed'.length);
    expect(screen.getByRole('button', { name: 'Remove link: sleepfoundation.org' }).closest('p')).toHaveTextContent('Link · sleepfoundation.org Remove');
    expect(offer('sleepfoundation.org')).toBeNull();
    await waitFor(() => expect(heard()).toHaveTextContent('Link added. Name: Read sleepfoundation.org before bed.'));

    await userEvent.click(save());
    await waitFor(async () => expect(await listRecords(t.db, 'task')).toMatchObject([{ title: 'Read sleepfoundation.org before bed', link_offers_answered: [expect.stringMatching(/^[0-9a-f]{12}$/)] }]));
    const [task] = await listRecords(t.db, 'task');
    expect(await listRecords(t.db, 'attachment')).toMatchObject([{ task_id: task!.id, kind: 'link', name: 'sleepfoundation.org', url: SLEEP }]);
  });

  it('Remove takes the link off and puts the address back in the name, with focus on the offer, back in its place', async () => {
    await open();
    await userEvent.type(field(), `Read ${SLEEP} before bed`);
    await userEvent.click(offer('sleepfoundation.org')!);
    await userEvent.click(screen.getByRole('button', { name: 'Remove link: sleepfoundation.org' }));
    expect(field()).toHaveValue(`Read ${SLEEP} before bed`);
    expect(offer('sleepfoundation.org')).toHaveFocus();
    // Changed since, the name stays as it is; the link still comes off.
    await userEvent.click(offer('sleepfoundation.org')!);
    await userEvent.type(field(), ' tonight');
    await userEvent.click(screen.getByRole('button', { name: 'Remove link: sleepfoundation.org' }));
    expect(field()).toHaveValue('Read sleepfoundation.org before bed tonight');
    expect(screen.queryByRole('button', { name: /^Remove link/ })).toBeNull();
  });

  it('offers each address on its own, the description’s too; one dismissed is saved as answered, with no link', async () => {
    const t = await open();
    await userEvent.type(field(), 'Compare https://a.example/rates and https://b.example/loans ');
    expect(offer('b.example')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: "Don't offer a.example again" }));
    expect(field()).toHaveFocus();
    expect(offer('a.example')).toBeNull();
    await userEvent.click(offer('b.example')!);
    expect(field()).toHaveValue('Compare https://a.example/rates and b.example ');
    expect(screen.queryByRole('button', { name: /^Add this link/ })).toBeNull();
    await userEvent.click(save());
    await waitFor(async () => expect((await listRecords(t.db, 'task'))[0]?.link_offers_answered).toHaveLength(2));
    expect(await listRecords(t.db, 'attachment')).toMatchObject([{ kind: 'link', name: 'b.example', url: 'https://b.example/loans' }]);
  });

  it('offers a pasted address at once, and one at the end of the name once the name is left', async () => {
    await open();
    await userEvent.click(field());
    await userEvent.paste(SLEEP);
    expect(offer('sleepfoundation.org')).toBeVisible();
    await userEvent.click(offer('sleepfoundation.org')!);
    expect(field()).toHaveValue('sleepfoundation.org');
    await userEvent.type(field(), ' and https://cdc.example/sleep');
    expect(offer('cdc.example')).toBeNull();
    await userEvent.tab();
    expect(offer('cdc.example')).toBeVisible();
  });

  it('saved without a tap, keeps the address in the name, with no link and nothing answered', async () => {
    const t = await open();
    await userEvent.type(field(), `Read ${SLEEP} before bed`);
    expect(offer('sleepfoundation.org')).toBeVisible();
    await userEvent.click(save());
    await waitFor(async () => expect(await listRecords(t.db, 'task')).toMatchObject([{ title: `Read ${SLEEP} before bed` }]));
    expect((await listRecords(t.db, 'task'))[0]).not.toHaveProperty('link_offers_answered');
    expect(await listRecords(t.db, 'attachment')).toEqual([]);
  });

  it('taken beside a day with no time, Save keeps the link, the address answered and the day', async () => {
    const t = await renderScreen('capture', { layout, presentation: 'overlay', close: vi.fn(), now: '2026-12-01T19:40:00Z', zone: 'America/Chicago' });
    await userEvent.type(await screen.findByRole('combobox', { name: 'Capture to Inbox' }), `Read ${SLEEP} before bed`);
    await userEvent.click(offer('sleepfoundation.org')!);
    await userEvent.click(screen.getByRole('button', { name: 'Add day' }));
    const day = screen.getByLabelText<HTMLInputElement>('Day');
    fireEvent.change(day, { target: { value: '2026-12-03' } });
    fireEvent.focusOut(day);
    await userEvent.click(save());
    await waitFor(async () =>
      expect(await listRecords(t.db, 'task')).toMatchObject([
        { title: 'Read sleepfoundation.org before bed', schedule: { type: 'once', from: '2026-12-03' }, link_offers_answered: [expect.stringMatching(/^[0-9a-f]{12}$/)] },
      ]),
    );
    expect(await listRecords(t.db, 'attachment')).toMatchObject([{ kind: 'link', name: 'sleepfoundation.org', url: SLEEP }]);
    expect(await listRecords(t.db, 'time_block')).toEqual([]);
  });
});

it('a description’s address is offered under the name too, a Markdown link named by its words', async () => {
  const t = await renderScreen('capture', { layout: 'desktop', presentation: 'overlay', close: vi.fn() });
  await userEvent.type(await screen.findByRole('combobox', { name: 'Capture to Inbox' }), 'Loans');
  await userEvent.click(screen.getByRole('button', { name: 'Add details' }));
  const dialog = screen.getByRole('dialog', { name: 'Capture' });
  await userEvent.type(within(dialog).getByRole('textbox', { name: 'Description' }), 'See [[Loan rates](https://bank.example/loans)');
  await userEvent.click(offer('bank.example')!);
  await userEvent.click(save());
  await waitFor(async () => expect(await listRecords(t.db, 'attachment')).toMatchObject([{ kind: 'link', name: 'Loan rates', url: 'https://bank.example/loans' }]));
  expect((await listRecords(t.db, 'task'))[0]).toMatchObject({ title: 'Loans', notes: 'See [Loan rates](https://bank.example/loans)' });
});
