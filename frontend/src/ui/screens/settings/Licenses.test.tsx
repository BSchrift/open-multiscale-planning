import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Licenses } from '../../../../scripts/licenses';
import { renderApp, renderScreen } from '../../app/testing';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const LICENSES: Licenses = {
  groups: [
    { name: 'Web, Mac and iPhone', packages: [{ name: 'SQLite', license: 'Public domain', text: 0 }, { name: 'react', version: '19.3.1', license: 'MIT', text: 1 }] },
    { name: 'Server', packages: [{ name: 'golang.org/x/net', version: '0.65.0', license: 'BSD', text: 2 }] },
  ],
  texts: ['May you do good and not evil.', 'MIT License\n\nPermission is hereby granted', 'Redistribution and use'],
};

const answer = (body: string, ok = true) => ({ ok, json: async () => JSON.parse(body) as unknown });

describe.each(['desktop', 'phone'] as const)('Open source licenses on %s', (layout) => {
  it('opens from the foot of Settings and lists each package with its license, whose text opens under it', async () => {
    const fetch = vi.fn(async () => answer(JSON.stringify(LICENSES)));
    vi.stubGlobal('fetch', fetch);
    await renderApp({ layout, initial: { area: 'settings', params: {} } });
    await userEvent.click(await screen.findByRole('button', { name: 'Open source licenses' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Open source licenses' })).toHaveFocus();
    expect(fetch).toHaveBeenCalledWith('/licenses.json');
    const apps = await screen.findByRole('region', { name: 'Web, Mac and iPhone' });
    expect(within(apps).getAllByRole('button').map((b) => b.textContent)).toEqual(['SQLitePublic domain', 'reactMIT, version 19.3.1']);
    expect(within(screen.getByRole('region', { name: 'Server' })).getByRole('button', { name: /golang\.org\/x\/net/ })).toBeVisible();

    const react = within(apps).getByRole('button', { name: /react/ });
    expect(react).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText(/Permission is hereby granted/)).toBeNull();
    await userEvent.click(react);
    expect(react).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText(/Permission is hereby granted/)).toBeVisible();
    await userEvent.click(react);
    await waitFor(() => expect(screen.queryByText(/Permission is hereby granted/)).toBeNull());
  });

  // In a browser the list comes from the server, and a web host can answer a missing file with the app's page.
  it("says when the list didn't arrive, and Try again asks for it again", async () => {
    const fetch = vi.fn(async () => answer('<!doctype html>'));
    vi.stubGlobal('fetch', fetch);
    await renderScreen('settings', { layout, params: { page: 'licenses' } });
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't load the licenses");
    fetch.mockResolvedValueOnce(answer(JSON.stringify(LICENSES)));
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('button', { name: /react/ })).toBeVisible();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('heading', { level: 1 })).toHaveFocus();
  });
});
