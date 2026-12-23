import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Layout } from '../../app/registry';
import { renderInApp } from '../../app/testing';
import { PlaceField } from '../editors/PlaceField';
import { ChoiceField, DateField, FieldButton } from './Fields';

afterEach(cleanup);

const REPEATS = [
  ['once', 'Never'],
  ['day', 'Every day'],
  ['week', 'Every week'],
  ['month', 'Every month'],
] as const;

function Repeats(props: { onChange?(v: string): void }) {
  const [value, setValue] = useState<(typeof REPEATS)[number][0]>('week');
  return (
    <ChoiceField
      label="Repeats"
      value={value}
      options={REPEATS}
      onChange={(v) => {
        setValue(v);
        props.onChange?.(v);
      }}
    />
  );
}
const open = (layout: Layout, onChange?: (v: string) => void) => renderInApp(<Repeats {...(onChange ? { onChange } : {})} />, { layout });

describe('FieldButton', () => {
  it('is named label then value with a comma, and says it opens a list and whether it is open', async () => {
    await renderInApp(<FieldButton label="Repeats" value="Every week" onClick={() => {}} />, { layout: 'desktop' });
    const field = screen.getByRole('button', { name: 'Repeats, Every week' });
    expect(field).toHaveAttribute('aria-haspopup', 'listbox');
    expect(field).toHaveAttribute('aria-expanded', 'false');
    expect(field.querySelector('[data-icon="chevron-down"]')).not.toBeNull();
  });
});

describe('ChoiceField', () => {
  it('opens a list on its choice, moves by the arrows and by typing, and takes the lit one with Enter', async () => {
    const onChange = vi.fn();
    await open('desktop', onChange);
    const field = screen.getByRole('button', { name: 'Repeats, Every week' });
    field.focus();
    await userEvent.keyboard('{ArrowDown}');
    const list = screen.getByRole('listbox', { name: 'Repeats' });
    expect(list).toHaveFocus();
    expect(field).toHaveAttribute('aria-expanded', 'true');
    const lit = () => document.getElementById(list.getAttribute('aria-activedescendant')!)!.textContent;
    expect(lit()).toBe('Every week');
    expect(within(list).getByRole('option', { name: 'Every week' })).toHaveAttribute('aria-selected', 'true');
    await userEvent.keyboard('{ArrowDown}');
    expect(lit()).toBe('Every month');
    await userEvent.keyboard('n');
    expect(lit()).toBe('Never');
    await userEvent.keyboard('{Enter}');
    expect(onChange).toHaveBeenCalledExactlyOnceWith('once');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(screen.getByRole('button', { name: 'Repeats, Never' })).toHaveFocus();
  });

  it('closes on Esc first, with nothing changed and focus back on the field', async () => {
    const onChange = vi.fn();
    const outer = vi.fn();
    await renderInApp(
      <div onKeyDown={(e) => e.key === 'Escape' && outer()}>
        <Repeats onChange={onChange} />
      </div>,
      { layout: 'desktop' },
    );
    await userEvent.click(screen.getByRole('button', { name: 'Repeats, Every week' }));
    await userEvent.keyboard('{ArrowUp}{Escape}');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(outer).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Repeats, Every week' })).toHaveFocus();
  });

  it('is a sheet named by its label on phone', async () => {
    const onChange = vi.fn();
    await open('phone', onChange);
    await userEvent.click(screen.getByRole('button', { name: 'Repeats, Every week' }));
    const sheet = screen.getByRole('dialog', { name: 'Repeats' });
    await userEvent.click(within(sheet).getByRole('option', { name: 'Every day' }));
    expect(onChange).toHaveBeenCalledWith('day');
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('DateField', () => {
  it("shows the day in the app's form, claims no list, and opens the platform's picker", async () => {
    const onChange = vi.fn();
    await renderInApp(<DateField label="Day" value="2026-11-07" shown={() => 'Sat Nov 7'} onChange={onChange} />, { layout: 'desktop' });
    const field = screen.getByRole('button', { name: 'Day, Sat Nov 7' });
    expect(field).not.toHaveAttribute('aria-haspopup');
    expect(field).not.toHaveAttribute('aria-expanded');
    expect(field.querySelector('[data-icon="calendar"]')).not.toBeNull();
    const input = document.querySelector<HTMLInputElement>('input[type="date"]')!;
    const showPicker = vi.fn();
    input.showPicker = showPicker;
    await userEvent.click(field);
    expect(showPicker).toHaveBeenCalledOnce();
    fireEvent.change(input, { target: { value: '2026-11-08' } });
    expect(onChange).toHaveBeenCalledWith('2026-11-08');
  });
});

describe('PlaceField', () => {
  const groups = [
    { key: 'top', options: [{ key: 'inbox', label: 'Inbox', kind: 'inbox' as const }, { key: 'oo', label: 'One offs', kind: 'oneoffs' as const }] },
    { key: 'g1', label: 'Keep the house', options: [{ key: 'p:1', label: 'Paint the fence', kind: 'project' as const }, { key: 'b:1', label: 'Keep the house, No project' }] },
  ];
  it("holds the whole place led by its kind's mark, and opens the one list of places", async () => {
    const onChange = vi.fn();
    await renderInApp(<PlaceField label="Belongs to" groups={groups} value="p:1" onChange={onChange} />, { layout: 'desktop' });
    const field = screen.getByRole('button', { name: 'Belongs to, Paint the fence' });
    expect(field.querySelector('.kindmark.k-project')).not.toBeNull();
    await userEvent.click(field);
    const rows = screen.getAllByRole('option');
    expect(rows.map((r) => r.querySelector('.kindmark')?.className ?? null)).toEqual(['kindmark k-inbox', 'kindmark k-oneoff', 'kindmark k-project', null]);
    await userEvent.click(screen.getByRole('option', { name: 'One offs' }));
    expect(onChange).toHaveBeenCalledWith('oo');
    expect(screen.queryByRole('listbox')).toBeNull();
  });
});
