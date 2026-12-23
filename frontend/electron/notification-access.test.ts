import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { notificationAccess } from './notification-access';

let dir = '';
beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), 'notify-'))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** A notification whose fate the test decides. */
function shown() {
  const listeners = new Map<string, () => void>();
  return { on: (event: string, listener: () => void) => listeners.set(event, listener), fire: (event: 'show' | 'failed') => listeners.get(event)!() };
}
const access = (ranBefore = false, changed = vi.fn()) => ({ changed, access: notificationAccess({ file: join(dir, 'n.json'), ranBefore, changed }) });

describe('whether macOS lets the app notify', () => {
  it('is undecided on a new Mac, and taken as allowed on one that ran an app from before this', () => {
    expect(access().access.state()).toBe('default');
    expect(access(true).access.state()).toBe('granted');
  });

  it('follows what each notification came to, tells the page once, and keeps it for the next launch', () => {
    const { access: a, changed } = access(true);
    const refused = shown();
    a.watch(refused);
    refused.fire('failed');
    refused.fire('failed');
    expect(a.state()).toBe('denied');
    expect(changed.mock.calls).toEqual([['denied']]);
    const again = access(true);
    expect(again.access.state()).toBe('denied');
    const allowed = shown();
    again.access.watch(allowed);
    allowed.fire('show');
    expect(again.access.state()).toBe('granted');
  });
});
