import type { PointerEvent as ReactPointerEvent } from 'react';

/** How long after the release its click is waited for. iOS sends that on its own, a moment later. */
const CLICK_MS = 100;

/**
 * A press on something still sliding in holds it where it is until the press is done, so it ends on what it began on. A
 * sheet carried on under the finger, and the click went to whatever had come there, or to nothing.
 */
export function holdStill(event: ReactPointerEvent, sliding: Iterable<Element>): void {
  const slides = [...sliding].flatMap((e) => e.getAnimations?.() ?? []).filter((a) => a.playState === 'running');
  if (!slides.length) return;
  for (const slide of slides) slide.pause();
  const { pointerId } = event;
  let wait: ReturnType<typeof setTimeout> | undefined;
  const goOn = () => {
    clearTimeout(wait);
    window.removeEventListener('pointerup', up, true);
    window.removeEventListener('pointercancel', up, true);
    window.removeEventListener('click', goOn, true);
    // One taken over meanwhile, as by another change of screen, isn't there to play.
    for (const slide of slides) if (slide.playState === 'paused') slide.play();
  };
  const up = (e: PointerEvent) => {
    if (e.pointerId !== pointerId) return;
    if (e.type === 'pointercancel') goOn();
    else wait = setTimeout(goOn, CLICK_MS);
  };
  window.addEventListener('pointerup', up, true);
  window.addEventListener('pointercancel', up, true);
  window.addEventListener('click', goOn, true);
}
