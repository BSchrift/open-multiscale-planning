import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { arrivals, enterScreen, leaveCopy, leaveScreen, screenMoves, showScreen } from './motion';

// jsdom runs no CSS, so each motion is stood in for: getAnimations() returns one animation that finishes when the test
// lands it, as the browser's would after its duration.
let pending: (() => void)[] = [];
const land = async () => {
  for (const done of pending.splice(0)) done();
  await Promise.resolve();
  await Promise.resolve();
};
const moves = (el: HTMLElement) => {
  el.getAnimations = () => [{ finished: new Promise<void>((resolve) => pending.push(resolve)) } as unknown as Animation];
  return el;
};
const reduced = () => vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce') }) as MediaQueryList);

function page(label = 'Goals'): HTMLElement {
  const el = moves(document.createElement('div'));
  el.className = 'pane';
  el.setAttribute('role', 'region');
  el.setAttribute('aria-label', label);
  document.body.append(el);
  return el;
}

beforeEach(() => {
  pending = [];
});

afterEach(async () => {
  // Each test's change ends, so the next starts afresh.
  screenMoves('tab');
  enterScreen(page());
  await land();
  screenMoves(null);
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('arrivals', () => {
  function list(): HTMLElement {
    const el = document.createElement('ul');
    el.append(document.createElement('li'));
    document.body.append(el);
    return el;
  }

  it('fades in the rows a change brings among the others, then lets go of them', async () => {
    const el = list();
    const arrived = arrivals(el);
    const row = moves(document.createElement('li'));
    el.append(row);
    arrived();
    expect(row).toHaveAttribute('data-arrive');
    expect(el.firstElementChild).not.toHaveAttribute('data-arrive');
    await land();
    expect(row).not.toHaveAttribute('data-arrive');
  });

  it('fades nothing with reduced motion', () => {
    reduced();
    const el = list();
    const arrived = arrivals(el);
    const row = moves(document.createElement('li'));
    el.append(row);
    arrived();
    expect(row).not.toHaveAttribute('data-arrive');
  });
});

describe('moving between screens', () => {
  it('brings a page in the way the change said, then lets go of it', async () => {
    const shown = page();
    screenMoves('forward');
    enterScreen(shown);
    expect(shown.dataset.enter).toBe('forward');
    await land();
    expect(shown.dataset.enter).toBeUndefined();
  });

  it('holds the page left under the new one, out of reach, until that has come in', async () => {
    const [left, shown] = [page('Inbox'), page()];
    const gone = vi.fn();
    screenMoves('tab');
    leaveScreen(left, gone);
    enterScreen(shown);
    expect(left).toHaveAttribute('data-leave');
    expect(gone).not.toHaveBeenCalled();
    await land();
    expect(gone).toHaveBeenCalledOnce();
    expect(left).not.toHaveAttribute('data-leave');
  });

  it('lets the page left go at once when nothing moves', () => {
    const gone = vi.fn();
    screenMoves(null);
    leaveScreen(page('Inbox'), gone);
    expect(gone).toHaveBeenCalledOnce();
  });

  it('a second change while a page comes in lets the first one\'s page left go at once, and holds the page coming in instead', async () => {
    const [inbox, goals, today] = [page('Inbox'), page(), page('Today')];
    const [inboxGone, goalsGone] = [vi.fn(), vi.fn()];
    screenMoves('tab');
    leaveScreen(inbox, inboxGone);
    enterScreen(goals);
    screenMoves('tab');
    leaveScreen(goals, goalsGone);
    enterScreen(today);
    expect(inboxGone).toHaveBeenCalledOnce();
    // Coming in no more, it stays whole under the next.
    expect(goals.dataset.enter).toBeUndefined();
    expect(goalsGone).not.toHaveBeenCalled();
    await land();
    expect(goalsGone).toHaveBeenCalledOnce();
    expect(today.dataset.enter).toBeUndefined();
  });

  it("brings a page in once it has drawn something, as its screen's code and data come, not while it's empty", async () => {
    const [left, shown] = [page('Inbox'), page()];
    const back = document.createElement('button');
    back.className = 'backbtn';
    shown.append(back);
    const gone = vi.fn();
    screenMoves('tab');
    leaveScreen(left, gone);
    showScreen(shown);
    screenMoves(null);
    await Promise.resolve();
    expect(shown.dataset.enter).toBeUndefined();
    shown.append(document.createElement('section'));
    await Promise.resolve();
    expect(shown.dataset.enter).toBe('tab');
    expect(gone).not.toHaveBeenCalled();
    await land();
    expect(gone).toHaveBeenCalledOnce();
  });

  it('brings a page in at once when it has drawn already', () => {
    const shown = page();
    shown.append(document.createElement('section'));
    screenMoves('tab');
    showScreen(shown);
    expect(shown.dataset.enter).toBe('tab');
  });

  it("just shows a page that hasn't drawn by --dur-medium, and lets the page left go then", async () => {
    vi.useFakeTimers();
    const [left, shown] = [page('Inbox'), page()];
    const gone = vi.fn();
    screenMoves('tab');
    leaveScreen(left, gone);
    showScreen(shown);
    screenMoves(null);
    vi.runAllTimers();
    expect(gone).toHaveBeenCalledOnce();
    shown.append(document.createElement('section'));
    await Promise.resolve();
    expect(shown.dataset.enter).toBeUndefined();
  });

  it('leaves a still copy of a page taken away, out of reach and read by nothing, until the new page has come in', async () => {
    const left = page('Project');
    left.innerHTML = '<h1 id="title">Bake a loaf</h1><input type="radio" name="when" checked>';
    const shown = page();
    screenMoves('back');
    leaveCopy(left);
    enterScreen(shown);
    left.remove();
    await Promise.resolve();
    const copy = document.querySelector<HTMLElement>('.pane[data-leave]')!;
    expect(copy.textContent).toBe('Bake a loaf');
    expect(copy).toHaveAttribute('aria-hidden', 'true');
    expect(copy).toHaveAttribute('inert');
    expect(copy).not.toHaveAttribute('aria-label');
    expect(copy).not.toHaveAttribute('role');
    expect(copy.querySelector('[id], [name]')).toBeNull();
    await land();
    expect(document.querySelector('.pane[data-leave]')).toBeNull();
  });

  it('copies nothing for a page that stays, as one React puts back at once in development does', async () => {
    const left = page('Project');
    screenMoves('back');
    leaveCopy(left);
    enterScreen(page());
    await Promise.resolve();
    expect(document.querySelector('.pane[data-leave]')).toBeNull();
  });

  it('moves nothing with reduced motion', () => {
    reduced();
    const [left, shown] = [page('Inbox'), page()];
    const gone = vi.fn();
    screenMoves('forward');
    leaveScreen(left, gone);
    enterScreen(shown);
    expect(gone).toHaveBeenCalledOnce();
    expect(shown.dataset.enter).toBeUndefined();
  });
});
