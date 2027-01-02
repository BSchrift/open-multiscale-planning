import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useDialogFocus } from '../useDialogFocus';
import { InfoTip } from './InfoTip';

afterEach(cleanup);

const name = 'What pausing does';
const page = (before?: () => void) =>
  render(
    <div data-layout="desktop">
      <div onPointerDown={before} onClick={before}>
        <InfoTip label={name}>Its tasks stay out of planning.</InfoTip>
        <button type="button">Next</button>
      </div>
    </div>,
  );
const button = () => screen.getByRole('button', { name });
const tip = () => screen.queryByRole('dialog', { name });

describe('InfoTip', () => {
  it('opens over the page from its button and takes focus, so a screen reader reads it', async () => {
    page();
    expect(button()).toHaveAttribute('aria-expanded', 'false');
    expect(tip()).toBeNull();
    await userEvent.click(button());
    expect(button()).toHaveAttribute('aria-expanded', 'true');
    expect(tip()).toHaveFocus();
    expect(tip()).toHaveAccessibleDescription('Its tasks stay out of planning.');
    expect(button()).toHaveAttribute('aria-controls', tip()!.id);
    // Beside the page rather than in it, so nothing below the button moves.
    expect(button().parentElement).not.toContainElement(tip());
  });

  it('closes on Esc, which goes no further, and gives focus back to its button', async () => {
    const outer = vi.fn();
    page();
    await userEvent.click(button());
    document.querySelector('[data-layout]')!.addEventListener('keydown', outer);
    await userEvent.keyboard('{Escape}');
    expect(tip()).toBeNull();
    expect(button()).toHaveFocus();
    expect(outer).not.toHaveBeenCalled();
  });

  it('closes on a press outside it, which reaches nothing under it, or on its button', async () => {
    const under = vi.fn();
    page(under);
    await userEvent.click(button());
    under.mockClear();
    await userEvent.click(tip()!);
    expect(tip()).toBeVisible();
    // Pressed, it's still there for the click, which otherwise would land on what's under it.
    const outside = document.querySelector('.infocatch')!;
    await userEvent.pointer({ keys: '[MouseLeft>]', target: outside });
    expect(tip()).toHaveFocus();
    await userEvent.click(outside);
    expect(tip()).toBeNull();
    expect(button()).toHaveFocus();
    expect(under).not.toHaveBeenCalled();

    await userEvent.click(button());
    // Voice Control and VoiceOver press the button itself.
    fireEvent.click(button());
    expect(tip()).toBeNull();
    expect(button()).toHaveFocus();
  });

  it("closes by a screen reader's Close, which isn't drawn, and by Esc sent to anything while it's open", async () => {
    page();
    await userEvent.click(button());
    expect(tip()).toHaveAttribute('aria-modal', 'true');
    await userEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(tip()).toBeNull();
    expect(button()).toHaveFocus();
    await userEvent.click(button());
    fireEvent.keyDown(screen.getByRole('button', { name: 'Next' }), { key: 'Escape' });
    expect(tip()).toBeNull();
  });

  it('leaves focus near its button when that goes while it is open, and is not what a dialog over it gives focus back to', async () => {
    function Block(props: { on: boolean; ask?: boolean }) {
      return (
        <div data-layout="desktop">
          <div data-testid="page" tabIndex={-1}>
            {props.on && <InfoTip label={name}>Its tasks stay out of planning.</InfoTip>}
          </div>
          {props.ask && <Asking />}
        </div>
      );
    }
    function Asking() {
      const ref = useDialogFocus<HTMLDivElement>(() => {});
      return <div ref={ref} role="dialog" aria-label="Search" tabIndex={-1} />;
    }
    const { rerender } = render(<Block on />);
    button().focus();
    await userEvent.keyboard('{Enter}');
    rerender(<Block on ask />);
    expect(screen.getByRole('dialog', { name: 'Search' })).toHaveFocus();
    expect(tip()).toBeNull();
    rerender(<Block on />);
    expect(button()).toHaveFocus();

    // By a click, as Enter again so soon would be the press that closed the dialog, made twice.
    await userEvent.click(button());
    rerender(<Block on={false} />);
    expect(screen.getByTestId('page')).toHaveFocus();
  });

  it('gives way to Tab, which goes on from its button', async () => {
    page();
    await userEvent.click(button());
    await userEvent.tab();
    expect(tip()).toBeNull();
    expect(screen.getByRole('button', { name: 'Next' })).toHaveFocus();
    await userEvent.click(button());
    await userEvent.tab({ shift: true });
    expect(tip()).toBeNull();
  });

  it('closes when focus goes elsewhere, leaving focus there', async () => {
    page();
    await userEvent.click(button());
    const next = screen.getByRole('button', { name: 'Next' });
    fireEvent.focusOut(tip()!, { relatedTarget: next });
    expect(tip()).toBeNull();
    expect(button()).not.toHaveFocus();
  });

  it('is drawn inside the dialog its button is in, where a screen reader can reach it', async () => {
    render(
      <div data-layout="phone">
        <div role="dialog" aria-modal="true" aria-label="Bake a sourdough loaf" tabIndex={-1}>
          <InfoTip label={name}>Its tasks stay out of planning.</InfoTip>
        </div>
      </div>,
    );
    await userEvent.click(button());
    expect(screen.getByRole('dialog', { name: 'Bake a sourdough loaf' })).toContainElement(tip());
    await userEvent.click(document.querySelector('.infocatch')!);
    expect(tip()).toBeNull();
    expect(button()).toHaveFocus();
  });
});
