/** How long after the finger lifts a mousemove is still that tap's, and a click of WebKit's own may yet come. */
const TAP_MS = 1000;

/** Whether this is WebKit on an iPhone or iPad, the only browsers that know this property. */
export const dropsPresses = () => !!window.CSS?.supports?.('-webkit-touch-callout', 'none');

/**
 * Makes the click of a tap that WebKit drops. On an iPhone, a button or link newly drawn anywhere on the page while a tap
 * is under way makes WebKit take the tap as a mouse passing over, whatever was tapped: it sends the mousemove a tap
 * begins with, then no mousedown and no click. So Cancel on Capture did nothing as Today filled in behind it. Inert, or
 * taking no pointer, what's drawn still does it.
 *
 * Only a tap gets that mousemove, not a press that's held, scrolls or stops a scroll, so those stay as they are. What was
 * missed is known a frame later, since WebKit sends the mousedown along with the mousemove. Not from a timer, which
 * WebKit would hold the click back for.
 *
 * Returns what stops it.
 */
export function keepPresses(): () => void {
  let down: EventTarget | null = null;
  let upAt = -Infinity;
  let madeAt = -Infinity;
  const heard = (event: Event) => {
    const now = performance.now();
    if (event.type === 'pointerdown') {
      const { isPrimary, pointerType } = event as PointerEvent;
      down = isPrimary && pointerType === 'touch' ? event.target : null;
      upAt = madeAt = -Infinity;
    } else if (event.type === 'pointerup') upAt = now;
    else if (event.type === 'mousemove') {
      const pressed = down;
      if (!(pressed instanceof Element) || event.target !== pressed || now - upAt > TAP_MS) return;
      const { clientX, clientY } = event as MouseEvent;
      requestAnimationFrame(() => {
        if (down !== pressed || !pressed.isConnected) return;
        down = null;
        madeAt = performance.now();
        if (pressed.matches('input, textarea')) (pressed as HTMLElement).focus();
        pressed.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1, clientX, clientY }));
      });
    } else {
      down = null;
      if (event.type !== 'click' || !event.isTrusted || now - madeAt > TAP_MS) return;
      event.stopImmediatePropagation();
      event.preventDefault();
    }
  };
  const types = ['pointerdown', 'pointerup', 'pointercancel', 'mousemove', 'mousedown', 'click'];
  for (const type of types) window.addEventListener(type, heard, true);
  return () => {
    for (const type of types) window.removeEventListener(type, heard, true);
  };
}
