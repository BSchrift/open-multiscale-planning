import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fixedClock } from '../../../core/clock';
import { createTestPlatform } from '../../../platform/testing';
import { AppProvider } from '../../app/store';
import { Sheet } from '../Sheet';
import { Button } from './Button';
import { DeleteQuestion } from './DeleteQuestion';
import { DoneCheck } from './DoneCheck';
import { Icon, ICON_NAMES } from './Icon';

afterEach(cleanup);

describe('Icon', () => {
  it('draws on the 24 grid, hidden from screen readers, at one of three sizes', () => {
    const { container } = render(<Icon name="chevron-right" size={16} />);
    const svg = container.querySelector('svg')!;
    expect(svg.getAttribute('viewBox')).toBe('0 0 24 24');
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    expect(svg.classList.contains('ico')).toBe(true);
    expect(svg.classList.contains('s16')).toBe(true);
    // Tests and the reference page find an icon by its name.
    expect(svg.dataset.icon).toBe('chevron-right');
  });

  it('has the brief’s set, including the answers, chevrons, pen, add and close', () => {
    for (const name of ['done', 'partly', 'not-done', 'no-answer', 'chevron-left', 'chevron-right', 'chevron-down', 'pen', 'plus', 'close'] as const) {
      expect(ICON_NAMES).toContain(name);
    }
    for (const name of ICON_NAMES) {
      const { container } = render(<Icon name={name} />);
      expect(container.querySelector('svg')!.children.length, name).toBeGreaterThan(0);
      cleanup();
    }
  });

  it('strokes at the one stroke width, from the tokens', () => {
    const css = readFileSync(join(import.meta.dirname, 'ds.css'), 'utf8');
    expect(css).toMatch(/\.ico \{[^}]*stroke-width: var\(--icon-stroke\)/);
    expect(css).toMatch(/\.ico \{[^}]*stroke: currentColor/);
  });
});

describe('DeleteQuestion', () => {
  /** Inside a dialog of its own, whose Esc closes it, as the task popup's does. */
  const ask = async (props: { sheet?: boolean; busy?: boolean; layout?: 'desktop' | 'phone' } = {}) => {
    const [onYes, onCancel, onClose] = [vi.fn(), vi.fn(), vi.fn()];
    const { layout = 'desktop', ...rest } = props;
    render(
      <AppProvider platform={await createTestPlatform()} clock={fixedClock(0)} layout={layout}>
        <Sheet label="Buy milk" onClose={onClose}>
          <DeleteQuestion what="Buy milk" onYes={onYes} onCancel={onCancel} {...rest}>
            Its blocks come off the calendar.
          </DeleteQuestion>
        </Sheet>
      </AppProvider>,
    );
    return { onYes, onCancel, onClose, question: screen.getByRole(props.sheet ? 'dialog' : 'alertdialog', { name: 'Delete Buy milk?' }) };
  };

  it.each([false, true])('has focus on Cancel, so Enter and Esc cancel, and only the question (in a sheet: %s)', async (sheet) => {
    const { onYes, onCancel, onClose, question } = await ask({ sheet });
    expect(question).toHaveAccessibleDescription('Its blocks come off the calendar.');
    // One text, which VoiceOver reads whole: WebKit on iOS gives each text node an element.
    expect(within(question).getByRole('heading', { name: 'Delete Buy milk?' }).childNodes).toHaveLength(1);
    expect(within(question).getAllByRole('button', { name: /Cancel|Yes/ }).map((b) => [b.textContent, b.className])).toEqual([['Cancel', 'btn'], ['Yes, delete', 'btn pri danger']]);
    // A sheet has its × too, and one heading.
    expect(within(question).queryAllByRole('button', { name: 'Close' })).toHaveLength(sheet ? 1 : 0);
    expect(within(question).getByRole('button', { name: 'Cancel' })).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    expect(onCancel).toHaveBeenCalledTimes(1);
    await userEvent.keyboard('{Escape}');
    expect(onCancel).toHaveBeenCalledTimes(2);
    expect(onClose).not.toHaveBeenCalled();
    expect(onYes).not.toHaveBeenCalled();
    await userEvent.click(within(question).getByRole('button', { name: 'Yes, delete' }));
    expect(onYes).toHaveBeenCalledOnce();
  });

  it('holds Yes while it saves', async () => {
    const { question } = await ask({ busy: true });
    expect(within(question).getByRole('button', { name: 'Yes, delete' })).toBeDisabled();
    expect(within(question).getByRole('button', { name: 'Cancel' })).toBeEnabled();
  });
});

describe('Button', () => {
  it('is a button with its classes by variant and size, keeping native behaviour', async () => {
    const onClick = vi.fn();
    render(
      <>
        <Button variant="primary" type="submit" onClick={onClick}>Save</Button>
        <Button>Cancel</Button>
        <Button variant="quiet">Not now</Button>
        <Button variant="destructive">Delete</Button>
        <Button variant="destructive" filled>Yes, delete</Button>
        <Button size="compact" className="extra" disabled>Small</Button>
        <Button variant="link" size="compact">Show all</Button>
      </>,
    );
    const save = screen.getByRole('button', { name: 'Save' });
    expect(save.className).toBe('btn pri');
    expect(save.getAttribute('type')).toBe('submit');
    await userEvent.click(save);
    expect(onClick).toHaveBeenCalledOnce();
    expect(screen.getByRole('button', { name: 'Cancel' }).className).toBe('btn');
    // No type unless given, as with a plain <button>, so one in a form still submits it.
    expect(screen.getByRole('button', { name: 'Cancel' }).hasAttribute('type')).toBe(false);
    expect(screen.getByRole('button', { name: 'Not now' }).className).toBe('btn plain words');
    expect(screen.getByRole('button', { name: 'Delete' }).className).toBe('btn danger');
    expect(screen.getByRole('button', { name: 'Yes, delete' }).className).toBe('btn pri danger');
    const small = screen.getByRole('button', { name: 'Small' });
    expect(small.className).toBe('btn sm extra');
    expect((small as HTMLButtonElement).disabled).toBe(true);
    // A link is text in a line, never a btn: compact means nothing to it.
    expect(screen.getByRole('button', { name: 'Show all' }).className).toBe('link');
  });

  it('underlines a quiet button of words alone, and none with an icon, which every one of them gives as icon', () => {
    render(
      <>
        <Button variant="quiet">Exit</Button>
        <Button variant="quiet" icon="plus">Add day</Button>
        <Button variant="quiet" iconEnd="chevron-down">Show all</Button>
      </>,
    );
    expect(screen.getAllByRole('button').map((b) => b.classList.contains('words'))).toEqual([true, false, false]);
    // An icon among its children would be underlined with the words.
    const ui = join(import.meta.dirname, '../..');
    const own = readdirSync(ui, { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.tsx') && !file.endsWith('.test.tsx'))
      .flatMap((file) => [...readFileSync(join(ui, file), 'utf8').matchAll(/<Button\b(?:[^>]|=>)*?variant="quiet"(?:[^>]|=>)*?>([\s\S]*?)<\/Button>/g)].filter((m) => m[1]!.includes('<Icon')).map((m) => `${file}: ${m[0].slice(0, 80)}`));
    expect(own).toEqual([]);
  });

  it('puts an icon before or after its label, and names an icon-only button in full', () => {
    render(
      <>
        <Button icon="plus">Capture</Button>
        <Button iconEnd="chevron-right">Done today</Button>
        <Button variant="icon" icon="close" label="Close" />
      </>,
    );
    const capture = screen.getByRole('button', { name: 'Capture' });
    expect(capture.firstElementChild?.tagName.toLowerCase()).toBe('svg');
    expect(screen.getByRole('button', { name: 'Done today' }).lastElementChild?.tagName.toLowerCase()).toBe('svg');
    const close = screen.getByRole('button', { name: 'Close' });
    expect(close.className).toBe('btn btn-icon');
    expect(close.getAttribute('aria-label')).toBe('Close');
  });

  it('is 44px tall, 36px compact on desktop only, with one radius on both layouts', () => {
    const css = readFileSync(join(import.meta.dirname, 'ds.css'), 'utf8');
    expect(css).toMatch(/\.btn \{[^}]*min-height: var\(--tap\)/);
    expect(css).toMatch(/\.btn \{[^}]*border-radius: var\(--radius-control\)/);
    expect(css).toMatch(/\[data-layout='desktop'\] \.btn\.sm \{[^}]*min-height: var\(--tap-compact\)/);
    expect(css).not.toMatch(/\[data-layout='phone'\] \.btn\.sm/);
    // Quiet has the same room on both sides of its words, compact or not, and a margin that takes back the room before
    // them, so they stay flush with the text above. Compact's rule is no stronger than compact's own padding, so a screen
    // that gives one its own keeps it.
    expect(css).toMatch(/\n\.btn\.plain \{[^}]*margin-inline: calc\(-1 \* var\(--space-2\)\) var\(--space-1\);\s*padding-inline: var\(--space-2\);/);
    expect(css).toMatch(/\n:where\(\[data-layout='desktop'\]\) \.btn\.sm\.plain:where\(:not\(\.pills\)\) \{\s*padding-inline: var\(--space-2\);/);
    // The primary's label is as strong as every other emphasis.
    expect(css).toMatch(/\.btn\.pri \{[^}]*font-weight: var\(--fw-strong\)/);
  });
});

describe('DoneCheck', () => {
  it("draws the Inbox clear card's ring and tick, hidden from screen readers, green or with the ring quiet", () => {
    const { container } = render(
      <>
        <DoneCheck />
        <DoneCheck quiet />
      </>,
    );
    const [green, quiet] = [...container.querySelectorAll('svg')];
    for (const svg of [green!, quiet!]) {
      expect(svg.getAttribute('aria-hidden')).toBe('true');
      expect(svg.getAttribute('viewBox')).toBe('0 0 56 56');
      expect(svg.querySelectorAll('circle, path')).toHaveLength(2);
    }
    expect(green!.getAttribute('class')).toBe('doneck');
    expect(quiet!.getAttribute('class')).toBe('doneck quiet');
    // One size, the mark, which grows with phone text; the tick always green, the quiet ring grey.
    const css = readFileSync(join(import.meta.dirname, 'ds.css'), 'utf8');
    expect(css).toMatch(/\.doneck \{[^}]*width: var\(--mark\);[^}]*height: var\(--mark\)/);
    expect(css).toMatch(/\.doneck circle,\s*\.doneck path \{[^}]*stroke: var\(--ok\)/);
    expect(css).toMatch(/\.doneck\.quiet circle \{[^}]*stroke: var\(--ink-3\)/);
  });
});
