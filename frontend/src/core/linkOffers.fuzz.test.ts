import { describe, expect, it } from 'vitest';
import { anyText, fc, fuzz, fuzzAsync, jsonValue, urlish } from '../test/fuzz';
import { MAX_LINK } from './attachments';
import { addressKey, answerOffer, findLinks, fingerprint, MAX_ANSWERED, nextOffer, tidyTitle } from './linkOffers';
import type { FoundLink } from './linkOffers';
import { linkHref } from './notes';

// Sites whose names hold what String.replace would read as a pattern.
const oddSite = fc
  .constantFrom('$&', "$'", '$`', '$1', '$$')
  .map((pattern) => `https://a${pattern}b.example/x`);
const address = fc.oneof(urlish, oddSite);
const linkyText = fc
  .array(
    fc.oneof(
      anyText({ maxLength: 10 }),
      address,
      fc.tuple(anyText({ maxLength: 6 }), address).map(([words, url]) => `[${words}](${url})`),
      fc.constant(' '),
    ),
    { maxLength: 6 },
  )
  .map((parts) => parts.join(''));
const notes = fc.option(linkyText, { nil: undefined });
const hex12 = fc.string({ unit: fc.constantFrom(...'0123456789abcdef'), minLength: 12, maxLength: 12 });

const found = (url: string): FoundLink => ({ url, name: url, site: url, inTitle: null, key: addressKey(url) });

describe('findLinks', () => {
  it('finds only web addresses the server takes, each once, and the name holds the one it found there', () => {
    fuzz(linkyText, notes, (title, n) => {
      const links = findLinks(title, n);
      expect(new Set(links.map((l) => l.key)).size).toBe(links.length);
      for (const link of links) {
        expect(link.url).toMatch(/^https?:\/\//i);
        expect(link.url.length).toBeLessThanOrEqual(MAX_LINK);
        expect(linkHref(link.url)).toBe(link.url);
        if (link.inTitle !== null) expect(title.includes(link.inTitle)).toBe(true);
      }
    });
  });
});

describe('tidyTitle', () => {
  it('puts the site in place of the first time the address is written, as written', () => {
    fuzz(linkyText, notes, (title, n) => {
      for (const f of findLinks(title, n)) {
        if (f.inTitle === null) {
          expect(tidyTitle(title, f)).toBe(title);
          continue;
        }
        const i = title.indexOf(f.inTitle);
        expect(tidyTitle(title, f)).toBe(title.slice(0, i) + f.site + title.slice(i + f.inTitle.length));
      }
    });
  });

  it('takes a site with $& in it literally', () => {
    const title = 'see https://a$&b.example/x now';
    expect(tidyTitle(title, findLinks(title, null)[0]!)).toBe('see a$&b.example now');
  });
});

describe('answerOffer', () => {
  it('keeps at most 50, the newest last and once, the rest in order', async () => {
    const answeredList = fc.option(fc.array(fc.oneof(hex12, jsonValue), { maxLength: 70 }), { nil: null });
    await fuzzAsync(answeredList, address, async (answered, url) => {
      const f = found(url);
      const fp = await fingerprint(f.key);
      const r = await answerOffer(answered as string[] | null, f);
      expect(r.length).toBeLessThanOrEqual(MAX_ANSWERED);
      expect(r.at(-1)).toBe(fp);
      expect(r.filter((a) => a === fp)).toHaveLength(1);
      const rest = (answered ?? []).filter((a) => a !== fp);
      expect(r.slice(0, -1)).toEqual(rest.slice(rest.length - (r.length - 1)));
    });
  });
});

describe('nextOffer', () => {
  it('offers one of the addresses found, whatever another device synced, and never one answered', async () => {
    const links = fc.array(fc.record({ url: fc.option(address, { nil: null }) }), { maxLength: 3 });
    await fuzzAsync(linkyText, notes, links, jsonValue, async (title, n, linked, answered) => {
      const offer = await nextOffer(title, n, linked, answered as string[] | null);
      if (answered !== null && !Array.isArray(answered)) return expect(offer).toBeNull();
      if (offer === null) return;
      expect(findLinks(title, n).map((l) => l.key)).toContain(offer.key);
      const after = await answerOffer(answered as string[] | null, offer);
      expect((await nextOffer(title, n, linked, after))?.key).not.toBe(offer.key);
    });
  });
});
