import { describe, expect, it } from 'vitest';
import { MAX_LINK } from './attachments';
import { addressKey, answerOffer, findLinks, fingerprint, MAX_ANSWERED, nextOffer, tidyTitle } from './linkOffers';

const SLEEP = 'https://www.sleepfoundation.org/sleep-hygiene';

describe('findLinks', () => {
  it('finds a bare address in the name, and its site', () => {
    expect(findLinks(`Read ${SLEEP} before bed`, null)).toEqual([
      { url: SLEEP, name: 'sleepfoundation.org', site: 'sleepfoundation.org', inTitle: SLEEP, key: SLEEP },
    ]);
  });

  it('finds the description’s links too, a Markdown link named by its words, after the name’s, in reading order', () => {
    const found = findLinks('Compare https://a.example/rates', 'See [Loan rates](https://bank.example/loans) and\n- www.c.example/x.');
    expect(found.map((f) => [f.url, f.name, f.inTitle])).toEqual([
      ['https://a.example/rates', 'a.example', 'https://a.example/rates'],
      ['https://bank.example/loans', 'Loan rates', null],
      ['https://www.c.example/x', 'c.example', null],
    ]);
  });

  it('leaves off the punctuation that ends a sentence, and makes www. an https address', () => {
    expect(findLinks('Look at www.example.com/a, then (https://b.example/c).', null).map((f) => [f.url, f.inTitle])).toEqual([
      ['https://www.example.com/a', 'www.example.com/a'],
      ['https://b.example/c', 'https://b.example/c'],
    ]);
  });

  it('takes "Https://" and "Www." as the iPhone capitalises them at the start of a field', () => {
    expect(findLinks('Https://Example.com/Path', 'Www.other.example').map((f) => [f.url, f.site])).toEqual([
      ['Https://Example.com/Path', 'example.com'],
      ['https://Www.other.example', 'other.example'],
    ]);
  });

  it('counts an address once, the site’s letters in any case and with or without a trailing slash', () => {
    const found = findLinks('Read https://Example.com/a/ now', 'Again: https://example.com/a and www.example.com, https://www.EXAMPLE.com/');
    expect(found.map((f) => f.url)).toEqual(['https://Example.com/a/', 'https://www.example.com']);
    // The path's letters count.
    expect(findLinks('https://example.com/A https://example.com/a', null)).toHaveLength(2);
  });

  it('offers only the web: never mail, and nothing that isn’t a link in the description', () => {
    expect(findLinks('Write to mailto:sam@example.com', 'Write [Sam](mailto:sam@example.com) or see ftp://example.com and javascript:alert(1)')).toEqual([]);
    // A Markdown link in the name is the name's own words.
    expect(findLinks('[rates](https://bank.example)', null)).toEqual([]);
  });

  it('takes an address up to the 2,000 characters a link can have', () => {
    const at = `https://example.com/${'a'.repeat(MAX_LINK - 20)}`;
    expect(at).toHaveLength(MAX_LINK);
    expect(findLinks(at, null).map((f) => f.url)).toEqual([at]);
    expect(findLinks(`${at}b`, null)).toEqual([]);
  });
});

describe('findLinks while a field is being typed in', () => {
  it('waits for an address at the end of the text to be ended: by a space or other character, a paste or leaving the field', () => {
    const typing = { title: true, notes: true };
    expect(findLinks('Read https://www.sleepfo', null, typing)).toEqual([]);
    expect(findLinks('Read https://example.com/a.', null, typing)).toEqual([]);
    expect(findLinks('Read https://example.com/a ', null, typing).map((f) => f.url)).toEqual(['https://example.com/a']);
    expect(findLinks('Read https://example.com/a tonight', null, typing).map((f) => f.url)).toEqual(['https://example.com/a']);
    // Only the field being typed in waits, and only its last address.
    expect(findLinks('https://a.example/x and https://b.example/y', 'See https://c.example', { title: true }).map((f) => f.url)).toEqual([
      'https://a.example/x',
      'https://c.example',
    ]);
    expect(findLinks('Read', 'See https://c.example', { notes: true })).toEqual([]);
    // A Markdown link is ended by its bracket.
    expect(findLinks('Read', 'See [rates](https://bank.example)', { notes: true }).map((f) => f.url)).toEqual(['https://bank.example']);
  });
});

describe('addressKey', () => {
  it('lowercases the site, keeps the path, and leaves off a trailing slash', () => {
    expect(addressKey('HTTPS://WWW.Example.COM/')).toBe('https://www.example.com');
    expect(addressKey('https://example.com/Path/?q=1')).toBe('https://example.com/Path/?q=1');
    expect(addressKey('https://example.com/Path/')).toBe('https://example.com/Path');
  });
});

describe('fingerprint', () => {
  it('is 12 hex characters of the address’s SHA-256, never the address', async () => {
    const fp = await fingerprint(SLEEP);
    expect(fp).toMatch(/^[0-9a-f]{12}$/);
    expect(fp).toBe(await fingerprint(SLEEP));
    expect(fp).not.toBe(await fingerprint('https://example.com'));
  });
});

describe('nextOffer', () => {
  const title = `Read ${SLEEP} and https://cdc.example/sleep`;

  it('offers one address at a time, the first not yet a link nor answered', async () => {
    expect((await nextOffer(title, null, [], null))?.url).toBe(SLEEP);
    expect((await nextOffer(title, null, [{ url: 'https://WWW.sleepfoundation.org/sleep-hygiene/' }], null))?.url).toBe('https://cdc.example/sleep');
    const answered = [await fingerprint(addressKey(SLEEP))];
    expect((await nextOffer(title, null, [], answered))?.url).toBe('https://cdc.example/sleep');
    answered.push(await fingerprint('https://cdc.example/sleep'));
    expect(await nextOffer(title, null, [], answered)).toBeNull();
  });

  it('offers nothing when what was answered can’t be read, so it’s never written over', async () => {
    expect(await nextOffer(title, null, [], 'e1.abc' as unknown as string[])).toBeNull();
  });

  it('offers nothing with no address', async () => {
    expect(await nextOffer('Call the bank', 'Ask about the **rates**.', [], null)).toBeNull();
  });
});

describe('answerOffer', () => {
  it('adds the address’s fingerprint once, keeping the last 50, the oldest dropped first', async () => {
    const [found] = findLinks(SLEEP, null);
    const fp = await fingerprint(found!.key);
    expect(await answerOffer(null, found!)).toEqual([fp]);
    expect(await answerOffer([fp], found!)).toEqual([fp]);
    const full = Array.from({ length: MAX_ANSWERED }, (_, i) => `old${String(i).padStart(9, '0')}`);
    const next = await answerOffer(full, found!);
    expect(next).toHaveLength(MAX_ANSWERED);
    expect(next[0]).toBe(full[1]);
    expect(next.at(-1)).toBe(fp);
  });
});

describe('tidyTitle', () => {
  it('puts the site’s name in place of the address in the name', () => {
    const [found] = findLinks(`Read ${SLEEP} before bed`, null);
    expect(tidyTitle(`Read ${SLEEP} before bed`, found!)).toBe('Read sleepfoundation.org before bed');
    expect(tidyTitle(SLEEP, found!)).toBe('sleepfoundation.org');
  });

  it('leaves a name without the address as it is: one changed since, or an address only in the description', () => {
    const [found] = findLinks(`Read ${SLEEP}`, null);
    expect(tidyTitle('Read it later', found!)).toBe('Read it later');
    const [described] = findLinks('Read it', SLEEP);
    expect(tidyTitle('Read it', described!)).toBe('Read it');
  });
});
