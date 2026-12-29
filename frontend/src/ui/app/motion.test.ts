import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { arrivals, byHand, enterScreen, leaveCopy, leaveScreen, ms, screenMoves, showScreen } from './motion';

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

/** Puts a page `x` px from where it rests, 400px wide, as a motion part way through would: jsdom lays nothing out. */
const placed = (el: HTMLElement, x: number) => {
  el.getBoundingClientRect = () => ({ left: x, width: 400 }) as DOMRect;
  return el;
};

beforeEach(() => {
  pending = [];
});

afterEach(async () => {
  // Each test's change ends, so the next starts afresh.
  screenMoves('next');
  enterScreen(page());
  await land();
  screenMoves(null);
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('a duration token', () => {
  it('reads the same however the stylesheet writes it: a build turns 200ms into .2s', () => {
    const root = document.documentElement.style;
    for (const written of ['200ms', ' 200ms', '.2s', '0.2s']) {
      root.setProperty('--dur-medium', written);
      expect(ms('--dur-medium'), written).toBe(200);
    }
    root.removeProperty('--dur-medium');
    expect(ms('--dur-medium')).toBe(0);
  });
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

describe('back by hand', () => {
  /** A page whose one motion lasts 250ms, held by the test's own record of where it's put. */
  const held = (label: string) => {
    const el = page(label);
    const motion = { currentTime: 0, effect: { getComputedTiming: () => ({ duration: 250 }) }, finished: new Promise<void>(() => {}) };
    el.getAnimations = () => [motion as unknown as Animation];
    return { el, motion };
  };

  it('puts both pages as far through back as it is told, and lets them go where they are', () => {
    const [leaving, under] = [held('Project'), held('Goal')];
    const hand = byHand(leaving.el, under.el);
    expect(leaving.el.dataset).toMatchObject({ leave: 'back', hand: '' });
    expect(under.el.dataset).toMatchObject({ enter: 'back', hand: '' });
    hand.to(0.4);
    expect([leaving.motion.currentTime, under.motion.currentTime]).toEqual([100, 100]);
    hand.to(1);
    expect(leaving.motion.currentTime).toBe(250);
    hand.end();
    for (const { el } of [leaving, under]) for (const name of ['data-hand', 'data-enter', 'data-leave']) expect(el).not.toHaveAttribute(name);
  });

  it('gives way to another change of screen, which carries the pages on from where they are', async () => {
    const [leaving, under] = [held('Project'), held('Goal')];
    const hand = byHand(leaving.el, under.el);
    hand.to(0.5);
    placed(leaving.el, 200);
    placed(under.el, -60);
    // The project is deleted on another device, so its page goes by itself.
    screenMoves('back');
    leaveScreen(leaving.el, () => undefined);
    enterScreen(under.el);
    expect(leaving.el).not.toHaveAttribute('data-hand');
    expect(under.el).not.toHaveAttribute('data-hand');
    expect(under.el.dataset.enter).toBe('back');
    expect(under.el.style.getPropertyValue('--from')).toBe('-15%');
    hand.to(0.9);
    expect(leaving.motion.currentTime).toBe(125);
    hand.end();
    expect(under.el.dataset.enter).toBe('back');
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

  it('holds the page left still under the new one, out of reach, moves it the same way as that comes in, and lets it go once it has', async () => {
    const [left, shown] = [page('Inbox'), page()];
    const gone = vi.fn();
    screenMoves('next');
    leaveScreen(left, gone);
    // Still, under, until the page coming in starts to.
    expect(left.dataset.leave).toBe('');
    enterScreen(shown);
    expect(shown.dataset.enter).toBe('next');
    expect(left.dataset.leave).toBe('next');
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

  it('a second change while pages move carries each on from where it had got to', async () => {
    const [inbox, goals] = [page('Inbox'), page()];
    const [inboxGone, goalsGone] = [vi.fn(), vi.fn()];
    screenMoves('next');
    leaveScreen(inbox, inboxGone);
    enterScreen(goals);
    // Part way: Goals has a quarter of its width to come, and Inbox three quarters of its own gone, to the left.
    placed(goals, 100);
    placed(inbox, -300);
    // Back to Inbox before Goals has come in: each turns around from where it is.
    screenMoves('previous');
    leaveScreen(goals, goalsGone);
    enterScreen(inbox);
    expect(inbox.dataset.enter).toBe('previous');
    expect(inbox.style.getPropertyValue('--from')).toBe('-75%');
    expect(goals.dataset.leave).toBe('previous');
    expect(goals.style.getPropertyValue('--from')).toBe('25%');
    expect(inboxGone).not.toHaveBeenCalled();
    await land();
    expect(goalsGone).toHaveBeenCalledOnce();
    expect(inbox.dataset.enter).toBeUndefined();
    expect(inbox.style.getPropertyValue('--from')).toBe('');
    expect(goals.style.getPropertyValue('--from')).toBe('');
  });

  it("a second change to a third page takes the first one's page left along, still leaving, from where it is", async () => {
    const [inbox, goals, notes] = [page('Inbox'), page(), page('Notes')];
    const [inboxGone, goalsGone] = [vi.fn(), vi.fn()];
    screenMoves('next');
    leaveScreen(inbox, inboxGone);
    enterScreen(goals);
    placed(inbox, -300);
    placed(goals, 100);
    screenMoves('next');
    leaveScreen(goals, goalsGone);
    enterScreen(notes);
    expect(notes.dataset.enter).toBe('next');
    expect(notes.style.getPropertyValue('--from')).toBe('');
    expect([inbox.dataset.leave, inbox.style.getPropertyValue('--from')]).toEqual(['next', '-75%']);
    expect([goals.dataset.leave, goals.style.getPropertyValue('--from')]).toEqual(['next', '25%']);
    expect(inboxGone).not.toHaveBeenCalled();
    await land();
    expect(inboxGone).toHaveBeenCalledOnce();
    expect(goalsGone).toHaveBeenCalledOnce();
  });

  it("brings a page in once it has drawn something, as its screen's code and data come, not while it's empty, holding the page left still meanwhile", async () => {
    const [left, shown] = [page('Inbox'), page()];
    const back = document.createElement('button');
    back.className = 'backbtn';
    shown.append(back);
    const gone = vi.fn();
    screenMoves('next');
    leaveScreen(left, gone);
    showScreen(shown);
    screenMoves(null);
    await Promise.resolve();
    expect(shown.dataset.enter).toBeUndefined();
    expect(left.dataset.leave).toBe('');
    shown.append(document.createElement('section'));
    await Promise.resolve();
    expect(shown.dataset.enter).toBe('next');
    expect(left.dataset.leave).toBe('next');
    expect(gone).not.toHaveBeenCalled();
    await land();
    expect(gone).toHaveBeenCalledOnce();
  });

  it('brings a page in at once when it has drawn already', () => {
    const shown = page();
    shown.append(document.createElement('section'));
    screenMoves('previous');
    showScreen(shown);
    expect(shown.dataset.enter).toBe('previous');
  });

  it("just shows a page that hasn't drawn by --dur-medium, and lets the page left go then", async () => {
    vi.useFakeTimers();
    const [left, shown] = [page('Inbox'), page()];
    const gone = vi.fn();
    screenMoves('next');
    leaveScreen(left, gone);
    showScreen(shown);
    screenMoves(null);
    vi.runAllTimers();
    expect(gone).toHaveBeenCalledOnce();
    shown.append(document.createElement('section'));
    await Promise.resolve();
    expect(shown.dataset.enter).toBeUndefined();
  });

  it('leaves a still copy of a page taken away, out of reach and read by nothing, moving back off over the page shown until that has come in', async () => {
    const left = page('Project');
    left.innerHTML = '<h1 id="title">Bake a loaf</h1><input type="radio" name="when" checked>';
    const shown = page();
    screenMoves('back');
    leaveCopy(left);
    enterScreen(shown);
    left.remove();
    await Promise.resolve();
    const copy = document.querySelector<HTMLElement>('.pane[data-leave]')!;
    expect(copy.dataset.leave).toBe('back');
    expect(shown.dataset.enter).toBe('back');
    expect(copy.textContent).toBe('Bake a loaf');
    expect(copy).toHaveAttribute('aria-hidden', 'true');
    expect(copy).toHaveAttribute('inert');
    expect(copy).not.toHaveAttribute('aria-label');
    expect(copy).not.toHaveAttribute('role');
    expect(copy.querySelector('[id], [name]')).toBeNull();
    await land();
    expect(document.querySelector('.pane[data-leave]')).toBeNull();
  });

  it('a page taken away while it was still coming in leaves from where it had got to', async () => {
    const [goals, project] = [page(), page('Project')];
    screenMoves('forward');
    leaveScreen(goals, () => {});
    enterScreen(project);
    placed(project, 100);
    screenMoves('back');
    leaveCopy(project);
    enterScreen(goals);
    project.remove();
    await Promise.resolve();
    const copy = document.querySelector<HTMLElement>('.pane[data-leave]:not([aria-label])')!;
    expect([copy.dataset.leave, copy.style.getPropertyValue('--from')]).toEqual(['back', '25%']);
    await land();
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
