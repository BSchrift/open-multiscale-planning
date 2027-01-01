// Keeps something drawn by a part of the page that can move at any time. It's measured every frame only while something
// moves. Once all's still it's measured again as the page scrolls, changes size or changes, and a few times a second for
// whatever says nothing as it moves, so a card left up all day costs next to nothing.

/** How long after the last movement it's still measured every frame, in ms, and how often once it's still. */
const STILL = 300;
const GLANCE = 250;
const SHOWS = ['style', 'class', 'hidden', 'inert', 'aria-hidden', 'data-tour'];

/** `measure` says whether anything has moved. `wake` is for what moves it from inside the tour, whose own changes aren't looked at. */
export function keepBy(measure: () => boolean): { wake(): void; stop(): void } {
  let frame = 0;
  let until = 0;
  let stopped = false;
  const each = () => {
    frame = 0;
    if (measure()) until = performance.now() + STILL;
    if (!stopped && performance.now() < until) frame = requestAnimationFrame(each);
  };
  const glance = () => {
    if (!stopped) frame ||= requestAnimationFrame(each);
  };
  const wake = () => {
    until = performance.now() + STILL;
    glance();
  };
  const changes = new MutationObserver((all) => {
    if (all.some(({ target }) => !(target as Element).closest('.tour'))) wake();
  });
  changes.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: SHOWS });
  const leaving = new AbortController();
  const on = { capture: true, passive: true, signal: leaving.signal };
  for (const type of ['scroll', 'transitionrun', 'animationstart']) document.addEventListener(type, wake, on);
  window.addEventListener('resize', wake, on);
  for (const type of ['resize', 'scroll']) window.visualViewport?.addEventListener(type, wake, on);
  const timer = setInterval(glance, GLANCE);
  wake();
  return {
    wake,
    stop() {
      stopped = true;
      cancelAnimationFrame(frame);
      clearInterval(timer);
      changes.disconnect();
      leaving.abort();
    },
  };
}
