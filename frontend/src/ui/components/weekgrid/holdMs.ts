// On its own, so the end-to-end tests can read it without loading the calendar's code.

/**
 * A block or card lifts to drag once a finger has held it this long, so a tap opens it and a swipe still scrolls. Every
 * hold to drag uses it, and a mouse held still on empty time drafts after it too.
 */
export const HOLD_MS = 400;

/**
 * A mouse needs no hold: a block or card it presses moves with it once it has moved this far, past the wobble of a
 * trackpad click, which can reach 8px, so a click still opens it.
 */
export const GRAB_PX = 10;
