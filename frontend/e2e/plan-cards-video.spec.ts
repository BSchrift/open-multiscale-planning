import { mkdirSync, rmSync, symlinkSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { expect, test } from './platform';
import type { Locator, Page } from '@playwright/test';
import { LABEL, LONG_RECORDS, openPlan, OPTIONS, RECORDS, shown } from './plan-cards-data';

// PROTOTYPE: Plan as cards. A film of each option in use, 30 frames a second. Each frame is a screenshot at twice the
// size with every animation set to its moment, so the films are sharp and nothing is dropped however slow the machine.
// Set FILMS to the folder to write them in.
const FILMS = process.env.FILMS;
test.skip(!FILMS, 'Set FILMS to a folder');
test.use({ timezoneId: 'America/Chicago', deviceScaleFactor: 2 });

const FPS = 30;
const ease = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);

interface Dot {
  x: number;
  y: number;
  /** 0 hidden to 1 there. */
  on: number;
  /** 0 up to 1 pressed. */
  down: number;
}

class Film {
  private shots = 0;
  private frames = 0;
  private readonly dir: string;
  private dot: Dot = { x: 0, y: 0, on: 0, down: 0 };
  constructor(
    private readonly page: Page,
    private readonly name: string,
    private readonly phone: boolean,
  ) {
    this.dir = `${FILMS}/work/frames/${name}`;
    rmSync(this.dir, { recursive: true, force: true });
    mkdirSync(`${this.dir}/seq`, { recursive: true });
    if (!phone) this.dot = { x: 760, y: 640, on: 1, down: 0 };
  }

  /** Holds every animation at its start as it's made, until a frame moves it on. */
  async start() {
    await this.page.evaluate((phone) => {
      const at = new Map<Animation, number>();
      const take = (a: Animation) => {
        if (at.has(a) || a.playState === 'finished' || a.effect?.getComputedTiming().endTime === Infinity) return;
        a.pause();
        a.currentTime = 0;
        at.set(a, 0);
      };
      const all = () => document.getAnimations().forEach(take);
      const animate = Element.prototype.animate;
      Element.prototype.animate = function (...args) {
        const a = animate.apply(this, args);
        take(a);
        return a;
      };
      for (const name of ['animationstart', 'transitionrun']) document.addEventListener(name, all, true);
      const dot = document.createElement('div');
      const size = phone ? 34 : 26;
      dot.style.cssText = `position:fixed;left:0;top:0;z-index:2147483647;width:${size}px;height:${size}px;margin:${-size / 2}px 0 0 ${-size / 2}px;border-radius:50%;pointer-events:none;background:rgba(232,89,12,.45);border:2px solid rgba(255,255,255,.95);box-shadow:0 0 0 1.5px rgba(200,70,0,.9),0 2px 8px rgba(0,0,0,.3);box-sizing:border-box;opacity:0`;
      document.documentElement.append(dot);
      Object.assign(window, {
        filmStep(ms: number, d: { x: number; y: number; on: number; down: number }, scroll: { find: string; to: number } | null) {
          all();
          for (const [a, t] of at) {
            const end = Number(a.effect?.getComputedTiming().endTime ?? 0);
            if (a.playState !== 'paused') at.delete(a);
            else if (t + ms >= end) {
              a.finish();
              at.delete(a);
            } else {
              a.currentTime = t + ms;
              at.set(a, t + ms);
            }
          }
          if (scroll) document.querySelector(scroll.find)!.scrollTop = scroll.to;
          dot.style.opacity = String(d.on);
          dot.style.transform = `translate(${d.x}px,${d.y}px) scale(${1.15 - 0.35 * d.down})`;
          return at.size;
        },
      });
    }, this.phone);
  }

  /** One frame, a frame's time after the last. Returns how many animations are still under way. */
  private async frame(scroll: { find: string; to: number } | null = null): Promise<number> {
    const moving = await this.page.evaluate(
      ([ms, d, s]) => (window as unknown as { filmStep(ms: number, d: unknown, s: unknown): number }).filmStep(ms as number, d, s),
      [1000 / FPS, this.dot, scroll] as const,
    );
    await this.shoot();
    this.repeat(1);
    return moving;
  }

  private async shoot() {
    this.shots += 1;
    await this.page.screenshot({ path: `${this.dir}/${this.shots}.jpg`, type: 'jpeg', quality: 100, animations: 'allow', caret: 'initial' });
  }

  private repeat(n: number) {
    for (let i = 0; i < n; i++) symlinkSync(`${this.dir}/${this.shots}.jpg`, `${this.dir}/seq/${String(this.frames++).padStart(5, '0')}.jpg`);
  }

  /** So many milliseconds: frame by frame while anything moves, then the last one held. */
  async hold(ms: number) {
    let left = Math.round((ms / 1000) * FPS);
    while (left > 0) {
      const moving = await this.frame();
      left -= 1;
      if (!moving) break;
    }
    if (left > 0) {
      // Once more, as what an animation's end changes is drawn after it.
      await this.page.waitForTimeout(80);
      await this.frame();
      this.repeat(left - 1);
    }
  }

  private async over(ms: number, each: (t: number) => { find: string; to: number } | null | void) {
    const n = Math.round((ms / 1000) * FPS);
    for (let i = 1; i <= n; i++) {
      const scroll = each(i / n) ?? null;
      if (!this.phone) await this.page.mouse.move(this.dot.x, this.dot.y);
      await this.frame(scroll);
    }
  }

  async scroll(find: string, by: number, ms: number) {
    const from = await this.page.locator(find).evaluate((e) => e.scrollTop);
    const most = await this.page.locator(find).evaluate((e) => e.scrollHeight - e.clientHeight);
    const to = Math.max(0, Math.min(most, from + by));
    await this.over(ms, (t) => ({ find, to: from + (to - from) * ease(t) }));
  }

  /** A tap, or on desktop the pointer going there and clicking, then what it does. */
  async press(target: Locator, ms: number, at: { x?: number; y?: number } = {}) {
    const box = (await target.boundingBox())!;
    const [x, y] = [box.x + box.width * (at.x ?? 0.5), box.y + box.height * (at.y ?? 0.5)];
    if (this.phone) {
      Object.assign(this.dot, { x, y });
      await this.over(200, (t) => void (this.dot.on = t));
    } else {
      const from = { ...this.dot };
      await this.over(520, (t) => void Object.assign(this.dot, { x: from.x + (x - from.x) * ease(t), y: from.y + (y - from.y) * ease(t) }));
    }
    await this.hold(120);
    await this.over(130, (t) => void (this.dot.down = t));
    await (this.phone ? this.page.touchscreen.tap(x, y) : this.page.mouse.click(x, y));
    // What it opens is read and drawn in real time, its animations waiting at their start.
    await this.page.waitForTimeout(350);
    const fade = this.phone ? 1 : 0;
    await this.over(200, (t) => void Object.assign(this.dot, { down: 1 - t, on: 1 - t * fade }));
    await this.hold(ms);
  }

  /** On desktop, the pointer going to something and resting on it. */
  async point(target: Locator, ms: number, at: { x?: number; y?: number } = {}) {
    const box = (await target.boundingBox())!;
    const [x, y] = [box.x + box.width * (at.x ?? 0.5), box.y + box.height * (at.y ?? 0.5)];
    const from = { ...this.dot };
    await this.over(520, (t) => void Object.assign(this.dot, { x: from.x + (x - from.x) * ease(t), y: from.y + (y - from.y) * ease(t) }));
    await this.hold(ms);
  }

  finish() {
    const out = `${FILMS}/${this.name}`;
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-framerate', String(FPS), '-i', `${this.dir}/seq/%05d.jpg`, '-vf', 'scale=in_range=pc:out_range=tv:in_color_matrix=bt601:out_color_matrix=bt709:flags=accurate_rnd+full_chroma_int,format=yuv420p', '-c:v', 'libx264', '-preset', 'slow', '-crf', '19', '-profile:v', 'high', '-color_range', 'tv', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-movflags', '+faststart', `${out}.mp4`]);
    console.log(`${this.name}: ${(this.frames / FPS).toFixed(1)}s, ${this.shots} shots`);
  }
}

const PAGE = '.pane[aria-hidden="false"]';
const PANEL = '.pcslot > .pcpanel:not([inert])';

for (const option of OPTIONS) {
  test(`film of option ${option}`, async ({ page }, info) => {
    test.setTimeout(600_000);
    const phone = info.project.name === 'phone';
    if (!phone) await page.setViewportSize({ width: 1360, height: 900 });
    await openPlan(page, option === 3 ? LONG_RECORDS : RECORDS, option);
    const film = new Film(page, `${LABEL[option]}-${info.project.name}`, phone);
    await film.start();
    const card = (key: string) => shown(page).locator(`[data-card="${key}"] .pcopen`);
    const back = () => shown(page).getByRole('button', { name: /^Back to/ });
    const project = (id: string) => shown(page).locator(`${phone || option === 3 ? '' : `${PANEL} `}[data-project="${id}"] .pcrow`);
    const look = () => shown(page).getByRole('button', { name: '7 need a look' });
    const peek = (title: string) => shown(page).getByRole('button', { name: `Projects in ${title}` });

    await film.hold(1400);
    if (option === 3) {
      // A cut name, then all of them whole and folded again.
      const full = shown(page).getByRole('button', { name: 'Full names' });
      if (!phone) await film.point(shown(page).locator('.pcqname.cut'), 900, { x: 0.6 });
      await film.press(full, 1700);
      await film.press(full, 600);
    }
    if (phone) {
      if (option !== 3) {
        await film.scroll(PAGE, 600, 1100);
        await film.hold(500);
        await film.scroll(PAGE, -600, 800);
        await film.hold(200);
      } else {
        await film.scroll(PAGE, 320, 800);
        await film.hold(400);
        await film.scroll(PAGE, -320, 600);
      }
      await film.press(card('plan'), 800);
      await film.press(look(), 1100);
      await film.press(look(), 300);
      await expect(page.getByRole('heading', { level: 1, name: 'Current plan' })).toBeVisible();
      await film.scroll(PAGE, 430, 1300);
      await film.hold(600);
      await film.press(project('p04'), 1400, { x: 0.4 });
      await expect(page.getByRole('heading', { level: 1, name: 'Finish the B1 course' })).toBeVisible();
      await film.press(back(), 600);
      await film.scroll(PAGE, -900, 700);
      await film.press(back(), 700);
      if (option === 2) {
        await film.press(peek('Renovate the house'), 1300);
        await film.press(peek('Renovate the house'), 250);
      }
      await film.press(card('g1'), 1200, { x: 0.4 });
      await expect(page.getByRole('heading', { level: 1, name: 'Renovate the house' })).toBeVisible();
      await film.scroll(PAGE, 700, 1200);
      await film.hold(600);
      await film.scroll(PAGE, -900, 700);
      await film.press(back(), 1000);
    } else if (option === 1) {
      await film.press(card('plan'), 800, { x: 0.12, y: 0.3 });
      await film.press(look(), 1200);
      await film.press(look(), 300);
      await film.scroll(PANEL, 520, 1300);
      await film.hold(500);
      await film.press(project('p09'), 1300, { x: 0.25 });
      await film.press(project('p09'), 400, { x: 0.25 });
      await film.scroll(PANEL, -900, 700);
      await film.press(page.locator(PANEL).getByRole('button', { name: 'Close Current plan' }), 700);
      await film.press(card('g1'), 1300, { x: 0.12 });
      await film.press(project('p01'), 700, { x: 0.25 });
      await film.scroll(PANEL, 420, 1000);
      await film.hold(600);
      await film.press(card('g2'), 1100, { x: 0.4 });
      await film.press(page.locator(PANEL).getByRole('button', { name: 'Close Speak Spanish' }), 1000);
    } else if (option === 2) {
      await film.press(look(), 1200);
      await film.press(look(), 300);
      await film.scroll(PANEL, 560, 1300);
      await film.hold(500);
      await film.press(project('p09'), 1300, { x: 0.25 });
      await film.press(project('p09'), 400, { x: 0.25 });
      await film.press(card('g1'), 1200, { x: 0.4 });
      await film.press(peek('Speak Spanish'), 1300);
      await film.press(peek('Speak Spanish'), 300);
      await film.press(card('g4'), 1200, { x: 0.4 });
      await film.press(project('p09'), 900, { x: 0.25 });
      await film.scroll(PANEL, 420, 1000);
      await film.hold(600);
      await film.press(card('plan'), 1200, { x: 0.3, y: 0.1 });
    } else {
      await film.press(card('plan'), 800, { x: 0.5, y: 0.4 });
      await film.press(look(), 1200);
      await film.press(look(), 300);
      await film.scroll(PAGE, 420, 1300);
      await film.hold(500);
      await film.press(project('p09'), 1300, { x: 0.25 });
      await film.press(project('p09'), 400, { x: 0.25 });
      await film.scroll(PAGE, -900, 700);
      await film.press(back(), 700);
      await film.press(card('g1'), 1700);
      await film.press(back(), 1000);
    }
    film.finish();
  });
}
