// The guided tour's parts. A tour is data (tours.ts): pages of the app, each with a few steps, and a step lights one part of
// its page and says what it's for (words.ts).

import type { AreaId, TabId } from '../app/registry';
import type { StepId } from './tours';

/** One part of a page to light. */
export interface Step {
  /** Also the name of the part, which carries it as data-tour. */
  id: string;
  /** Light every part with the name as one, such as a row's two buttons. Otherwise the first in sight. */
  together?: boolean;
  /** Other data-tour names to have in the same light, where one light can hold them. The first goes first if it can't, and the last is scrolled to with it. */
  with?: readonly string[];
  /** The side of the part to try first for the card. */
  side?: Side;
  /** Handing over presses it too: its button is the press the words ask for. */
  press?: boolean;
  /** Its part is one button that only opens something, so focus can be left on it: a key pressed once too often changes nothing. */
  opens?: boolean;
  /**
   * Its part is only to be looked at, always or when it's shown again: a press on it goes on, and isn't meant for what's
   * under it.
   */
  looks?: 'always' | 'again';
  /** A press on what's lit does what it does, and the steps after it come once that's over. */
  acts?: boolean;
  /** Other data-tour names the card keeps off, though they aren't lit. */
  clear?: readonly string[];
}

export interface Page {
  id: string;
  /** The data-tour name whose part says the page is on show. Its first step's, unless given. */
  at?: string;
  /** What says so when the tutorial is asked for, which has nothing to wait for, `unless` included. */
  asked?: string;
  /** Only in setup, which is behind anyone who has finished it. */
  setup?: boolean;
  /** Not while this part is on the page, such as Today's card that asks to plan the week. */
  unless?: string;
  /** Shown whenever its part first comes up, if it ever does, so it isn't one of the pages counted. */
  aside?: boolean;
  /** Only once this page has been shown. */
  needs?: string;
  /** Said in place of these pages, which would say less after it. */
  instead?: readonly string[];
  /** Goes with the page before it, and is counted as one with it. */
  part?: boolean;
  /** Something open that the person is using, such as a menu. The app keeps its keys and every press, and choosing is what goes on. */
  beside?: boolean;
  /** The step that opens it, shown again if it closes with nothing chosen. */
  back?: string;
  /** The tab to go to first, in a tour that travels. */
  go?: TabId & AreaId;
  /** In one that doesn't, where it is, for going back to it and on again (ways.ts): the flow it's in, */
  in?: 'setup' | 'planning' | 'plan';
  /** the page of that, where it isn't the one of its own name, */
  on?: string;
  /** and what it has open over that. */
  over?: 'process';
  steps: readonly Step[];
}

/** Its first page begins it. Once begun, each other page takes its turn when it's first on show. */
export interface Tour {
  id: string;
  /** Only once this one has begun, finished or been skipped: someone who never saw it is past this one too. */
  after?: string;
  /** Goes from page to page by itself, and ends on this tab. Otherwise each page is handed over at its last step. */
  travels?: TabId;
  pages: readonly Page[];
}

export type Side = 'above' | 'below' | 'left' | 'right';

/** Where something is in the window, in pixels, with its corners' radius. */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
  r: number;
}

/** Where Mosa stands: in the gap, on the card under the lit part; on the lit part, under the card; or on the card, clear of it. */
export type Stands = 'gap' | 'lit' | 'card';

export interface Place {
  on: Stands;
  /** The middle of her feet, in the window. */
  x: number;
  y: number;
  /** Her height, in pixels. */
  tall: number;
}

export interface FigureProps {
  id: StepId | 'skip' | null;
  /** Null where there's no room. */
  place: Place | null;
  /** Coming while a step is looked for, and leaving before the next. */
  phase: 'coming' | 'shown' | 'leaving' | 'closing';
}
