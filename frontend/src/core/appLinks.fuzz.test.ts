import { describe, expect, it } from 'vitest';
import { anyText, fc, fuzz, urlish } from '../test/fuzz';
import { appLinkUrl, parseAppLink, parseCaptureLink } from './appLinks';
import type { AppLink } from './appLinks';

const ID = /^[A-Za-z0-9_:.-]{1,200}$/;
const SCREENS = ['today', 'inbox', 'week', 'plan'];

// What another app, a widget or a person might open: any link, any text after the app's scheme, and Today links whose
// block is cut off or escaped badly.
const link = fc.oneof(
  urlish,
  anyText(),
  anyText().map((t) => 'multiscale://' + t),
  fc.constantFrom('%E0%A4%A', '%', '%zz', '%00', '%2F', 'a%20b', '').map((bad) => 'multiscale://today?block=' + bad),
  fc.tuple(fc.constantFrom(...SCREENS), fc.constantFrom('', '/', '?', '/?'), anyText()).map(([s, sep, q]) => `multiscale://${s}${sep}${q}`),
);

describe('parseCaptureLink', () => {
  it('never throws, and reads nothing but a link to Capture, with a time it can count from', () => {
    fuzz(fc.oneof(urlish, anyText().map((q) => 'multiscale://capture' + q), anyText().map((q) => 'multiscale://capture?at=' + q)), (url) => {
      const parsed = parseCaptureLink(url);
      if (!parsed) return;
      expect(url.startsWith('multiscale://capture')).toBe(true);
      if (parsed.began !== undefined) expect(Number.isSafeInteger(parsed.began) && parsed.began >= 0).toBe(true);
    });
  });

  it('reads back the time the button sends', () => {
    fuzz(fc.integer({ min: 1e12, max: 9_999_999_999_999 }), (at) => expect(parseCaptureLink(`multiscale://capture?at=${at}`)).toEqual({ began: at }));
  });
});

describe('parseAppLink', () => {
  it('reads any link, giving null or a screen, with a well-formed block only on Today', () => {
    fuzz(link, (url) => {
      const parsed = parseAppLink(url);
      if (parsed === null) return;
      expect(SCREENS).toContain(parsed.screen);
      if ('block' in parsed) {
        expect(parsed.screen).toBe('today');
        expect(Object.keys(parsed).sort()).toEqual(['block', 'screen']);
        expect(parsed.block).toMatch(ID);
      } else {
        expect(Object.keys(parsed)).toEqual(['screen']);
      }
    });
  });

  it('reads back every link the app writes', () => {
    const appLink: fc.Arbitrary<AppLink> = fc.oneof(
      fc.constantFrom('inbox', 'week', 'plan').map((screen) => ({ screen }) as AppLink),
      fc.constant({ screen: 'today' } as AppLink),
      fc.stringMatching(ID).map((block) => ({ screen: 'today', block }) as AppLink),
    );
    fuzz(appLink, (l) => expect(parseAppLink(appLinkUrl(l))).toEqual(l));
  });

  it('leaves every other link to whoever else listens', () => {
    const other = fc.oneof(
      urlish.filter((u) => !u.startsWith('multiscale://')),
      anyText().map((q) => 'multiscale://capture?' + q),
      anyText().map((code) => 'multiscale://auth/callback?code=' + code),
      fc.constantFrom('MULTISCALE://today', 'Multiscale://week', 'multiscale:today', ' multiscale://today'),
    );
    fuzz(other, (url) => expect(parseAppLink(url)).toBeNull());
  });

  it('opens Today without a block when the block is escaped badly', () => {
    expect(parseAppLink('multiscale://today?block=%E0%A4%A')).toEqual({ screen: 'today' });
  });
});
