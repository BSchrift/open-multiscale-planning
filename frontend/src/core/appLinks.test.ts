import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { appLinkUrl, NOTIFICATION_LINKS, parseAppLink } from './appLinks';

describe("the app's own links", () => {
  it('open Today, Today at a block, the Inbox, Week and Plan', () => {
    expect(parseAppLink('multiscale://today')).toEqual({ screen: 'today' });
    expect(parseAppLink('multiscale://today/')).toEqual({ screen: 'today' });
    expect(parseAppLink('multiscale://today?block=blk_8f2c-1')).toEqual({ screen: 'today', block: 'blk_8f2c-1' });
    expect(parseAppLink('multiscale://inbox')).toEqual({ screen: 'inbox' });
    expect(parseAppLink('multiscale://week')).toEqual({ screen: 'week' });
    expect(parseAppLink('multiscale://plan')).toEqual({ screen: 'plan' });
  });

  it('open Settings at Account, where a signed-out widget’s Sign in goes, and no other part of it', () => {
    expect(parseAppLink('multiscale://settings?section=account')).toEqual({ screen: 'settings', section: 'account' });
    expect(parseAppLink('multiscale://settings?section=delete')).toBeNull();
  });

  it('open Capture', () => {
    expect(parseAppLink('multiscale://capture')).toEqual({ screen: 'capture' });
  });

  it('leave the sign-in callback to its own handler, and ignore anything else', () => {
    for (const url of ['multiscale://constructor', 'multiscale://auth/callback?code=abc&state=def', 'multiscale://settings', 'https://example.com/today', 'multiscale:today', '']) {
      expect(parseAppLink(url)).toBeNull();
    }
  });

  it('open Today without a block when the id is not one', () => {
    expect(parseAppLink('multiscale://today?block=')).toEqual({ screen: 'today' });
    expect(parseAppLink('multiscale://today?block=%22%3E%3Cscript%3E')).toEqual({ screen: 'today' });
    expect(parseAppLink(`multiscale://today?block=${'a'.repeat(201)}`)).toEqual({ screen: 'today' });
  });

  it('round-trip, with ids and never titles', () => {
    for (const link of [{ screen: 'today' as const }, { screen: 'today' as const, block: 'spec' }, { screen: 'inbox' as const }, { screen: 'week' as const }, { screen: 'plan' as const }, { screen: 'settings' as const, section: 'account' as const }]) {
      expect(parseAppLink(appLinkUrl(link))).toEqual(link);
    }
    expect(appLinkUrl({ screen: 'today', block: 'spec' })).toBe('multiscale://today?block=spec');
  });
});

describe('every link outside the page', () => {
  const ios = join(import.meta.dirname, '../../ios/App');
  const swift = readdirSync(ios, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.swift') && !/Tests|\.build|\/Pods\//.test(f));

  it('from the widgets, their controls and the app’s Swift opens something the app reads', () => {
    const links = swift.flatMap((file) => [...readFileSync(join(ios, file), 'utf8').matchAll(/"(multiscale:\/\/[^"]*)"/g)].map((m) => ({ file, url: m[1]! })));
    // The widgets' table, and Capture's intent.
    expect(new Set(links.map((l) => l.file.split('/').pop()))).toEqual(new Set(['Taps.swift', 'OpenCapture.swift']));
    expect(links.length).toBeGreaterThan(6);
    for (const { file, url } of links) expect(parseAppLink(url), `${file}: ${url}`).not.toBeNull();
  });

  it('from a notification opens something the app reads, whatever its kind', () => {
    for (const [kind, link] of Object.entries(NOTIFICATION_LINKS)) {
      const opens = link('blk_8f2c-1');
      expect(parseAppLink(appLinkUrl(opens)), kind).toEqual(opens);
    }
  });
});
