// PROTOTYPE: Plan as cards. A page growing out of the card it was opened from and shrinking back into it. The page is
// clipped to the card's box, moved so its head lies on the card, and let out from there to its own size. What's on both
// goes from the one place to the other: the card's name becomes the page's title, and each project's bar goes to its own
// row. The rest of the page comes in as there's room for it. Going back reverses it, from wherever the page was scrolled.

const token = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const ms = (name: string) => (parseFloat(token(name)) || 0) * (/[\d.]s$/.test(token(name)) ? 1000 : 1);

/**
 * As long as Process's cards take, on a curve that starts and ends slowly: --ease covers four fifths of the way in the
 * first quarter of the time, so a card would be a whole screen before anyone saw it grow.
 */
const timing = (): KeyframeAnimationOptions => ({ duration: ms('--dur-medium') + 2 * ms('--dur-fast'), easing: 'cubic-bezier(0.4, 0, 0.1, 1)', fill: 'both' });

const inset = (t: number, r: number, b: number, l: number, round: string) => `inset(${t}px ${r}px ${b}px ${l}px round ${round})`;

/** Frames from the card to the page, or with `back` the same the other way. */
const way = (frames: Keyframe[], back: boolean): Keyframe[] => (back ? frames.map((f) => ({ ...f, offset: 1 - (f.offset as number) })).reverse() : frames);

const fontSize = (el: HTMLElement) => parseFloat(getComputedStyle(el).fontSize) || 1;

/** A still copy of an element, laid over the page at a place on it. */
function lay(over: HTMLElement, el: HTMLElement, at: { left: number; top: number; width: number; height: number }): HTMLElement {
  const copy = el.cloneNode(true) as HTMLElement;
  for (const named of [copy, ...copy.querySelectorAll('[id]')]) named.removeAttribute('id');
  Object.assign(copy.style, { position: 'absolute', inset: `${at.top}px auto auto ${at.left}px`, width: `${at.width}px`, height: `${at.height}px`, margin: '0' });
  over.append(copy);
  return copy;
}

/** Where the page lies as the card, and everything that goes between them. Returns the page's own frame as the card. */
function morph(page: HTMLElement, card: HTMLElement, back: boolean): { box: Keyframe; done(): void } {
  const [p, c] = [page.getBoundingClientRect(), card.getBoundingClientRect()];
  const head = page.querySelector<HTMLElement>('[data-grown]') ?? page;
  const top = head.getBoundingClientRect().top - p.top;
  const box: Keyframe = {
    clipPath: inset(top, Math.max(0, p.right - c.right), Math.max(0, p.height - top - c.height), Math.max(0, c.left - p.left), getComputedStyle(card).borderTopLeftRadius || '0px'),
    transform: `translateY(${c.top - p.top - top}px)`,
  };
  const how = timing();
  const over = document.createElement('div');
  Object.assign(over.style, { position: 'absolute', inset: '0', zIndex: '3', pointerEvents: 'none' });
  over.setAttribute('aria-hidden', 'true');
  over.inert = true;
  const hidden: HTMLElement[] = [];
  /** From a place on the card to one on the page, in the page's own measure. */
  const fly = (from: DOMRect, el: HTMLElement, scale: [number, number], nudge = 0) => {
    const r = el.getBoundingClientRect();
    const copy = lay(over, el, { left: r.left - p.left, top: r.top - p.top, width: r.width, height: r.height });
    const start = `translate(${from.left - r.left}px, ${from.top - c.top + top - (r.top - p.top) + nudge}px) scale(${scale[0]}, ${scale[1]})`;
    copy.style.transformOrigin = '0 0';
    copy.animate(way([{ transform: start, offset: 0 }, { transform: 'none', offset: 1 }], back), how);
    hidden.push(el);
  };
  // What the card says besides goes first.
  const face = card.querySelector<HTMLElement>('.pcopen');
  if (face) {
    const f = face.getBoundingClientRect();
    const copy = lay(over, face, { left: f.left - p.left, top: f.top - c.top + top, width: f.width, height: f.height });
    copy.style.background = 'transparent';
    for (const el of copy.querySelectorAll<HTMLElement>('[data-bar], [data-name]')) el.style.visibility = 'hidden';
    copy.animate(way([{ opacity: 1, offset: 0 }, { opacity: 0, offset: 0.35 }, { opacity: 0, offset: 1 }], back), how);
  }
  for (const el of page.querySelectorAll<HTMLElement>('[data-bar]')) {
    const from = card.querySelector(`[data-bar="${CSS.escape(el.dataset.bar!)}"]`)?.getBoundingClientRect();
    const to = el.getBoundingClientRect();
    if (from?.width && to.width) fly(from, el, [from.width / to.width, from.height / to.height]);
  }
  const come = [{ opacity: 0, offset: 0 }, { opacity: 0, offset: 0.25 }, { opacity: 1, offset: 0.8 }, { opacity: 1, offset: 1 }];
  // The milestones on each row stand over its bar as it arrives, as they do once it has.
  for (const row of new Set(hidden.map((el) => el.closest<HTMLElement>('.pcchart')))) {
    if (!row) continue;
    const r = row.getBoundingClientRect();
    const copy = lay(over, row, { left: r.left - p.left, top: r.top - p.top, width: r.width, height: r.height });
    for (const el of copy.querySelectorAll<HTMLElement>('[data-bar]')) el.style.visibility = 'hidden';
    copy.animate(way(come, back), how);
  }
  const [title, name] = [head.querySelector<HTMLElement>('h1, h2'), card.querySelector<HTMLElement>('[data-name]')];
  // Beside the card rather than over it, as on desktop, the title comes in with the rest: the card keeps its name.
  if (title && name && name.getBoundingClientRect().left >= p.left) {
    const scale = fontSize(name) / fontSize(title);
    const [n, t] = [name.getBoundingClientRect(), title.getBoundingClientRect()];
    fly(n, title, [scale, scale], (n.height - t.height * scale) / 2);
  }
  const rest = [...page.children].map((el) => el.animate(way(come, back), how));
  page.append(over);
  // Seen through rather than hidden, since the title keeps the focus it takes as the page opens.
  for (const el of hidden) el.style.opacity = '0';
  return {
    box,
    done: () => {
      over.remove();
      for (const el of hidden) el.style.opacity = '';
      for (const a of rest) a.cancel();
    },
  };
}

export function growFrom(page: HTMLElement, card: HTMLElement | null): Animation | null {
  if (!card || typeof page.animate !== 'function') return null;
  const { box, done } = morph(page, card, false);
  const grown = page.animate([box, { clipPath: inset(0, 0, 0, 0, '0px'), transform: 'none' }], { ...timing(), fill: 'none' });
  void grown.finished.catch(() => {}).then(done);
  return grown;
}

/** A still copy of the page, drawn whole rather than scrolled, so its head can come back into sight as it shrinks. */
export function shrinkInto(copy: HTMLElement, card: HTMLElement | null): Animation | null {
  if (!card || typeof copy.animate !== 'function') return null;
  const [height, scrolled] = [copy.getBoundingClientRect().height, Number(copy.dataset.scrolled) || 0];
  Object.assign(copy.style, { bottom: 'auto', height: 'auto', minHeight: `${height}px`, overflow: 'visible' });
  const { box } = morph(copy, card, true);
  const whole = copy.getBoundingClientRect().height;
  return copy.animate([{ clipPath: inset(scrolled, 0, Math.max(0, whole - scrolled - height), 0, '0px'), transform: `translateY(${-scrolled}px)` }, box], timing());
}
