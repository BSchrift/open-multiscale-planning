// The three tutorials: the first week, around the app, and the first stretch. To say something of another part of the app,
// put a data-tour name on it, or for one of the shell's own buttons its selector in find.ts, add a step here, and its words
// in words.ts.

import type { Tour } from './types';

/** From setup to a finished first week. Each page is shown, then left to the person. */
const firstWeek = {
  id: 'first-week',
  pages: [
    // What's spoken for already comes before anything is planned, or Does it fit? is wrong. The calendar's question isn't there when it's connected, or signed out.
    // A press on the hours would change one of them, with nothing said and no Undo.
    { id: 'hours', in: 'setup', setup: true, at: 'hours-free', steps: [{ id: 'hours-calendar' }, { id: 'hours-free', looks: 'always' }] },
    { id: 'mind', in: 'setup', setup: true, steps: [{ id: 'mind-add' }] },
    { id: 'inbox', in: 'planning', steps: [{ id: 'week-steps' }, { id: 'inbox-process', opens: true }] },
    { id: 'process', in: 'planning', on: 'inbox', over: 'process', steps: [{ id: 'process-time' }, { id: 'process-where', press: true }] },
    // The kinds of home are the app's one new idea, and they're read best on the rows that make them.
    { id: 'kinds', part: true, beside: true, back: 'process-where', steps: [{ id: 'process-kinds', clear: ['process-search'] }] },
    { id: 'soon', in: 'planning', on: 'inbox', over: 'process', part: true, needs: 'kinds', steps: [{ id: 'process-week', side: 'above' }] },
    // It's the next step the one before speaks of, for somebody whose first things each had a day, with no week to choose.
    { id: 'pick', in: 'planning', instead: ['soon'], steps: [{ id: 'pick-list' }] },
    // As the first task goes into the week, or at once where there's one already.
    { id: 'room', in: 'planning', on: 'pick', part: true, needs: 'pick', steps: [{ id: 'week-room', opens: true }] },
    // Only once more is picked than there are hours for, which a first week may never be.
    { id: 'fit', in: 'planning', on: 'pick', aside: true, instead: ['room'], steps: [{ id: 'week-fit', opens: true }] },
    {
      id: 'schedule',
      in: 'planning',
      steps: [
        { id: 'schedule-block' },
        { id: 'schedule-other', acts: true },
        { id: 'schedule-remove', acts: true },
        { id: 'schedule-place', with: ['schedule-block', 'schedule-time'] },
      ],
    },
    { id: 'review', in: 'planning', at: 'review-week', steps: [{ id: 'review-unscheduled' }, { id: 'review-week' }] },
  ],
} as const satisfies Tour;

/** Once a week is planned: the app itself, briefly, a screen at a time. */
const around = {
  id: 'around',
  after: 'first-week',
  travels: 'today',
  pages: [
    { id: 'today', at: 'today-day', unless: 'plan-week', asked: 'today-page', go: 'today', steps: [{ id: 'today-now' }, { id: 'capture' }] },
    { id: 'inbox', go: 'inbox', steps: [{ id: 'inbox-list', together: true }] },
    { id: 'plan', go: 'plan', steps: [{ id: 'plan-cards', together: true }] },
    { id: 'oneoffs', go: 'oneoffs', steps: [{ id: 'oneoffs-list' }] },
    { id: 'more', steps: [{ id: 'more-search', together: true }] },
  ],
} as const satisfies Tour;

/** The first time a stretch is planned. Each step of it is shown, then left to the person. */
const firstStretch = {
  id: 'first-stretch',
  after: 'first-week',
  pages: [
    { id: 'goals', in: 'plan', steps: [{ id: 'stretch-dates', together: true }, { id: 'stretch-goals' }] },
    { id: 'practices', in: 'plan', steps: [{ id: 'stretch-practices', together: true }, { id: 'stretch-fit' }] },
    { id: 'projects', in: 'plan', steps: [{ id: 'stretch-project' }, { id: 'stretch-milestone', opens: true }] },
    // Somebody having another look isn't done with a stretch.
    { id: 'finish', in: 'plan', steps: [{ id: 'stretch-finish', together: true, looks: 'again' }] },
  ],
} as const satisfies Tour;

const ALL = [firstWeek, around, firstStretch] as const;
export type TourId = (typeof ALL)[number]['id'];
export type StepId = (typeof ALL)[number]['pages'][number]['steps'][number]['id'];
export const TOURS: readonly (Tour & { id: TourId })[] = ALL;
