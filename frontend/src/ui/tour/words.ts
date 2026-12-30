// Everything the tour says. A coach talking to one person: warm, in whole sentences, with the reason along with the step.
// Mosa never speaks, and none of it is about her. A blank line starts a paragraph.

import type { Layout } from '../app/registry';
import type { StepId, TourId } from './tours';

export interface Words {
  title: string;
  body: string;
  /** What's said on the rows of a menu, by row (menu.ts). */
  rows?: Record<string, string>;
  /** Said instead where the part is for another kind of thing, by its data-tour-kind. */
  kinds?: Record<string, { title: string; body: string }>;
}

interface Voice {
  /** Goes on to the next step. */
  next: string;
  /** A page's last step, which leaves the person to do the page. */
  handOver: string;
  /** The last step of a tutorial. */
  finish: string;
  skip: string;
  /** What Skip asks, for each tutorial. */
  ask: Record<TourId, Words & { stay: string; leave: string }>;
  /** In Settings: a row for each tutorial, to see it again. */
  settings: { heading: string; again: string } & Record<TourId, string>;
  /** What a screen reader calls the whole of it. */
  name: string;
  /** Which of its pages the person is on, which a screen reader hears after each step. */
  count(at: number, of: number): string;
  /** The same on both, or its own on each, as where a phone is tapped and a computer clicked. */
  steps: Record<StepId, Words | Record<Layout, Words>>;
}

export const voice: Voice = {
  next: 'Next',
  handOver: 'Go ahead',
  finish: "That's it",
  skip: 'Skip tutorial',
  ask: {
    'first-week': { title: 'Are you sure?', body: "You won't see the rest of the tips for planning your week.", stay: 'Keep going', leave: 'Skip it' },
    around: { title: 'Are you sure?', body: "You won't see the rest of the tips for getting around the app.", stay: 'Keep going', leave: 'Skip it' },
    'first-stretch': { title: 'Are you sure?', body: "You won't see the rest of the tips for planning a stretch.", stay: 'Keep going', leave: 'Skip it' },
  },
  settings: { heading: 'Tutorials', 'first-week': 'Your first week', around: 'Around the app', 'first-stretch': 'Your first stretch', again: 'Show again' },
  name: 'Tutorial',
  count: (page, pages) => `${page} of ${pages}`,
  steps: {
    'hours-calendar': { title: 'Sync your calendar', body: 'Connect Google Calendar to plan around your schedule.' },
    'hours-free': { title: 'Make sure to rest!', body: 'Nobody should be productive all the time! Reserve some time to relax.' },
    'mind-add': { title: 'What have you been meaning to do?', body: 'Type a few things. Then press Start planning.' },

    'week-steps': {
      phone: { title: "Great job! Now let's plan.", body: 'Organize your thoughts to make it as easy as possible to achieve your goals.' },
      desktop: { title: "Great job! Now let's plan.", body: 'Organize your thoughts to make it as easy as possible to achieve your goals.' },
    },
    'inbox-process': { title: 'Pick a home for each thought', body: 'Process asks where each thing belongs, one at a time.' },

    'process-time': { title: 'How long do you think this will take?', body: "If this is a single task, try to estimate how long you need for it. When in doubt, give yourself more time than you need.\n\nIf it's a big project or an idea, leave it blank." },
    'process-where': { title: "Now let's pick where it goes", body: '' },
    // Said on the menu's own rows, in its order. With no project yet, nothing says 'have'.
    'process-kinds': {
      title: 'What kind of thing is it?',
      body: 'You can always move it later!',
      rows: {
        one: 'a single task',
        have: 'one step in this project',
        backlog: 'a someday task for one of your goals',
        note: 'nothing to do, worth keeping',
        project: 'several steps, like a trip',
        practice: 'a habit you do regularly',
        goal: 'something big to work toward',
      },
    },
    'process-week': { title: 'Are we doing this right away?', body: 'Press "This week" to put it in the current plan.\n\nIf you\'re not sure, don\'t worry: we\'ll pick tasks for the week in the next step.' },

    'pick-list': { title: 'What do you want to get done this week?', body: 'Add tasks to the plan.' },
    'week-room': { title: 'Keep track of how much time you have left', body: 'As you pick tasks, the ring fills up. Try to leave some buffer! Even the best plans need some wiggle room.' },
    'week-fit': { title: "You've run out of hours", body: 'Take a task out, then look again.' },

    'schedule-block': { title: 'Schedule the tasks you picked, one by one', body: 'Pick a time that makes sense by dragging it. You can always move it later.' },
    'schedule-other': { title: 'Or do it whenever you have time', body: "Tasks on the calendar are more likely to get done, but sometimes it doesn't make sense to schedule. Leave unscheduled to keep it in your to-do list for the week." },
    'schedule-remove': {
      title: 'Changed your mind?',
      body: "That's okay! Take it out of this week, and it stays in its project or One offs for another time.",
      kinds: { practice: { title: 'Not this week?', body: "That's okay! Skip it this once, and it comes back next week." } },
    },
    'schedule-place': { title: 'Does this time work?', body: 'Once you have a time you like, place it. You can always adjust later.' },

    'review-unscheduled': { title: "Everything you didn't place becomes a to-do list", body: 'You can always decide later to schedule them or assign them to a day.' },
    'review-week': {
      phone: { title: 'Do your days look balanced?', body: 'The best plans spread the load evenly, and leave some buffer for when things slip.' },
      desktop: { title: 'Do your days look balanced?', body: 'The best plans spread the load evenly, and leave some buffer for when things slip.' },
    },

    'today-now': {
      phone: { title: 'Time to get things done!', body: 'Now all you have to do is stick to your plan. Tap your first task if you want to start early!' },
      desktop: { title: 'Time to get things done!', body: 'Now all you have to do is stick to your plan. Click your first task if you want to start early!' },
    },
    capture: {
      phone: { title: 'Capture all your thoughts', body: "Have an idea? Press + and write it down. You'll figure out what to do with it later." },
      desktop: { title: 'Capture all your thoughts', body: "Have an idea? Press + and write it down. You'll figure out what to do with it later." },
    },
    'inbox-list': { title: 'All your ideas land in the inbox', body: 'Process them any time you want, or once a week when you plan.' },
    'plan-cards': {
      phone: { title: 'Look beyond the week', body: 'Set your longer term goals and work backwards to achieving them. Plans are once per quarter by default.' },
      desktop: { title: 'Look beyond the week', body: 'Set your longer term goals and work backwards to achieving them. Plans are once per quarter by default.' },
    },
    'oneoffs-list': {
      phone: { title: 'One offs', body: 'These are tasks without a project, think of it as a to-do list.' },
      desktop: { title: 'One offs', body: 'These are tasks without a project, think of it as a to-do list.' },
    },
    'more-search': {
      phone: { title: 'Explore the rest of the app', body: "Notes, Analytics and Settings are in More.\n\nDon't know where you put something? Just type it in Search." },
      desktop: { title: 'Explore the rest of the app', body: "Don't know where you put something? Just type it in Search." },
    },

    'stretch-dates': { title: 'One plan for these weeks', body: "It's called a stretch. Press Change for other dates." },
    'stretch-goals': { title: 'Check your goals first', body: "Put aside any you won't get to." },

    'stretch-practices': { title: 'How often, and for how long?', body: 'A practice takes this time every week, before any project.' },
    'stretch-fit': { title: 'Is this more than you usually do?', body: 'If so, take something out.' },

    'stretch-project': { title: 'Look where it ends', body: 'Is that enough time to get it done?' },
    'stretch-milestone': { title: 'What could you get done first?', body: 'A draft, maybe. Add it as a milestone.' },

    'stretch-finish': { title: "You'll find it on Plan", body: 'Go straight on to this week, or stop for today.' },
  },
};
