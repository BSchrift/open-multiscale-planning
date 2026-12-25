import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { fixedClock } from '../../core/clock';
import { perf } from '../../core/perf';
import { listRecords, transact } from '../../core/records';
import { createTestPlatform } from '../../platform/testing';
import { ToastProvider } from '../components/Toast';
import { AppProvider, PaneShown, useMutation, useQuery, useStickyState } from './store';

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
  // Reading again for it took as long, for a query that doesn't read the sync's status, and the next change, such as an
  // Undo, waited behind that read and was drawn two reads later: 15 seconds on the five-year journey.
  it.each([
    ["reads the sync's status", true, 2],
    ["doesn't read the sync's status", false, 1],
  ])("shows a read that only the sync's status changed during, and reads again only for a query that %s", async (_, status, readsAfter) => {
    let gate: Promise<void> | null = null;
    let reads = 0;
    function Gated() {
      const { data } = useQuery(
        async (sql) => {
          reads++;
          const titles = (await listRecords(sql, 'task')).map((t) => t.title).join(',');
          if (gate) await gate;
          return titles;
        },
        [],
        { status },
      );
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
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(reads).toBe(before + readsAfter);
  });

  // On the five-year journey an Undo's read waited behind the rest of the card to plan's read of the move before it, which
  // the Undo had made stale (e2e/stack/history-journey.spec.ts).
  it('stops the rest of a read a change lands in, so the read of that change waits behind none of it', async () => {
    let gate: Promise<void> | null = null;
    let atGate!: () => void;
    let ran = 0;
    function Stepped() {
      const { data } = useQuery(async (sql) => {
        const titles = (await listRecords(sql, 'task')).map((t) => t.title).join(',');
        if (gate) {
          atGate();
          await gate;
        }
        // Then one statement after another, as Today reads. One stopped answers with no rows, without running.
        for (let i = 0; i < 5; i++) ran += (await sql.all('SELECT 1')).length;
        return titles;
      }, []);
      return <div data-testid="titles">{data ?? 'none yet'}</div>;
    }
    const platform = await setup(<Stepped />);
    await waitFor(() => expect(screen.getByTestId('titles').textContent).toBe(''));
    let open!: () => void;
    gate = new Promise((resolve) => (open = resolve));
    const waiting = new Promise<void>((resolve) => (atGate = resolve));
    const before = ran;
    await act(() => transact(platform.db, clock, (w) => w.create('task', { kind: 'inbox', title: 'A' })));
    await waiting;
    await act(() => transact(platform.db, clock, (w) => w.create('task', { kind: 'inbox', title: 'B' })));
    gate = null;
    act(() => open());
    await waitFor(() => expect(screen.getByTestId('titles').textContent).toBe('A,B'));
    expect(ran - before).toBe(5);
  });

  it("reads a sync's status change only where the query reads the status", async () => {
    const reads = { status: 0, records: 0 };
    function Counted(props: { status: boolean }) {
      const key = props.status ? 'status' : 'records';
      const { data } = useQuery(
        async (sql) => {
          reads[key]++;
          return (await listRecords(sql, 'task')).length;
        },
        [],
        { status: props.status },
      );
      return <div data-testid={key}>{data ?? 'none yet'}</div>;
    }
    const platform = await setup(
      <>
        <Counted status />
        <Counted status={false} />
      </>,
    );
    await waitFor(() => expect(screen.getByTestId('records').textContent).toBe('0'));
    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('0'));
    const before = { ...reads };
    act(() => platform.db.notifyChanged({ source: 'status' }));
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(reads).toEqual({ status: before.status + 1, records: before.records });
  });

  // Panes stay mounted behind the tab showing. Every screen reading every change through the database's one queue left
  // the screen in sight seconds behind on a long history (e2e/stack/history-journey.spec.ts).
  describe('in a pane out of sight', () => {
    function Pane(props: { live?: boolean }) {
      const [shown, setShown] = useState(true);
      return (
        <>
          <button onClick={() => setShown(!shown)}>{shown ? 'hide' : 'show'}</button>
          <PaneShown.Provider value={shown}>
            <Counted live={props.live} />
          </PaneShown.Provider>
        </>
      );
    }
    let reads = 0;
    function Counted(props: { live?: boolean }) {
      const { data } = useQuery(
        async (sql) => {
          reads++;
          return (await listRecords(sql, 'task')).map((t) => t.title).join(',');
        },
        [],
        { whileHidden: props.live },
      );
      return <div data-testid="titles">{data ?? 'none yet'}</div>;
    }
    const add = (platform: Awaited<ReturnType<typeof setup>>, title: string) =>
      act(() => transact(platform.db, clock, (w) => w.create('task', { kind: 'inbox', title })));
    const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)));

    it("doesn't read a change, and reads it once on showing again", async () => {
      const platform = await setup(<Pane />);
      await waitFor(() => expect(screen.getByTestId('titles').textContent).toBe(''));
      await userEvent.click(screen.getByText('hide'));
      const before = reads;
      await add(platform, 'A');
      await add(platform, 'B');
      await settle();
      expect(reads).toBe(before);
      await userEvent.click(screen.getByText('show'));
      await waitFor(() => expect(screen.getByTestId('titles').textContent).toBe('A,B'));
      expect(reads).toBe(before + 1);
      // Shown again with nothing changed meanwhile, it has nothing to read.
      await userEvent.click(screen.getByText('hide'));
      await userEvent.click(screen.getByText('show'));
      await settle();
      expect(reads).toBe(before + 1);
    });

    it('reads every change while hidden when asked to, for what shows on every tab', async () => {
      const platform = await setup(<Pane live />);
      await waitFor(() => expect(screen.getByTestId('titles').textContent).toBe(''));
      await userEvent.click(screen.getByText('hide'));
      await add(platform, 'A');
      await waitFor(() => expect(screen.getByTestId('titles').textContent).toBe('A'));
    });
  });

  it("draws a kept answer at once where the same is asked again, until a record changes", async () => {
    let answers = 0;
    function Kept(props: { id: string }) {
      const { data } = useQuery(async (sql) => ({ read: ++answers, tasks: (await listRecords(sql, 'task')).length }), [], { keep: 'tasks' });
      return <div data-testid={props.id}>{data ? data.tasks : 'none yet'}</div>;
    }
    const platform = await createTestPlatform();
    const show = (ids: string[]) => (
      <AppProvider platform={platform} clock={clock} layout="desktop">
        <ToastProvider>
          {ids.map((id) => (
            <Kept key={id} id={id} />
          ))}
        </ToastProvider>
      </AppProvider>
    );
    const view = render(show(['a']));
    expect(screen.getByTestId('a').textContent).toBe('none yet');
    await waitFor(() => expect(screen.getByTestId('a').textContent).toBe('0'));
    view.rerender(show(['a', 'b']));
    expect(screen.getByTestId('b').textContent).toBe('0');
    // It reads all the same, as what it asks may depend on the time.
    await waitFor(() => expect(answers).toBe(2));
    view.unmount();
    await transact(platform.db, clock, (w) => w.create('task', { kind: 'inbox', title: 'x' }));
    render(show(['c']));
    expect(screen.getByTestId('c').textContent).toBe('none yet');
    await waitFor(() => expect(screen.getByTestId('c').textContent).toBe('1'));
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
