import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { fixedClock } from '../../core/clock';
import { perf } from '../../core/perf';
import { listRecords, transact } from '../../core/records';
import { createTestPlatform } from '../../platform/testing';
import { ToastProvider } from '../components/Toast';
import { PaneShown } from './paneShown';
import { AppProvider, useMutation, useQuery, useStickyState } from './store';

afterEach(cleanup);

const clock = fixedClock('2026-11-02T20:00:00Z', 'America/Chicago');

async function setup(ui: React.ReactElement) {
  const platform = await createTestPlatform();
  render(
    <AppProvider platform={platform} clock={clock} layout="desktop">
      <ToastProvider>{ui}</ToastProvider>
    </AppProvider>,
  );
  return platform;
}

function Titles(props: { kind: string }) {
  const { data } = useQuery(
    async (sql) => (await listRecords(sql, 'task')).filter((t) => t.kind === props.kind).map((t) => t.title),
    [props.kind],
  );
  return <div data-testid="titles">{data?.join(',') ?? 'none yet'}</div>;
}

describe('useQuery', () => {
  it("ends sync.pull once a sync's changes are drawn, and not on a change made here", async () => {
    performance.clearMeasures();
    const platform = await setup(<Titles kind="inbox" />);
    await waitFor(() => expect(screen.getByTestId('titles').textContent).toBe(''));
    perf.start('sync.pull');
    await act(() => transact(platform.db, clock, (w) => w.create('task', { kind: 'inbox', title: 'Typed here' })));
    await waitFor(() => expect(screen.getByTestId('titles').textContent).toBe('Typed here'));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(performance.getEntriesByName('sync.pull')).toHaveLength(0);
    act(() => platform.db.notifyChanged({ source: 'remote' }));
    await waitFor(() => expect(performance.getEntriesByName('sync.pull')).toHaveLength(1));
  });

  it('loads, then re-runs on any change to the database', async () => {
    const platform = await setup(<Titles kind="inbox" />);
    expect(screen.getByTestId('titles').textContent).toBe('none yet');
    await waitFor(() => expect(screen.getByTestId('titles').textContent).toBe(''));
    await act(() => transact(platform.db, clock, (w) => w.create('task', { kind: 'inbox', title: 'Paint the fence' })));
    await waitFor(() => expect(screen.getByTestId('titles').textContent).toBe('Paint the fence'));
  });

  it('re-runs when deps change, keeping the old rows until the new ones arrive', async () => {
    const platform = await createTestPlatform();
    await transact(platform.db, clock, async (w) => {
      await w.create('task', { kind: 'inbox', title: 'A' });
      await w.create('task', { kind: 'one_off', title: 'B' });
    });
    function Both() {
      const [kind, setKind] = useState('inbox');
      return (
        <>
          <button onClick={() => setKind('one_off')}>switch</button>
          <Titles kind={kind} />
        </>
      );
    }
    render(
      <AppProvider platform={platform} clock={clock} layout="desktop">
        <ToastProvider>
          <Both />
        </ToastProvider>
      </AppProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('titles').textContent).toBe('A'));
    await userEvent.click(screen.getByText('switch'));
    await waitFor(() => expect(screen.getByTestId('titles').textContent).toBe('B'));
  });

  it('reads once more for a burst of changes, not once for each, and ends on the last of them', async () => {
    let reads = 0;
    function Counted() {
      const { data } = useQuery(async (sql) => {
        reads++;
        return (await listRecords(sql, 'task')).map((t) => t.title).join(',');
      }, []);
      return <div data-testid="titles">{data ?? 'none yet'}</div>;
    }
    const platform = await setup(<Counted />);
    await waitFor(() => expect(screen.getByTestId('titles').textContent).toBe(''));
    const before = reads;
    const titles = ['A', 'B', 'C', 'D', 'E'];
    await act(() => Promise.all(titles.map((title) => transact(platform.db, clock, (w) => w.create('task', { kind: 'inbox', title })))));
    await waitFor(() => expect(screen.getByTestId('titles').textContent!.split(',').sort()).toEqual(titles));
    expect(reads - before).toBeLessThanOrEqual(2);
  });

  it('draws again only for a change to what it read, though every change reads it again', async () => {
    let reads = 0;
    let draws = 0;
    function Drawn() {
      const { data } = useQuery(async (sql) => {
        reads++;
        return (await listRecords(sql, 'task')).filter((t) => t.kind === 'inbox').map((t) => ({ title: t.title }));
      }, []);
      draws++;
      return <div data-testid="titles">{data?.map((t) => t.title).join(',') ?? 'none yet'}</div>;
    }
    const platform = await setup(<Drawn />);
    await waitFor(() => expect(screen.getByTestId('titles').textContent).toBe(''));
    const [readBefore, drawnBefore] = [reads, draws];
    await act(() => transact(platform.db, clock, (w) => w.create('task', { kind: 'one_off', title: 'Not in the Inbox' })));
    await waitFor(() => expect(reads).toBe(readBefore + 1));
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(draws).toBe(drawnBefore);
    await act(() => transact(platform.db, clock, (w) => w.create('task', { kind: 'inbox', title: 'Paint the fence' })));
    await waitFor(() => expect(screen.getByTestId('titles').textContent).toBe('Paint the fence'));
  });

  // A sync ends by writing when it last synced. Throwing away the read that lands in kept a change made just before from
  // showing until every screen had read again, which on a long history took seconds (e2e/stack/history-journey.spec.ts).
  it("shows a read that only the sync's status changed during, then reads again", async () => {
    let gate: Promise<void> | null = null;
    let reads = 0;
    function Gated() {
      const { data } = useQuery(async (sql) => {
        reads++;
        const titles = (await listRecords(sql, 'task')).map((t) => t.title).join(',');
        if (gate) await gate;
        return titles;
      }, []);
      return <div data-testid="titles">{data ?? 'none yet'}</div>;
    }
    const platform = await setup(<Gated />);
    await waitFor(() => expect(screen.getByTestId('titles').textContent).toBe(''));
    let open!: () => void;
    gate = new Promise((resolve) => (open = resolve));
    const before = reads;
    await act(() => transact(platform.db, clock, (w) => w.create('task', { kind: 'inbox', title: 'Paint the fence' })));
    await waitFor(() => expect(reads).toBe(before + 1));
    act(() => platform.db.notifyChanged({ source: 'status' }));
    // The read after it never finishes, so what's drawn is the one the status landed in.
    gate = new Promise(() => undefined);
    act(() => open());
    await waitFor(() => expect(screen.getByTestId('titles').textContent).toBe('Paint the fence'));
    expect(reads).toBe(before + 2);
  });

  // Every change has every mounted screen read again through one queue to the database. On a long history, the screen in
  // sight read behind the others' reads, and behind the reads a change before had them start, which it waited out once
  // they were thrown away: Week took 20 seconds to take a block off (e2e/stack/history-journey.spec.ts).
  function Read(props: { name: string; started: string[]; hold?: () => Promise<void> | null }) {
    const { data } = useQuery(async (sql) => {
      props.started.push(props.name);
      const titles = (await listRecords(sql, 'task')).map((t) => t.title).join(',');
      await props.hold?.();
      return titles;
    }, []);
    return <div data-testid={props.name}>{data ?? 'none yet'}</div>;
  }

  it('reads a screen out of sight once the screens in sight have read', async () => {
    const started: string[] = [];
    let hold: Promise<void> | null = null;
    const platform = await setup(
      <>
        <PaneShown.Provider value={false}>
          <Read name="hidden" started={started} />
        </PaneShown.Provider>
        <Read name="shown" started={started} hold={() => hold} />
      </>,
    );
    await waitFor(() => expect(screen.getByTestId('hidden').textContent).toBe(''));
    await waitFor(() => expect(screen.getByTestId('shown').textContent).toBe(''));
    let release!: () => void;
    hold = new Promise((resolve) => (release = resolve));
    started.length = 0;
    await act(() => transact(platform.db, clock, (w) => w.create('task', { kind: 'inbox', title: 'Paint the fence' })));
    await waitFor(() => expect(started).toEqual(['shown']));
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(started).toEqual(['shown']);
    act(() => release());
    await waitFor(() => expect(screen.getByTestId('hidden').textContent).toBe('Paint the fence'));
    expect(screen.getByTestId('shown').textContent).toBe('Paint the fence');
    expect(started).toEqual(['shown', 'hidden']);
  });

  it('reads at once a screen that comes into sight while it waits', async () => {
    const started: string[] = [];
    let hold: Promise<void> | null = null;
    let show!: () => void;
    function Pane() {
      const [shown, setShown] = useState(false);
      show = () => setShown(true);
      return (
        <PaneShown.Provider value={shown}>
          <Read name="hidden" started={started} />
        </PaneShown.Provider>
      );
    }
    const platform = await setup(
      <>
        <Pane />
        <Read name="shown" started={started} hold={() => hold} />
      </>,
    );
    await waitFor(() => expect(screen.getByTestId('shown').textContent).toBe(''));
    hold = new Promise(() => undefined);
    started.length = 0;
    await act(() => transact(platform.db, clock, (w) => w.create('task', { kind: 'inbox', title: 'Paint the fence' })));
    await waitFor(() => expect(started).toEqual(['shown']));
    act(() => show());
    await waitFor(() => expect(screen.getByTestId('hidden').textContent).toBe('Paint the fence'));
  });

  it('reports a failed query instead of throwing, and stops listening when unmounted', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    let calls = 0;
    function Bad() {
      const { error } = useQuery(async (sql) => {
        calls++;
        return sql.all('SELECT * FROM no_such_table');
      }, []);
      return <div>{error ? 'failed' : 'ok'}</div>;
    }
    const platform = await createTestPlatform();
    const view = render(
      <AppProvider platform={platform} clock={clock} layout="desktop">
        <ToastProvider>
          <Bad />
        </ToastProvider>
      </AppProvider>,
    );
    await screen.findByText('failed');
    view.unmount();
    const before = calls;
    await transact(platform.db, clock, (w) => w.create('task', { kind: 'inbox', title: 'x' }));
    expect(calls).toBe(before);
    spy.mockRestore();
  });
});

describe('useMutation', () => {
  it('runs in one transaction and returns the result', async () => {
    function Add() {
      const add = useMutation((w, title: string) => w.create('task', { kind: 'inbox', title }));
      return <button onClick={() => void add.run('Paint the fence')}>add</button>;
    }
    const platform = await setup(<><Add /><Titles kind="inbox" /></>);
    await userEvent.click(screen.getByText('add'));
    await waitFor(() => expect(screen.getByTestId('titles').textContent).toBe('Paint the fence'));
    expect(await platform.db.all('SELECT field FROM outbox')).toHaveLength(2);
  });

  it('rolls back on failure and tells the user', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    function Bad() {
      const bad = useMutation(async (w) => {
        await w.create('task', { kind: 'inbox', title: 'half done' });
        throw new Error('boom');
      });
      return <button onClick={() => void bad.run()}>go</button>;
    }
    const platform = await setup(<Bad />);
    await userEvent.click(screen.getByText('go'));
    await screen.findByText("Couldn't save that. Try again.");
    expect(await platform.db.all('SELECT * FROM records')).toEqual([]);
    spy.mockRestore();
  });
});

describe('useStickyState', () => {
  it('survives a remount', async () => {
    function Step() {
      const [step, setStep] = useStickyState('test.step', 1);
      return <button onClick={() => setStep(step + 1)}>step {step}</button>;
    }
    const first = render(<Step />);
    await userEvent.click(screen.getByText('step 1'));
    first.unmount();
    render(<Step />);
    expect(screen.getByText('step 2')).toBeInTheDocument();
  });

  it('is one value for every screen using its key, since screens stay mounted', async () => {
    function Shown(props: { name: string }) {
      const [value, setValue] = useStickyState('test.shared', 'none');
      return <button onClick={() => setValue(props.name)}>{`${props.name} sees ${value}`}</button>;
    }
    render(
      <>
        <Shown name="today" />
        <Shown name="week" />
      </>,
    );
    await userEvent.click(screen.getByText('week sees none'));
    expect(screen.getByText('today sees week')).toBeInTheDocument();
    localStorage.clear();
  });
});
