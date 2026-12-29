// A menu of what can be done to one thing, as a right-click opens. On desktop it hangs at the pointer in the popover
// look, capped at the window less gutters and scrolling inside, and a submenu opens beside its item; on phone it's a
// sheet of 44pt rows at the foot of the screen, named in a sheet's head, at every text size, and a submenu takes its place with Back at the top. Focus starts on the first item: the arrow keys move it, Home and End jump, Enter or Space chooses,
// Right and Left open and close a submenu, and Esc, Tab or a press outside closes it, for whoever opened it to put
// focus back. The Mac app draws the same items as macOS's own menu instead (nativeMenu), in the same place, whichever
// screen opened it and at any width. A choice with a key shows it in
// a column of keycaps, as macOS's menu shows a key equivalent; the screen handles the key itself.

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import type { NativeMenuItem, Platform } from '../../platform/types';
import { useApp } from '../app/store';
import { Button } from './ds/Button';
import { Icon } from './ds/Icon';
import type { IconName } from './ds/Icon';
import './menu.css';

export interface MenuChoice {
  id: string;
  label: string;
  icon?: IconName;
  tone?: 'ok' | 'danger';
  /** The key that does the same from the screen, as aria-keyshortcuts names it: "Alt+D", or "D" alone. */
  shortcut?: string;
  submenu?: readonly MenuEntry[];
}
export type MenuEntry = MenuChoice | 'separator';

// Short words Apple's title case keeps lower case, unless they start or end the label.
const SHORT = new Set(['a', 'an', 'and', 'as', 'at', 'but', 'by', 'for', 'from', 'in', 'into', 'nor', 'of', 'on', 'or', 'the', 'to', 'up', 'via', 'with']);

/** A glossary verb as Apple's own menus and dialogs say it: "Remove from Calendar", "Not Now", with no ellipsis. */
export function appleTitle(label: string): string {
  const words = label.replace(/…$/, '').split(' ');
  return words.map((w, i) => (i > 0 && i < words.length - 1 && SHORT.has(w.toLowerCase()) ? w.toLowerCase() : w.charAt(0).toUpperCase() + w.slice(1))).join(' ');
}

/** The same items for macOS to draw, in its title case: labels, ids and keys only. One that asks for more keeps its ellipsis. */
export function nativeMenu(entries: readonly MenuEntry[]): NativeMenuItem[] {
  const said = (label: string) => {
    const words = appleTitle(label);
    return words && label.endsWith('…') ? `${words}…` : words;
  };
  return entries.map((e) =>
    e === 'separator'
      ? { type: 'separator' }
      : e.submenu
        ? { id: e.id, label: said(e.label), submenu: nativeMenu(e.submenu) }
        : { id: e.id, label: said(e.label), ...(e.shortcut ? { shortcut: e.shortcut } : {}) },
  );
}

/** A key as its cap shows it: Option as ⌥ on a Mac, Alt+ elsewhere. */
export const keyText = (shortcut: string) => shortcut.replace('Alt+', /Mac/.test(navigator.userAgent) ? '⌥' : 'Alt+');

/** Where a menu opens from the keys: this far in from the left of what has focus, and under it. */
const KEY_INSET = 24;

/** Shift-F10 and the menu key, which open a row's menu as a right-click on it does. */
export const menuKeys = (open: (at: { x: number; y: number }, row: HTMLElement) => void) => (event: KeyboardEvent<HTMLElement>) => {
  if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return;
  event.preventDefault();
  const box = (event.target as HTMLElement).getBoundingClientRect();
  open({ x: box.left + KEY_INSET, y: box.bottom }, event.currentTarget);
};

/** Room kept between the menu and the window's edge. */
const EDGE = 8;
const BACK = 'menu:back';

interface MenuProps {
  label: string;
  entries: readonly MenuEntry[];
  at: { x: number; y: number };
  onChoose(id: string): void;
  onClose(): void;
}

export function Menu(props: MenuProps) {
  const { platform } = useApp();
  // A menu macOS won't draw, such as one with too long a name in it, is the page's own rather than none.
  const [refused, setRefused] = useState(false);
  return platform.showMenu && !refused ? <NativeMenu {...props} show={platform.showMenu} onRefused={() => setRefused(true)} /> : <PageMenu {...props} />;
}

/** macOS's own, which it draws over the window and closes itself. */
function NativeMenu(props: MenuProps & { show: NonNullable<Platform['showMenu']>; onRefused(): void }) {
  const latest = useRef(props);
  latest.current = props;
  const asked = useRef(false);
  useEffect(() => {
    // Once, though development runs an effect twice.
    if (asked.current) return;
    asked.current = true;
    const { show, entries, at } = props;
    show(nativeMenu(entries), at).then(
      (id) => (id ? latest.current.onChoose(id) : latest.current.onClose()),
      (error: unknown) => {
        console.error("macOS didn't draw a menu", error);
        latest.current.onRefused();
      },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return null;
}

function PageMenu(props: MenuProps) {
  const { label, entries, at, onChoose, onClose } = props;
  const { layout } = useApp();
  const phone = layout === 'phone';
  const main = useRef<HTMLDivElement>(null);
  const side = useRef<HTMLDivElement>(null);
  /** The item whose submenu is open, and whether focus goes into it. */
  const [open, setOpen] = useState<{ id: string; focus: boolean } | null>(null);
  const parent = open ? entries.find((e): e is MenuChoice => e !== 'separator' && e.id === open.id) : undefined;
  const [root] = useState(() => document.querySelector<HTMLElement>('[data-layout]') ?? document.body);

  const items = (panel: HTMLElement | null) => [...(panel?.querySelectorAll<HTMLElement>(':scope > [role="menuitem"]') ?? [])];
  /** Focuses the panel's first item, or the one with this id. */
  const focusIn = (panel: HTMLElement | null, id?: string) => {
    const all = items(panel);
    (id ? all.find((i) => i.dataset.id === id) : all[0])?.focus({ preventScroll: true });
  };

  // Kept inside the window: moved left or above where it would run off, and a submenu to the other side of its item.
  useLayoutEffect(() => {
    const panel = main.current;
    // On phone it's a sheet at the foot of the screen, wherever it opened.
    if (!panel || phone) return;
    const box = panel.getBoundingClientRect();
    const [w, h] = [window.innerWidth, window.innerHeight];
    panel.style.left = `${Math.max(EDGE, Math.min(at.x, w - box.width - EDGE))}px`;
    panel.style.top = `${Math.max(EDGE, at.y + box.height > h - EDGE ? Math.min(at.y, h - EDGE) - box.height : at.y)}px`;
  }, [at, open, phone]);
  useLayoutEffect(() => {
    const sub = side.current;
    const item = open && main.current?.querySelector<HTMLElement>(`[data-id="${open.id}"]`);
    if (!sub || !item || !main.current) return;
    const [m, i, s] = [main.current.getBoundingClientRect(), item.getBoundingClientRect(), sub.getBoundingClientRect()];
    sub.style.left = `${m.right + s.width > window.innerWidth - EDGE ? m.left - s.width : m.right}px`;
    sub.style.top = `${Math.max(EDGE, Math.min(i.top, window.innerHeight - s.height - EDGE))}px`;
  }, [open]);

  /** The item to take focus back to once its submenu closes. */
  const from = useRef<string | null>(null);
  useEffect(() => focusIn(main.current), []);
  useEffect(() => {
    if (open?.focus) focusIn(phone ? main.current : side.current, phone ? BACK : undefined);
    if (open || !from.current) return;
    focusIn(main.current, from.current);
    from.current = null;
  }, [open, phone]);
  // Anchored where it opened, it goes when the page under it moves. Only from the next frame: the browser reports a
  // scroll in the frame after it, so one just before it opened, such as bringing its block into view, would close it. The
  // phone's is a sheet of its own, which hangs from nothing and scrolls itself at the larger text sizes.
  useEffect(() => {
    if (phone) return;
    const away = (e: Event) => {
      if (!(e.target instanceof Node && (main.current?.contains(e.target) || side.current?.contains(e.target)))) onClose();
    };
    window.addEventListener('resize', onClose);
    const frame = requestAnimationFrame(() => document.addEventListener('scroll', away, true));
    return () => {
      window.removeEventListener('resize', onClose);
      cancelAnimationFrame(frame);
      document.removeEventListener('scroll', away, true);
    };
  }, [onClose, phone]);

  const closeSub = () => {
    from.current = open?.id ?? null;
    setOpen(null);
  };
  const choose = (e: MenuChoice) => {
    if (e.id === BACK) return closeSub();
    if (e.submenu) return setOpen({ id: e.id, focus: true });
    onChoose(e.id);
  };
  const onKey = (inSub: boolean) => (event: KeyboardEvent<HTMLDivElement>) => {
    const panel = event.currentTarget;
    const all = items(panel);
    const index = all.indexOf(document.activeElement as HTMLElement);
    const go = (i: number) => all[(i + all.length) % all.length]?.focus({ preventScroll: true });
    const current = (document.activeElement as HTMLElement | null)?.dataset.id;
    const entry = (inSub || (phone && parent) ? parent?.submenu ?? [] : entries).find((e): e is MenuChoice => e !== 'separator' && e.id === current);
    const keys: Record<string, () => void> = {
      ArrowDown: () => go(index + 1),
      ArrowUp: () => go(index < 0 ? -1 : index - 1),
      Home: () => go(0),
      End: () => go(-1),
      ArrowRight: () => entry?.submenu && setOpen({ id: entry.id, focus: true }),
      ArrowLeft: () => (inSub || (phone && parent)) && closeSub(),
      Escape: () => (open ? closeSub() : onClose()),
      Tab: onClose,
    };
    const act = keys[event.key];
    if (!act) return;
    event.preventDefault();
    event.stopPropagation();
    act();
  };

  const draw = (list: readonly MenuEntry[]) =>
    list.map((e, i) =>
      e === 'separator' ? (
        <div key={`sep${i}`} role="separator" className="sep" />
      ) : (
        <button
          key={e.id}
          type="button"
          role="menuitem"
          tabIndex={-1}
          data-id={e.id}
          className={`mi${e.tone ? ` m${e.tone}` : ''}${e.id === BACK ? ' mback' : ''}`}
          {...(e.submenu ? { 'aria-haspopup': 'menu' as const, 'aria-expanded': open?.id === e.id } : {})}
          {...(e.shortcut ? { 'aria-keyshortcuts': e.shortcut } : {})}
          onClick={() => choose(e)}
          // The item under the pointer takes focus, so the keys go on from there, and its submenu, if any, opens beside it.
          onPointerEnter={
            phone
              ? undefined
              : (event) => {
                  event.currentTarget.focus({ preventScroll: true });
                  if (list === entries) setOpen(e.submenu ? { id: e.id, focus: false } : null);
                }
          }
        >
          {!phone && e.icon && <Icon name={e.icon} size={16} />}
          <span>{e.label}</span>
          {e.submenu ? (
            <Icon name="chevron-right" size={16} className="mkey" />
          ) : !phone && e.shortcut ? (
            <kbd className="keycap mkey" aria-hidden="true">
              {keyText(e.shortcut)}
            </kbd>
          ) : (
            phone && e.icon && <Icon name={e.icon} size={20} />
          )}
        </button>
      ),
    );

  const cls = phone ? 'imenu' : 'cmenu';
  // On phone a submenu takes the menu's place, with Back to return.
  const shown = phone && parent ? [{ id: BACK, label: 'Back' }, ...(parent.submenu ?? [])] : entries;
  return createPortal(
    <>
      <div
        className="menucatch"
        aria-hidden="true"
        onPointerDown={onClose}
        onContextMenu={(e) => {
          e.preventDefault();
          onClose();
        }}
      />
      {phone ? (
        <div className={cls}>
          <div className="sheethead">
            <h2>{parent ? parent.label : label}</h2>
            <Button variant="icon" icon="close" label="Close" type="button" tabIndex={-1} onClick={onClose} />
          </div>
          <div ref={main} role="menu" aria-label={parent ? parent.label : label} onKeyDown={onKey(false)}>
            {draw(shown)}
          </div>
        </div>
      ) : (
        <div ref={main} className={cls} role="menu" aria-label={label} style={{ left: at.x, top: at.y }} onKeyDown={onKey(false)}>
          {draw(shown)}
        </div>
      )}
      {!phone && parent?.submenu && (
        <div ref={side} className={cls} role="menu" aria-label={parent.label} onKeyDown={onKey(true)}>
          {draw(parent.submenu)}
        </div>
      )}
    </>,
    root,
  );
}
