// The app's own links, in one table: the widgets' and the Capture control's, and where each notification's tap goes. They
// carry ids, never titles. appLinks.test.ts fails a link in the Swift code, or a kind of notification, the app doesn't
// read. The sign-in callback has its own path (auth.ts).

import type { ReminderKind } from './types';

export type AppLink =
  | { screen: 'today'; block?: string }
  | { screen: 'inbox' }
  | { screen: 'week' }
  /** Plan the week. */
  | { screen: 'plan' }
  /** Settings at Account, starting sign-in: a signed-out widget's Sign in. */
  | { screen: 'settings'; section: 'account' }
  | { screen: 'capture' };

const ID = /^[A-Za-z0-9_:.-]{1,200}$/;

/** Each screen a link can name, and the one thing its link may carry. Without one it needs, a link opens nothing. */
const LINKS: Record<AppLink['screen'], { carries?: string; like?: RegExp; needed?: boolean }> = {
  today: { carries: 'block', like: ID },
  inbox: {},
  week: {},
  plan: {},
  settings: { carries: 'section', like: /^account$/, needed: true },
  capture: {},
};

/** What a multiscale:// link opens, or null for anything else, which is left to whoever else listens. */
export function parseAppLink(url: string): AppLink | null {
  const [, screen, query] = /^multiscale:\/\/([a-z]+)\/?(?:\?(.*))?$/.exec(url) ?? [];
  // Own keys only, so a link named like one of an object's own, such as constructor, is nothing.
  if (!screen || !Object.hasOwn(LINKS, screen)) return null;
  const { carries, like, needed } = LINKS[screen as AppLink['screen']];
  const value = carries ? new URLSearchParams(query ?? '').get(carries) : null;
  if (carries && value && like!.test(value)) return { screen, [carries]: value } as AppLink;
  return needed ? null : ({ screen } as AppLink);
}

export function appLinkUrl(link: AppLink): string {
  const { carries } = LINKS[link.screen];
  const value = carries ? (link as unknown as Record<string, string | undefined>)[carries] : undefined;
  return `multiscale://${link.screen}${value ? `?${carries}=${encodeURIComponent(value)}` : ''}`;
}

/** What a tap on each kind of notification opens, given its block. Its buttons answer it instead (ui/app/reminders.ts). */
export const NOTIFICATION_LINKS: Record<ReminderKind, (block: string) => AppLink> = {
  // A heads-up asks nothing, so its block comes into view.
  before_start: (block) => ({ screen: 'today', block }),
  before_end: (block) => ({ screen: 'today', block }),
  // Today asks these questions itself.
  block_start: () => ({ screen: 'today' }),
  check_in: () => ({ screen: 'today' }),
  still_paused: () => ({ screen: 'today' }),
  block_end: () => ({ screen: 'today' }),
  planning_unscheduled: () => ({ screen: 'today' }),
};
