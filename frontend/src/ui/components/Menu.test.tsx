import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { useLayoutEffect, useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { renderInApp } from '../app/testing';
import { Menu } from './Menu';

afterEach(cleanup);

// On a busy computer a key can come between a menu showing and the effects React runs a moment after, as it did now and
// then to Capture's Make it a… opened by ⌥Enter in the Mac's one line window: ↑ went to the name, so Enter chose the first.
it('takes the keys as soon as it is drawn: ↑ then Enter chooses the last', async () => {
  const chosen = vi.fn();
  let open!: () => void;
  function Capture() {
    const [shown, setShown] = useState(false);
    open = () => setShown(true);
    useLayoutEffect(() => {
      if (shown) fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' });
    }, [shown]);
    return (
      <>
        <input aria-label="Name" autoFocus />
        {shown && <Menu label="Make it a" entries={[{ id: 'project', label: 'Project' }, { id: 'goal', label: 'Goal' }]} at={{ x: 0, y: 0 }} onChoose={chosen} onClose={() => undefined} />}
      </>
    );
  }
  await renderInApp(<Capture />);
  expect(screen.getByRole('textbox', { name: 'Name' })).toHaveFocus();
  act(() => open());
  expect(screen.getByRole('menuitem', { name: 'Goal' })).toHaveFocus();
  fireEvent.click(document.activeElement!);
  expect(chosen).toHaveBeenCalledExactlyOnceWith('goal');
});

// As Task in a project… goes once it's read that there are none, having had focus as the first.
it('takes them too as the item with focus goes: ↑ then Enter chooses the last', async () => {
  const chosen = vi.fn();
  let read!: () => void;
  const project = { id: 'place', label: 'Task in a project…' };
  const rest = [{ id: 'project', label: 'Project' }, { id: 'goal', label: 'Goal' }];
  function Capture() {
    const [none, setNone] = useState(false);
    read = () => setNone(true);
    useLayoutEffect(() => {
      if (none) fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' });
    }, [none]);
    return <Menu label="Make it a" entries={none ? rest : [project, ...rest]} at={{ x: 0, y: 0 }} onChoose={chosen} onClose={() => undefined} />;
  }
  await renderInApp(<Capture />);
  expect(screen.getByRole('menuitem', { name: 'Task in a project…' })).toHaveFocus();
  act(() => read());
  expect(screen.getByRole('menuitem', { name: 'Goal' })).toHaveFocus();
  fireEvent.click(document.activeElement!);
  expect(chosen).toHaveBeenCalledExactlyOnceWith('goal');
});
