// The guided tour. It waits for a page a tour has steps for, then dims the app, lights one part of it at a time and puts a
// card by it, with Mosa between them. Drawn in a modal <dialog>, which the browser puts over everything, sheets and the tab bar
// included, and which nothing under it can be reached past. What's lit is only shown: the person does the page once the
// last step hands it over, or by pressing what that step has lit.

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { useOptionalNav, useOverlay } from '../app/nav';
import { useApp } from '../app/store';
import { Button } from '../components/ds/Button';
import { useOver } from '../components/useDialogFocus';
import { saveLeft } from '../screens/setup/thoughts';
import { keepBy } from './keepBy';
import { boxOf, clearOf, componentsOf, litBox, onShow, scrollerOf, settled, showsWhole, textSize, viewOf } from './find';
import { shutMenu, tell } from './menu';
import { Card } from './Card';
import { place, scrollFor } from './place';
import type { Size, Spot, Standing, View } from './place';
import { tourIs } from './needed';
import { begun, endAgain, goneTo, pageShown, progressOf, round, setupPassed, shownAgain, tourOver } from './progress';
import { LEAVES, roomFor, standOn, tallIn } from './mosa/guide';
import { Mosa } from './mosa/Mosa';
import { canGo, nowAt, placeNow, presses, toward } from './ways';
import type { Whereabouts } from './ways';
import { TOURS } from './tours';
import type { StepId, TourId } from './tours';
import type { Box, Page, Place, Step, Tour } from './types';
import { voice } from './words';
import type { Words } from './words';
import './tokens.css';
import './tour.css';

const PAD = 6;
const GAP = 16;
/** How long a step's component can be missing from a page that has drawn before it isn't there. */
const WAIT = 700;
/** One that's there is lit once it's still, or after this if it never is. */
const MOVING = 5000;
/** A page takes this long to draw before the way out is shown. It's waited for as long as it takes. */
const LONG = 1000;
/** The page is given this long to fill in before its tour starts. */
const SETTLE = 250;
const GLIDE = 320;
/** Fewer lines than this showing isn't reading. */
const LINES = 4;
/** The least height of a menu's rows worth having over the card. */
const MENU = 230;
/** A second tap meant for Skip tutorial lands on the button that leaves, which is in the same place. */
const TOO_SOON = 300;

type AnyTour = Tour & { id: TourId };
interface Run {
  tour: AnyTour;
  /** The page's, after those of the pages shown before it, for going back to. */
  steps: readonly { page: Page; step: Step }[];
  /** Which of them it begins at. */
  start: number;
  /** Where its page is, for going on to again. */
  home: Whereabouts;
  /** Which one shown again it's part of, if any. Once that's over, nothing done here is remembered of the first time. */
  again: ReturnType<typeof shownAgain>;
  /** From Skip on something open: straight to its question. */
  asking?: boolean;
}

const stepsIn = (pages: readonly Page[]) => pages.flatMap((page) => page.steps.map((step) => ({ page, step })));
/** The page that has a step, and the step. */
const stepOf = (tour: AnyTour, id: string) => stepsIn(tour.pages).find(({ step }) => step.id === id)!;

/** From a page's first step, or the one given, with those before it that can be gone back to. What somebody has open themselves, such as a menu, can't be. */
function runOf(tour: AnyTour, page: Page, from?: string): Run {
  const { pages } = progressOf(tour.id);
  const upTo = tour.travels ? tour.pages : [...tour.pages.slice(0, tour.pages.indexOf(page)).filter((p) => pages.includes(p.id) && !p.beside && canGo(p)), page];
  const steps = stepsIn(upTo);
  const first = tour.travels ? 0 : steps.findIndex((s) => s.page === page);
  return { tour, again: shownAgain(), steps, home: placeNow(), start: Math.max(first, steps.findIndex((s) => s.page === page && s.step.id === from)) };
}

/** A page's place among the tour's, and how many there are. One that's an aside is on whichever was shown last, and one that's a part of another on that. */
function placeOf(tour: AnyTour, page: Page): [number, number] {
  const counted = tour.pages.filter((p) => !p.aside && !p.part);
  if (page.part) return [counted.filter((p) => tour.pages.indexOf(p) < tour.pages.indexOf(page)).length, counted.length];
  const shown = () => counted.filter((p) => progressOf(tour.id).pages.includes(p.id)).length;
  return [page.aside ? Math.max(1, shown()) : counted.indexOf(page) + 1, counted.length];
}

/** Steps left once something they lit was pressed, for when what that opened has gone. */
let left: { tour: TourId; page: Page; step: string; by: HTMLElement | null } | null = null;
/** Which time round those are from: started over or shown again, a tutorial has nothing left from the last. */
let known = 0;

/** The page the browser closed the tour on, once it had gone back there. It waits till that's been left, or it would be back at once. */
let closedOn: Page | null = null;

/** What opens a menu that was closed with nothing chosen, and how often it was. Another thing to put away has its own. */
let shut: { opener: HTMLElement; times: number } | null = null;
/** What opens the menu a page is beside, once it has been shown, and how often the menu was closed there with nothing chosen. */
function openerOf(tour: AnyTour, page: Page) {
  const back = page.back ? stepOf(tour, page.back) : null;
  const opener = back && progressOf(tour.id).pages.includes(back.page.id) ? componentsOf(back.step.id)[0] : undefined;
  return { back, opener, times: opener && shut?.opener === opener ? shut.times : 0 };
}

/** What the rows of a menu are to say, from before it opens, so none of them changes as it's read. */
function tellRows(now: Run | null) {
  const due = TOURS.flatMap((tour) => (tour.pages as readonly Page[]).filter((p) => p.beside).map((page) => ({ tour: tour as AnyTour, page }))).find(({ tour, page }) => {
    const { pages, over } = progressOf(tour.id);
    if (over || pages.includes(page.id)) return false;
    const { opener, times } = openerOf(tour, page);
    return (opener && times < 2) || now?.steps.some((s) => s.page === page || s.step.id === page.back);
  });
  const words = due && voice.steps[due.page.steps[0]!.id as StepId];
  if (!due || !words || !('title' in words) || !words.rows) return tell(null);
  const again = shownAgain();
  tell({
    words: words.rows,
    done() {
      if (shownAgain() === again) pageShown(due.tour, due.page.id);
      tell(null);
    },
  });
}

/** The page on show that a tour has yet to show. */
function waiting(setup: boolean): { run: Run; el: HTMLElement } | null {
  if (known !== round()) [left, shut, closedOn, known] = [null, null, null, round()];
  const again = shownAgain();
  // Here only for what was typed.
  if (!again && !setup && !begun('first-week')) return null;
  for (const tour of TOURS) {
    const { pages, over, at } = progressOf(tour.id);
    if (again ? again.id !== tour.id : over || (tour.after && !begun(tour.after))) continue;
    for (const [i, page] of tour.pages.entries()) {
      // Its first page begins it, and a tour that travels goes on by itself from there.
      if (pages.includes(page.id) || (i > 0 && (tour.travels || !(pages.length || at)))) continue;
      const asked = again && page.asked;
      if (!asked && page.unless && componentsOf(page.unless).length) continue;
      if (page.needs && !pages.includes(page.needs)) continue;
      if (left?.tour === tour.id && left.page === page) {
        // What it asks is answered first, and its Undo has its time.
        if ((left.by?.isConnected && left.by.getAttribute('aria-expanded') === 'true') || document.querySelector('.toast, .pktoast')) return null;
        const next = onShow(left.step);
        if (next) return { run: runOf(tour, page, left.step), el: next };
        continue;
      }
      const { back, opener, times } = openerOf(tour, page);
      // Closed twice with nothing chosen, it's left alone, so the rest of the card can be reached.
      if (times > 1) continue;
      const el = onShow(asked || (page.at ?? page.steps[0]!.id));
      if (page === closedOn) {
        if (el) continue;
        closedOn = null;
      }
      if (el) return { run: runOf(tour, page, at), el };
      // Closed once, what opens it is shown again.
      if (times && back && opener && onShow(back.step.id)) return { run: runOf(tour, back.page, back.step.id), el: opener };
    }
  }
  return null;
}

const frame = () => new Promise<void>((done) => requestAnimationFrame(() => done()));
const ease = (t: number) => 1 - (1 - t) ** 3;
const still = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Focus, for a screen reader to go on from. After a press by hand it draws no ring, which would say to press this, till there's a key. */
function land(el: HTMLElement | null | undefined, keyed: boolean) {
  if (!el) return;
  if (!keyed && !el.matches('input, textarea, select')) {
    const ring = () => void (el.style.outline = '');
    el.style.outline = 'none';
    for (const type of ['blur', 'keydown']) el.addEventListener(type, ring, { once: true });
  }
  el.focus({ preventScroll: true });
}

/** What a lit component has to press, at a point on it, or the whole of it where it's one button. */
const PRESSED = 'button, a[href], input, textarea, select, [role="button"], [role="option"]';
function pressAt(els: readonly HTMLElement[], x: number, y: number) {
  const hit = document.elementFromPoint(x, y)?.closest<HTMLElement>(PRESSED);
  const target = hit && els.some((el) => el.contains(hit)) ? hit : els.length === 1 && els[0]!.matches(PRESSED) ? els[0]! : null;
  land(target, false);
  target?.click();
}

const TYPED = 'input:not([type]), input[type="text"], textarea';
/** What's first of each kind in these, in sight. */
const firstIn = (els: readonly HTMLElement[], ...kinds: string[]) =>
  kinds.flatMap((find) => els.flatMap((el) => (el.matches(find) ? [el] : [...el.querySelectorAll<HTMLElement>(find)]))).find((el) => el.checkVisibility?.() ?? true);

/**
 * Where focus goes as the page is the person's: to what they type in, or what only opens something. Otherwise to the heading
 * over it, and never to a button, as Enter pressed once too often, or Space to scroll, would press it.
 */
function startIn(step: Step, els: readonly HTMLElement[]): HTMLElement | undefined {
  const first = firstIn(els, TYPED, ...(step.opens ? [PRESSED] : []));
  for (let at = els[0]?.parentElement, head = first ?? firstIn(els, 'h1, h2, h3'); ; at = at.parentElement) {
    if (head && !first && !head.hasAttribute('tabindex')) head.tabIndex = -1;
    if (head || !at) return head;
    head = firstIn([at], 'h1, h2, h3');
  }
}

/** A clock the page's animations keep, 0 to 1 over so many milliseconds, so what holds them still holds this too. */
function clock(el: HTMLElement, ms: number): () => number {
  if (still() || !ms) return () => 1;
  const animation = el.animate([], ms);
  return () => (!el.isConnected || animation.playState === 'finished' || animation.playState === 'idle' ? 1 : ease(animation.effect!.getComputedTiming().progress ?? 0));
}

/** What was opened over a card has the cursor once the card has gone, as it couldn't take it with the card there. */
async function typeOver() {
  for (const until = performance.now() + 2000; performance.now() < until; await frame()) {
    const over = [...document.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"]')].pop();
    if (!over) continue;
    if (!over.contains(document.activeElement)) land(firstIn([over], TYPED, '[role="combobox"]') ?? over, true);
    return;
  }
}

/** The app's tutorials. `setup` is where the first begins, before there's an app to be shown round. */
export default function TourHost({ setup }: { setup?: boolean | undefined }) {
  const { db, clock: time } = useApp();
  const flow = useOptionalNav()?.flow;
  const overlay = useOverlay();
  const [now, setNow] = useState<Run | null>(null);
  // Shown again, it's over once they've left planning, or a stretch's: nothing of it comes back another day.
  const planned = useRef(false);
  useEffect(() => {
    if (planned.current && !flow && shownAgain()?.id !== 'around') endAgain();
    planned.current = !!flow;
  }, [flow]);
  const place = useRef(() => nowAt(flow, overlay));
  place.current = () => nowAt(flow, overlay);
  useEffect(() => place.current(), [flow, overlay]);
  // Setup's pages save what's typed on them as they go, open again too.
  const typing = setup || flow?.area === 'setup';
  useEffect(() => {
    if (setup) return;
    setupPassed();
    if (!typing) void saveLeft(db, time).then(() => tourIs({}));
  }, [setup, typing, db, time]);
  useEffect(() => {
    if (now) return;
    let stop = false;
    let looking = false;
    // The same page, still, for as long as it takes to fill in.
    const look = async () => {
      place.current();
      tellRows(null);
      if (looking) return;
      looking = true;
      let since = performance.now();
      let was = '';
      for (let found = waiting(!!setup); found && !stop; found = waiting(!!setup)) {
        const { x, y, w } = boxOf([found.el]);
        const is = [found.run.tour.id, found.run.steps[found.run.start]!.step.id, x, y, w].join();
        if (is !== was || !settled(found.el)) since = performance.now();
        was = is;
        if (performance.now() - since >= SETTLE) return setNow(found.run);
        await frame();
      }
      looking = false;
    };
    const watch = new MutationObserver(() => void look());
    watch.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-tour', 'style', 'class', 'inert', 'aria-hidden'] });
    void look();
    return () => {
      stop = true;
      watch.disconnect();
    };
  }, [now, setup]);
  useEffect(() => tellRows(now), [now]);
  useEffect(() => () => tell(null), []);
  // The same one each time it's drawn: a new one would start the steps again.
  const end = useCallback(() => setNow(null), []);
  if (!now) return null;
  const { tour, steps, start } = now;
  const { page } = steps[start]!;
  if (!page.beside) return <Running run={now} onEnd={end} />;
  /** The step that opens it, with the menu put away. */
  const opener = () => {
    shutMenu();
    return page.back ? runOf(tour, stepOf(tour, page.back).page, page.back) : now;
  };
  return (
    <Beside
      run={now}
      onEnd={() => {
        const { opener, times } = openerOf(tour, page);
        if (opener && !progressOf(tour.id).pages.includes(page.id)) shut = { opener, times: times + 1 };
        end();
      }}
      onBack={() => setNow(opener())}
      onSkip={() => setNow({ ...opener(), asking: true })}
    />
  );
}

function Running(props: { run: Run; onEnd(): void }) {
  const { onEnd } = props;
  const { tour, steps, start, home } = props.run;
  /** The page it's here for. Any before it has been shown. */
  const { page: own } = steps.at(-1)!;
  const { layout } = useApp();
  const nav = useOptionalNav();
  const latest = useRef(nav);
  latest.current = nav;
  /** It's over with, one way or another: what's pressed as it goes does nothing more. */
  const over = useRef(false);
  /** Tabs taken to their first page, with what was open there. */
  const open = useRef<Partial<NonNullable<typeof nav>['stacks']>>({});
  const { again } = props.run;
  /** What has been shown, whatever is gone back to, and the furthest step of it here. Gone back from that, a step only goes on. */
  const [shown] = useState(() => progressOf(tour.id).pages);
  const far = useRef(start);
  const returned = useRef(false);
  /** Once, and as part of the time it began in. */
  const remember = useCallback((how: () => void) => {
    if (over.current) return false;
    over.current = true;
    if (shownAgain() === again) how();
    return true;
  }, [again]);
  /** Every tab as it was, once the tour has gone. */
  const putBack = () => {
    const on = latest.current;
    if (on && Object.keys(open.current).length) on.setStacks({ ...on.stacks, ...open.current });
  };
  const dialog = useRef<HTMLDialogElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  /** The step shown, and what's lit. Null while one is looked for, the first time or on another screen. */
  const [at, setAt] = useState<number | null>(null);
  /** One more each time a step is found, so the same one found again is shown again. */
  const [visit, setVisit] = useState(0);
  const lit = useRef<{ step: Step; glide: { from: Box; clock(): number } | null; /** Where the light is, or is on its way to. */ to?: Box } | null>(null);
  /** Steps whose component wasn't there. They don't count. */
  const [missing, setMissing] = useState<ReadonlySet<number>>(new Set());
  const [asking, setAsking] = useState(!!props.run.asking);
  const askedAt = useRef(props.run.asking ? performance.now() : 0);
  /** The last thing done was with a key, not by hand. */
  const keyed = useRef(false);
  const [closing, setClosing] = useState(false);
  /** The dialog is closed, or is about to be, by the tour itself. */
  const closed = useRef(false);
  const [box, setBox] = useState<Box | null>(null);
  const [spot, setSpot] = useState<Spot | null>(null);
  const [ready, setReady] = useState(false);
  /** The page gone to is taking its time. */
  const [long, setLong] = useState(false);
  /** Where Mosa stands. */
  const [stands, setStands] = useState<Place | null>(null);
  /** Mosa is on the way out: how far, 0 to 1. What's shown stays till then. */
  const [going, setGoing] = useState(false);
  const gone = useRef<(() => number) | null>(null);
  const text = useRef(0);
  const seeking = useRef(0);
  const standing = useRef<Place | null>(null);
  const ids = { title: useId(), body: useId(), count: useId() };

  const close = useCallback(
    async (end: () => void) => {
      seeking.current++;
      setClosing(true);
      await frame();
      await frame();
      const el = dialog.current;
      const leaving = el?.getAnimations({ subtree: true }).filter((a) => a.effect?.getComputedTiming().endTime !== Infinity) ?? [];
      await Promise.allSettled(leaving.map((a) => a.finished));
      closed.current = true;
      el?.close();
      putBack();
      const back = document.activeElement;
      // Chrome gives a field its focus back without its caret, so nothing typed would land.
      if (back instanceof HTMLInputElement || back instanceof HTMLTextAreaElement) {
        if (back.selectionStart !== null) back.setSelectionRange(back.selectionStart, back.selectionEnd);
      }
      // What had focus when the tour came can have gone since, with its page.
      land(!back || back === document.body || el?.contains(back) ? document.querySelector<HTMLElement>('.flowpane [tabindex="-1"], .pane[aria-hidden="false"]') : (back as HTMLElement), keyed.current);
      end();
      onEnd();
    },
    [onEnd],
  );
  /** The last step is done with: by its button, or by a press at a point on what it lit. */
  const finish = useCallback(
    (at?: { x: number; y: number }, next = steps.length) => {
      const last = tour.travels;
      const step = lit.current?.step;
      const then = steps[next];
      const more = then ? { tour: tour.id, page: then.page, step: then.step.id, by: step ? (componentsOf(step.id)[0] ?? null) : null } : null;
      if (!remember(() => (last ? tourOver(tour.id, 'finished') : more ? returned.current && goneTo(tour.id, shown) : pageShown(tour, own.id, shown)))) return;
      left = more;
      void close(() => {
        if (last) {
          if (latest.current && latest.current.tab !== last) latest.current.selectTab(last);
          return;
        }
        const els = step ? componentsOf(step.id, step.together) : [];
        if (!step) return;
        if (step.press) {
          const it = firstIn(els, TYPED, PRESSED);
          land(it, keyed.current);
          presses();
          it?.click();
        } else if (at && !(step.looks === 'always' || (step.looks && again))) {
          presses();
          pressAt(els, at.x, at.y);
        }
        else land(startIn(step, els), keyed.current);
      });
    },
    [tour, steps, own, shown, close, remember, again],
  );
  /**
   * Its page has gone from under it, or something was opened over it, as a link from outside the app does. Round the app,
   * that's the end of it, or its first card would be over what they came to as soon as that's Today.
   */
  const drop = useCallback((over = false) => {
    if (!remember(() => void (tour.travels && tourOver(tour.id, 'skipped')))) return;
    left = null;
    void close(() => void (over && typeOver()));
  }, [tour, close, remember]);
  const overlay = useOverlay();
  const began = useRef(overlay);
  /** Being led to another page, by the tour's own presses. */
  const led = useRef(false);
  const flow = nav?.flow;
  const inFlow = useRef(flow);
  const overlayNow = useRef(overlay);
  overlayNow.current = overlay;
  useEffect(() => {
    if (!led.current && overlay && overlay !== began.current) drop(true);
  }, [overlay, drop]);

  /** Which page the tour is on. */
  const where = useRef(steps[start]!.page);
  /** To where a page is, a press at a time. Says whether it got there, or that what it's in was opened for it, which takes longer to draw. */
  const wayTo = useCallback((page: Page) => toward(page, page === own ? home.step : (page.on ?? page.id), home, latest.current, overlayNow.current), [own, home]);
  const lead = useCallback(async (page: Page, turn: number) => {
    const from = performance.now();
    let since = from;
    let opened = false;
    led.current = true;
    /** What's open is as the tour left it: anything else that opens from here on isn't the tour's. */
    const done = <T,>(there: T) => {
      led.current = false;
      inFlow.current = latest.current?.flow;
      began.current = overlayNow.current;
      nowAt(inFlow.current, began.current);
      return there;
    };
    for (let pressed = ''; turn === seeking.current; await frame()) {
      // Nor is what opens on the way, as a link from outside the app or the capture shortcut does.
      const [over, flow] = [overlayNow.current, latest.current?.flow];
      if ((over && over !== began.current && over.area !== page.over) || (flow !== inFlow.current && flow?.area !== page.in)) {
        drop(!!over);
        break;
      }
      const way = wayTo(page);
      if (way === 'there') return done(opened ? 'opened' : true);
      const now = performance.now();
      if (now - from > LONG) setLong(true);
      if (typeof way === 'object' && way.name !== pressed) {
        pressed = way.name;
        opened ||= pressed === page.in;
        since = now;
        way.press();
      } else if (now - since > MOVING) break;
    }
    return done(false);
  }, [drop, wayTo]);

  /** Goes to a step, or past it, the way it was going, if its component isn't there. */
  const seek = useCallback(
    async (to: number, way: 1 | -1) => {
      const turn = ++seeking.current;
      if (way < 0) returned.current = true;
      const passed = new Set<number>();
      if (standing.current) {
        gone.current ??= clock(dialog.current!, LEAVES * 1000);
        setGoing(true);
      }
      /** Once Mosa has gone, and this is still where the tour is going. */
      const left = async () => {
        while (gone.current && gone.current() < 1) await frame();
        return turn === seeking.current;
      };
      const arrive = () => {
        gone.current = null;
        setGoing(false);
        setReady(false);
        setLong(false);
      };
      let out: Page | null = null;
      let wait = WAIT;
      for (let i = to; i >= 0 && i < steps.length; i += way) {
        const { page, step } = steps[i]!;
        if (page === out) {
          passed.add(i);
          continue;
        }
        const there = !!page.go && !!latest.current && (latest.current.tab !== page.go || !!latest.current.flow);
        if (there) {
          if (!(await left())) return;
          arrive();
          lit.current = null;
          setAt(null);
          const { stacks, setStacks, go, tab } = latest.current!;
          const was = stacks[page.go!];
          // Its first page goes over what's open there, which keeps what's typed in it, and off it again at the end.
          if (was && was.length > 1 && !open.current[page.go!]) {
            open.current[page.go!] = was;
            setStacks({ ...stacks, [page.go!]: [...was, { area: page.go!, params: {} }] });
          }
          // The page says when it has drawn from its data (app/drawn.ts), each time its tab is gone to.
          if (tab !== page.go) performance.clearMarks(`${page.go}:drawn`);
          go(page.go!);
        } else if (page !== where.current && wayTo(page) !== 'there') {
          if (!(await left())) return;
          arrive();
          lit.current = null;
          setAt(null);
          const reached = await lead(page, turn);
          if (turn !== seeking.current) return;
          wait = reached === 'opened' ? 2 * LONG : WAIT;
          if (!reached) {
            out = page;
            passed.add(i);
            continue;
          }
        }
        where.current = page;
        const from = performance.now();
        let found = 0;
        let missed = 0;
        for (let was = '', looks = 0; ; await frame()) {
          if (turn !== seeking.current) return;
          const now = performance.now();
          const els = componentsOf(step.id, step.together);
          if (!els.length) {
            if (there && now - from > LONG) setLong(true);
            if (there && !performance.getEntriesByName(`${page.go}:drawn`).length) continue;
            missed ||= now;
            // However few frames a slow device draws, it's looked for in some of them.
            if (++looks > 3 && now - missed > wait) break;
            continue;
          }
          found ||= now;
          const { x, y, w, h } = boxOf(els);
          const is = [x, y, w, h].join();
          if ((is === was && settled(els[0]!)) || now - found > MOVING) {
            if (!(await left())) return;
            setMissing((m) => new Set([...m, ...passed]));
            arrive();
            // Left there, it's picked up there.
            if (i < far.current) returned.current = true;
            far.current = Math.max(far.current, i);
            if (returned.current && !tour.travels && shownAgain() === again) {
              const before = tour.pages.slice(0, tour.pages.indexOf(page)).map((p) => p.id);
              goneTo(tour.id, shown.filter((id) => before.includes(id)), step.id);
            }
            setAt(i);
            setVisit((v) => v + 1);
            return;
          }
          was = is;
        }
        passed.add(i);
      }
      // Nothing further on is there, so this was the last. Nothing before is, so it's the one it was on again, with no way back.
      if (way > 0) finish();
      else {
        setMissing((m) => new Set([...m, ...passed]));
        void seek(to + 1, 1);
      }
    },
    [tour, steps, again, shown, lead, wayTo, finish],
  );

  useLayoutEffect(() => {
    const el = dialog.current!;
    if (!el.open) el.showModal();
    tourIs({ over: true });
    void seek(start, 1);
    return () => {
      seeking.current++;
      tourIs({ over: false });
    };
  }, [seek, start]);

  const view = useRef({ w: window.innerWidth, h: window.innerHeight });
  const question = useRef(asking);
  question.current = asking;
  /** Where all of it was, to tell whether it has moved. */
  const was = useRef('');
  /** Since when what was lit hasn't been there, and what to do about it. */
  const lost = useRef(0);
  const gonePage = useRef<() => void>(drop);
  /** Where the lit component is now, and the card by it. Says whether anything has moved. */
  const follow = useCallback(() => {
    const now = lit.current;
    const el = dialog.current;
    if (!el) return false;
    view.current = { w: window.innerWidth, h: window.innerHeight };
    if (!now) {
      setBox(null);
      return false;
    }
    const els = componentsOf(now.step.id, now.step.together);
    if (!els.length) {
      lost.current ||= performance.now();
      if (performance.now() - lost.current > WAIT) gonePage.current();
      return false;
    }
    lost.current = 0;
    // At the size it would be with room to spare, whatever it was last given.
    const size = sizeOf(tip.current!);
    const room = viewOf(el);
    const boxes = withOthers(now.step, els).map((all) => litBox(all, PAD));
    const id = question.current ? 'skip' : (now.step.id as StepId);
    const tall = tallIn(room, text.current);
    // For the question, they stay where they are.
    const stays = question.current ? standing.current?.x : undefined;
    const who: Standing | null = tall ? { tall, room: (on) => roomFor(id, on, tall), stand: (on, edge, aim) => standOn(id, on, edge, stays ?? aim, room, tall) } : null;
    const placed = boxes.map((all) => together(all, size, room, now.step.side, who)).find((p) => p) ?? place(litBox(els, PAD), size, room, GAP, now.step.side, who);
    now.to = placed.light;
    const t = now.glide ? now.glide.clock() : 1;
    if (t === 1) now.glide = null;
    setBox(same(now.glide ? between(now.glide.from, placed.light, t) : placed.light));
    setSpot(same(placed.spot));
    standing.current = placed.guide;
    setStands(placed.guide && same(placed.guide));
    return moved(was, placed) || t < 1;
  }, []);

  // A new step: its words are drawn, out of sight, so there's a size to make room for. Then its component is scrolled
  // into view, the light goes to it, and the card comes in.
  useLayoutEffect(() => {
    if (at === null) return;
    let stop = false;
    const { step } = steps[at]!;
    text.current = textSize();
    const els = componentsOf(step.id, step.together);
    const scroller = els[0] && scrollerOf(els[0]);
    // With the last of what's lit with it, such as the time over the button that takes it.
    const near = step.with?.length ? componentsOf(step.with.at(-1)!).filter((el) => scrollerOf(el) === scroller) : [];
    const come = async () => {
      if (scroller && els[0]) {
        const from = scroller.scrollTop;
        const size = sizeOf(tip.current!);
        const most = scroller.scrollHeight - scroller.clientHeight;
        const view = viewOf(dialog.current!);
        const tall = tallIn(view, text.current);
        const by = scrollFor(boxOf([...els, ...near]), clearOf(els[0], scroller), size, view, (tall ? roomFor(step.id as StepId, 'gap', tall) : GAP) + PAD, from, most - from);
        if (Math.abs(by) >= 1) {
          const passed = clock(scroller, GLIDE);
          for (let t = 0; t < 1; await frame()) {
            if (stop) return;
            scroller.scrollTop = from + by * (t = passed());
          }
        }
      }
      if (stop) return;
      const was = lit.current && box;
      lit.current = { step, glide: was ? { from: was, clock: clock(dialog.current!, GLIDE) } : null };
      follow();
      kept.current?.wake();
      setReady(true);
    };
    void come();
    return () => void (stop = true);
    // As each step comes. The box is where the light was as it did.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [at, visit, steps, follow]);

  const kept = useRef<ReturnType<typeof keepBy> | null>(null);
  useEffect(() => {
    const keeping = (kept.current = keepBy(follow));
    return () => keeping.stop();
  }, [follow]);
  // The question is another size than the words it's asked in place of.
  useEffect(() => kept.current?.wake(), [asking, ready]);

  // Focus goes to each step as it shows, and to the question, so a screen reader reads it and Tab goes on from there.
  const showing = ready && !closing;
  useEffect(() => {
    if (!showing) return;
    let id = 0;
    // The first one is still hidden for a frame with reduced motion, and what's hidden takes no focus.
    const read = () => {
      tip.current?.focus({ preventScroll: true });
      if (document.activeElement === dialog.current) id = requestAnimationFrame(read);
    };
    read();
    return () => cancelAnimationFrame(id);
  }, [showing, at, asking]);

  const here = at === null ? null : steps[at]!;
  // This page's steps, less any whose component isn't there.
  const inPage = steps.filter((s) => s === here || (s.page === here?.page && componentsOf(s.step.id).length));
  const step = here ? inPage.indexOf(here) + 1 : 1;
  const earlier = at !== null && steps.slice(0, at).some((s, i) => !missing.has(i) && (s.page !== here?.page || inPage.includes(s)));
  /** Gone back to, where what it asks has been done: its button goes on, and asks for nothing again. */
  const seen = at !== null && at < far.current;
  const last = at !== null && !seen && (tour.travels ? steps.slice(at + 1).every((_, i) => missing.has(at + 1 + i)) : here?.page === own && step === inPage.length);
  const [n, of] = here ? placeOf(tour, here.page) : [1, 1];
  /** The tutorial's last step, and not only its page's. */
  const ends = last && n === of && !here?.page.aside;
  const next = (point?: { x: number; y: number }) => {
    if (!ready || at === null) return;
    if (last) finish(point);
    else if (point && here!.step.acts && !seen) finish(point, at + 1);
    else void seek(at + 1, 1);
  };
  const back = () => void (ready && earlier && seek(at - 1, -1));
  const skip = () => {
    // There's no card to ask on while a page is waited for.
    if (at === null) return leave();
    if (!ready) return;
    if (ends) return finish();
    askedAt.current = performance.now();
    setAsking(true);
  };
  const leave = () => {
    if (performance.now() - askedAt.current < TOO_SOON) return;
    if (!remember(() => tourOver(tour.id, 'skipped'))) return;
    left = null;
    // Gone back to another page, they're left where they were, and not where the tour had taken them.
    const turn = ++seeking.current;
    setClosing(true);
    void (wayTo(own) === 'there' ? Promise.resolve() : lead(own, turn)).then(() => close(() => undefined));
  };
  // Round the app it goes on, as when a block that was on now ends.
  gonePage.current = () => {
    lost.current = 0;
    if (tour.travels && at !== null) void seek(at + 1, 1);
    else drop();
  };
  useEffect(() => {
    if (!led.current && at !== null && (tour.travels ? flow || (here?.page.go && nav?.tab !== here.page.go) : flow !== inFlow.current)) drop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flow, nav?.tab]);
  /** Escape and Back: to the question, and from it back to the step. */
  const away = () => {
    // There's nothing to ask about while a page is on its way, unless it's taking long enough to have a way out.
    if (at === null && !long) return;
    if (asking) setAsking(false);
    else skip();
  };
  useOver(dialog, away);
  const keys = useRef({ next, back, away, asking, last });
  keys.current = { next, back, away, asking, last };

  // Before anything under it hears them: the app's own keys, such as undo's, wait for the tour.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const now = keys.current;
      keyed.current = true;
      event.stopImmediatePropagation();
      // Held down, a key would go through the steps unread.
      if (event.repeat && ['Escape', 'Enter', 'ArrowRight', 'ArrowLeft'].includes(event.key)) return event.preventDefault();
      if (event.key === 'Escape') {
        event.preventDefault();
        now.away();
      } else if (event.metaKey || event.ctrlKey || event.altKey) return;
      else if (event.key === 'Enter' && document.activeElement === tip.current) {
        event.preventDefault();
        if (now.asking) setAsking(false);
        else now.next();
      } else if (now.asking) return;
      else if (event.key === 'ArrowRight' && !now.last) now.next();
      else if (event.key === 'ArrowLeft') now.back();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  const id = here && (asking ? 'skip' : (here.step.id as StepId));
  const ask = voice.ask[tour.id];
  const said = here && voice.steps[here.step.id as StepId];
  const plain: Words | null | undefined = said && ('title' in said ? said : said[layout]);
  const words: Words | null | undefined = asking ? ask : (plain?.kinds?.[componentsOf(here!.step.id)[0]?.dataset.tourKind ?? ''] ?? plain);
  const count = voice.count(n, of);
  const label = !last ? voice.next : ends ? voice.finish : voice.handOver;
  return (
    <dialog
      ref={dialog}
      className="tour"
      data-state={closing ? 'closing' : showing ? 'shown' : 'coming'}
      aria-label={voice.name}
      // Android's Back, which a browser may tell of only this way. Escape is a key, and never gets here.
      onCancel={(event) => {
        event.preventDefault();
        away();
      }}
      // A browser closes it whatever's said, at a second Back with nothing pressed between. The page is the person's then.
      onClose={() => {
        if (closed.current) return;
        closed.current = true;
        seeking.current++;
        // Gone back to a card, it's remembered there already, and is picked up there another time.
        const before = at === null ? returned.current : seen;
        if (remember(() => (asking || tour.travels ? tourOver(tour.id, 'skipped') : before ? (closedOn = where.current) : pageShown(tour, own.id, shown)))) left = null;
        putBack();
        onEnd();
      }}
      onPointerDownCapture={() => void (keyed.current = false)}
      // A press on what's lit is a yes, and on a page's last step it does what it would have done.
      onClick={(event) => {
        const to = lit.current?.to;
        const lights = to && event.clientX >= to.x && event.clientX <= to.x + to.w && event.clientY >= to.y && event.clientY <= to.y + to.h;
        if (lights && !asking && !tip.current?.contains(event.target as Node)) next({ x: event.clientX, y: event.clientY });
      }}
    >
      <Light box={box} />
      {words && id && (
        <div
          // Drawn afresh each step, so it comes in again and is read again.
          key={`${at}${asking}`}
          ref={tip}
          className="tour-tip"
          role="group"
          tabIndex={-1}
          aria-labelledby={ids.title}
          aria-describedby={asking ? ids.body : `${ids.body} ${ids.count}`}
          data-step={id}
          data-side={spot?.side ?? 'over'}
          data-guide={stands?.on}
          style={{ left: spot?.x ?? 0, top: spot?.y ?? 0, maxHeight: spot?.max, '--tour-arrow': `${spot?.arrow ?? 0}px` } as CSSProperties}
        >
          {!asking && (
            <span id={ids.count} className="sr">
              {count}
            </span>
          )}
          <Card
            title={words.title}
            body={words.body}
            titleId={ids.title}
            bodyId={ids.body}
            at={asking ? null : [n, of]}
            back={asking || !earlier ? null : { label: voice.back, press: back }}
            main={asking ? { label: ask.stay, press: () => setAsking(false) } : { label, press: () => next() }}
            other={asking ? { label: ask.leave, press: leave } : ends ? null : { label: voice.skip, press: skip }}
          />
        </div>
      )}
      {long && !here && (
        <div className="tour-wait">
          <span className="spinner" aria-hidden="true" />
          <Button variant="quiet" className="tour-other" type="button" onClick={leave}>
            {voice.skip}
          </Button>
        </div>
      )}
      <Mosa id={id} place={stands} phase={closing ? 'closing' : going ? 'leaving' : showing ? 'shown' : 'coming'} />
    </dialog>
  );
}

/**
 * A step beside something open that the person is using, such as a menu. Nothing's in its way: the app keeps its keys, its
 * focus and every press, and the card is clear of it. It's drawn in the dialog the menu is in, so it's in reach of a
 * screen reader there, and goes with it.
 */
function Beside(props: { run: Run; onEnd(): void; onBack(): void; onSkip(): void }) {
  const { onEnd, onBack, onSkip } = props;
  const { tour, steps, start } = props.run;
  const { page, step } = steps[start]!;
  const id = step.id as StepId;
  const { layout } = useApp();
  const layer = useRef<HTMLDivElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  const [home] = useState(() => onShow(step.id)?.closest<HTMLElement>('[role="dialog"]') ?? document.querySelector<HTMLElement>('[data-layout]'));
  const [box, setBox] = useState<Box | null>(null);
  const [spot, setSpot] = useState<Spot | null>(null);
  const [stands, setStands] = useState<Place | null>(null);
  const [gone, setGone] = useState(false);
  const [read, setRead] = useState(false);
  /** There isn't the height for it with the menu, so it's a line: its title, and Skip. */
  const [short, setShort] = useState(false);
  const view = useRef({ w: window.innerWidth, h: window.innerHeight });
  const text = useRef(textSize());
  /** Its height with its words, and as a line. */
  const high = useRef({ full: 0, least: 0 });
  const titleId = useId();
  const bodyId = useId();
  const was = useRef('');

  useEffect(() => {
    const keeping = keepBy(() => {
      const el = componentsOf(step.id)[0];
      const at = layer.current;
      if (!home?.isConnected || !at || !el) {
        keeping.stop();
        if (!home?.isConnected || !at) onEnd();
        else setGone(true);
        return false;
      }
      view.current = { w: window.innerWidth, h: window.innerHeight };
      // Where the dialog moves what's fixed with it, everything is from the layer's own corner.
      const { x: left, y: top } = at.getBoundingClientRect();
      const from = <T extends { x: number; y: number }>(p: T): T => ({ ...p, x: p.x - left, y: p.y - top });
      const list = boxOf([el]);
      // As far down as its rows go, where it has more room than they need.
      const foot = Math.max(...[...el.querySelectorAll('[role="option"]')].map((row) => row.getBoundingClientRect().bottom), list.y);
      const shown = { ...list, h: Math.min(list.h, foot - list.y) };
      const others = (step.clear ?? []).flatMap((name) => componentsOf(name));
      const size = sizeOf(tip.current!);
      const room = viewOf(at);
      const tall = tallIn(room, text.current);
      const guided = (high: number): Standing | null => (high ? { tall: high, room: (on) => roomFor(id, on, high), stand: (on, edge, aim) => standOn(id, on, edge, aim, room, high) } : null);
      let placed: { spot: Spot; guide: Place | null } | null = null;
      // Until it's been drawn as a line, that's taken to fit, and it's measured as it is.
      high.current[tip.current!.dataset.short ? 'least' : 'full'] = size.h;
      const { full, least } = high.current;
      if (layout === 'phone') {
        // All of it's always on screen, above the keyboard if that's up: under the last row, with Mosa if there's the
        // height, at the foot of the screen with the rows scrolling over it, or where that would leave too few of them,
        // over the menu's own title.
        const seen = window.visualViewport;
        const floor = Math.min(room.h - room.bottom, seen ? seen.offsetTop + seen.height - room.top : Infinity);
        const under = (g: Standing | null) => foot + el.scrollTop + (g ? g.room('gap') : 8);
        const ways: [Standing | null, number][] = [...(tall ? [guided(tall), guided(Math.min(tall, 60))] : []).map((g): [Standing | null, number] => [g, full]), [null, full], [null, least]];
        const way = ways.find(([g, h]) => under(g) + h <= floor);
        const middle = list.x + list.w / 2;
        const x = middle - size.w / 2;
        const [who, h] = way ?? [null, least];
        let y = foot + (who ? who.room('gap') : 8);
        let below = 0;
        if (!way) {
          y = floor - h;
          below = home.getBoundingClientRect().bottom - y + 8;
          if (y - 8 - list.y < MENU) [y, below] = [Math.max(room.top, Math.min(list.y, ...others.map((o) => o.getBoundingClientRect().y)) - 8 - h), 0];
        }
        const left = `${Math.ceil(below)}px`;
        if (el.style.getPropertyValue('--tour-room') !== left) el.style.setProperty('--tour-room', left);
        setShort(h < full);
        const stand = who?.stand('gap', [x + 12, x + size.w - 12], middle) ?? null;
        placed = { spot: { side: way ? 'below' : null, x, y, arrow: size.w / 2, max: h }, guide: stand === null || !who ? null : { on: 'gap', x: stand, y, tall: who.tall } };
      } else {
        const all = [list, ...others.map((other) => boxOf([other]))].reduce((a, b) => {
          const [x, y] = [Math.min(a.x, b.x), Math.min(a.y, b.y)];
          return { ...a, x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
        });
        // Clear of all of it, with Mosa or without, or else as a line. Where even that can't be, the words on the rows are enough.
        const ways: [Standing | null, number][] = [[guided(tall), full], [null, full], [null, least]];
        const way = ways.map(([g, h]) => ({ ...place(all, { ...size, h }, room, GAP, step.side, g), h })).find(({ light, spot }) => spot.side && light.h === all.h);
        setShort(!way || way.h < full);
        placed = way ?? null;
      }
      const { r } = list;
      setBox(same(from(layout === 'phone' ? { ...shown, y: shown.y, h: Math.min(shown.h + PAD, list.h), r } : litBox([el], PAD))));
      setSpot(placed && same(from(placed.spot)));
      setStands(placed?.guide ? same(from(placed.guide)) : null);
      return moved(was, { list, foot, placed });
    });
    return () => keeping.stop();
  }, [home, step, id, layout, onEnd]);
  // On a phone it has focus, not the field, whose keyboard would cover the rows. On a computer the field keeps it, or the
  // menu closes, so it's said instead, once it's there to be heard: a live region says only what comes into it.
  const up = !!box;
  useEffect(() => {
    if (!up || layout !== 'phone') return;
    let frame = 0;
    // Hidden for a frame or two as it comes, and what's hidden takes no focus.
    const take = (tries: number) => {
      if (document.activeElement instanceof HTMLInputElement || document.activeElement === tip.current || !tries) return;
      tip.current?.focus({ preventScroll: true });
      frame = requestAnimationFrame(() => take(tries - 1));
    };
    take(30);
    return () => cancelAnimationFrame(frame);
  }, [up, layout]);
  useEffect(() => {
    const later = setTimeout(() => setRead(true), 100);
    return () => clearTimeout(later);
  }, []);
  // Mosa leaves by itself, and the rest after.
  useEffect(() => {
    if (!gone) return;
    const later = setTimeout(onEnd, still() ? 0 : 300);
    return () => clearTimeout(later);
  }, [gone, onEnd]);

  const said = voice.steps[id];
  const words = 'title' in said ? said : said.phone;
  const [n, of] = placeOf(tour, page);
  if (!home) return null;
  return createPortal(
    <div ref={layer} className="tour tour-beside" data-state={gone ? 'closing' : box ? 'shown' : 'coming'}>
      {!gone && <Light box={box} />}
      <div
        ref={tip}
        className="tour-tip"
        role="group"
        tabIndex={-1}
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        data-step={id}
        data-side={spot?.side ?? 'over'}
        data-guide={stands?.on}
        data-short={short || undefined}
        style={{ left: spot?.x ?? 0, top: spot?.y ?? 0, visibility: spot ? undefined : 'hidden', '--tour-arrow': `${spot?.arrow ?? 0}px` } as CSSProperties}
        // The menu's field keeps focus, or a press here would close it.
        onMouseDown={(event) => event.preventDefault()}
        onClick={(event) => event.stopPropagation()}
      >
        <Card title={words.title} body={short ? '' : words.body} titleId={titleId} bodyId={bodyId} at={[n, of]} back={page.back ? { label: voice.back, press: onBack } : null} main={null} other={{ label: voice.skip, press: onSkip }} />
      </div>
      <div className="sr" role="status">
        {read && !gone && layout !== 'phone' ? `${words.title} ${words.body}` : ''}
      </div>
      <Mosa id={id} place={stands} phase={gone ? 'closing' : box ? 'shown' : 'coming'} />
    </div>,
    home,
  );
}

/** The app dimmed, but for a hole over the lit part. */
const Light = ({ box }: { box: Box | null }) =>
  box ? <div className="tour-light" style={{ left: box.x, top: box.y, width: box.w, height: box.h, borderRadius: box.r }} /> : <div className="tour-dark" />;

/** The component with the others it's lit with, all of them first, then fewer. Only those that show whole count, such as a block on a calendar scrolled to it. */
const withOthers = (step: Step, els: readonly HTMLElement[]): HTMLElement[][] =>
  (step.with ?? []).map((_, i) => step.with!.slice(i).map((name) => componentsOf(name).filter(showsWhole))).flatMap((others) => (others.every((o) => o.length) ? [[...els, ...others.flat()]] : []));

/** One light over them all, where it's no more than a part of the window and the card still has room beside it. */
function together(box: Box, size: Size, room: View, side?: Step['side'], guide?: Standing | null) {
  if (box.w * box.h > (room.w * room.h) / 3) return null;
  const placed = place(box, size, room, GAP, side, guide);
  return placed.light.h === box.h && placed.spot.side ? placed : null;
}

/** The card's size with nothing cut off, whatever height it's held to now. */
function sizeOf(el: HTMLElement): Size {
  const held = el.style.maxHeight;
  el.style.maxHeight = 'none';
  const full = el.offsetHeight;
  el.style.maxHeight = held;
  const words = el.querySelector<HTMLElement>('.tour-words');
  const line = words ? parseFloat(getComputedStyle(words.querySelector('p')!).lineHeight) || 0 : 0;
  return { w: el.offsetWidth, h: full, least: (words ? full - words.scrollHeight : 0) + LINES * line };
}

const between = (a: Box, b: Box, t: number): Box => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, w: a.w + (b.w - a.w) * t, h: a.h + (b.h - a.h) * t, r: a.r + (b.r - a.r) * t });

/** Whether what's measured is other than it was last time, to half a pixel. */
function moved(was: { current: string }, now: unknown): boolean {
  const is = JSON.stringify(now, (_, v: unknown) => (typeof v === 'number' ? Math.round(v * 2) / 2 : v));
  if (is === was.current) return false;
  was.current = is;
  return true;
}

/** Keeps the state it has when nothing moved, so a still page draws nothing again. */
const same =
  <T extends object>(next: T) =>
  (was: T | null): T =>
    was && (Object.keys(next) as (keyof T)[]).every((k) => (typeof next[k] === 'number' ? Math.abs((next[k] as number) - (was[k] as number)) < 0.5 : next[k] === was[k])) ? was : next;
