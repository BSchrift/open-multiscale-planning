import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { renderInApp } from '../app/testing';
import { NewGoalForm } from '../screens/plan/GoalPicker';
import { useOneSave } from './useOneSave';

afterEach(cleanup);

it('saves once while the first is being written, then again once it has been, and after one that failed', async () => {
  const waiting: { done(): void; failed(): void }[] = [];
  const save = vi.fn(() => new Promise<void>((resolve, reject) => void waiting.push({ done: resolve, failed: () => reject(new Error('full')) })));
  let submit: ReturnType<typeof useOneSave>;
  function Form() {
    submit = useOneSave(save);
    return null;
  }
  render(<Form />);
  const press = () => submit({ preventDefault: () => undefined } as never);
  const first = press();
  await press();
  expect(save).toHaveBeenCalledTimes(1);
  waiting[0]!.done();
  // Nor as it finishes, with the form still there until React draws without it.
  await act(() => first.then(() => press()));
  expect(save).toHaveBeenCalledTimes(1);
  const second = press();
  expect(save).toHaveBeenCalledTimes(2);
  waiting[1]!.failed();
  await act(() => expect(second).rejects.toThrow('full'));
  void press();
  expect(save).toHaveBeenCalledTimes(3);
});

it('a new goal made while picking one is made once', async () => {
  let done = (_: boolean) => undefined as void;
  const onAdd = vi.fn(() => new Promise<boolean>((resolve) => (done = resolve)));
  await renderInApp(<NewGoalForm label="New goal" submit="Add goal" onAdd={onAdd} />);
  const field = await screen.findByRole('textbox', { name: 'New goal' });
  fireEvent.change(field, { target: { value: 'Learn to swim' } });
  fireEvent.submit((field as HTMLInputElement).form!);
  fireEvent.submit((field as HTMLInputElement).form!);
  expect(onAdd).toHaveBeenCalledTimes(1);
  await act(async () => done(true));
});
