// The layer stack (docs/design.md): while a sheet or dialog is open, everything beside it is inert, so neither a
// screen reader nor Tab nor a pointer reaches the page behind. VoiceOver doesn't reliably keep to aria-modal, so it isn't
// used. Opening, a layer walks up from itself to the layout root and sets inert on each sibling along the way, sparing
// its own scrim and the live regions (data-live) such as the toast's, and records what it set. A layer opened later,
// such as a menu portalled into the root, is a new sibling outside that set, so it stays live and takes its own. Closing,
// a layer lifts only what it set, so closing a sheet over a sheet leaves the lower one's set in place. data-layer records
// the order layers opened in, and every lookup of the top layer takes the newest. It's drawn over the ones before it too,
// its scrim between them: where each sits in the page doesn't say, as a task's popup comes before the sheets it opens over.

let opened = 0;

/** Marks `el` as the newest layer and makes the rest of the screen inert. Returns what lifts exactly what it set. */
export function openLayer(el: HTMLElement): () => void {
  const raised = raise(el);
  el.dataset.layer = String(++opened);
  const root = el.closest('[data-layout]') ?? document.querySelector('[data-layout]') ?? document.body;
  const set: Element[] = [];
  let node: Element = el;
  // Live itself, even where a layer that reopened first, as two sheets come back with their pane, took it for the page.
  for (const mine of [el, el.previousElementSibling]) if (mine && (mine === el || mine.matches('.scrim'))) mine.removeAttribute('inert');
  while (node !== root && node.parentElement && node !== document.body) {
    for (const sibling of node.parentElement.children) {
      if (sibling === node || sibling.hasAttribute('inert') || spared(sibling, el)) continue;
      sibling.setAttribute('inert', '');
      set.push(sibling);
    }
    node = node.parentElement;
    if (node !== root) node.removeAttribute('inert');
  }
  changed();
  return () => {
    for (const element of set) element.removeAttribute('inert');
    for (const element of raised) element.style.removeProperty('z-index');
    delete el.dataset.layer;
    changed();
  };
}

const watchers = new Set<() => void>();
const changed = () => watchers.forEach((watcher) => watcher());

/** Calls back as a layer opens or closes. Returns what stops it. */
export function watchLayers(watcher: () => void): () => void {
  watchers.add(watcher);
  return () => void watchers.delete(watcher);
}

/** Draws a layer, and its scrim under it, over every open one it isn't inside, where its own place wouldn't. */
function raise(el: HTMLElement): HTMLElement[] {
  const z = (e: Element) => Number(getComputedStyle(e).zIndex) || 0;
  const below = [...document.querySelectorAll<HTMLElement>('[data-layer]')].filter((e) => e !== el && !e.contains(el) && !el.contains(e));
  const top = Math.max(0, ...below.map(z));
  const before = el.previousElementSibling;
  const scrim = before instanceof HTMLElement && before.matches('.scrim') ? before : null;
  if (!below.length || !scrim || z(scrim) > top) return [];
  scrim.style.zIndex = String(top + 1);
  el.style.zIndex = String(top + 2);
  return [scrim, el];
}

/** A layer's own scrim, a live region, and what draws nothing. */
function spared(sibling: Element, layer: Element): boolean {
  if (sibling.hasAttribute('data-live') || sibling.matches('script, style, template')) return true;
  return sibling.matches('.scrim') && (sibling.nextElementSibling === layer || sibling.nextElementSibling?.contains(layer) === true);
}

/** The newest open layer, if any. */
export function topLayer(): HTMLElement | null {
  let top: HTMLElement | null = null;
  for (const el of document.querySelectorAll<HTMLElement>('[data-layer]')) if (!top || Number(el.dataset.layer) > Number(top.dataset.layer)) top = el;
  return top;
}

/** Whether a key event belongs to `el`: no layer drawn inside it holds the event's target. */
export function ownsKey(el: HTMLElement, event: Event): boolean {
  const inner = (event.target as Element | null)?.closest?.('[data-layer]');
  return !inner || inner === el || !el.contains(inner);
}
