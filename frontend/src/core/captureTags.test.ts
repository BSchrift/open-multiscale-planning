import { describe, expect, it } from 'vitest';
import { captureTags } from './captureTags';

const KNOWN = ['errands', 'calls', 'home', 'sam', 'café'];

describe('the tags typed in a capture', () => {
  it('takes a tag someone has at the end of the line out of the title', () => {
    expect(captureTags('Book the car service #errands', KNOWN)).toEqual({ title: 'Book the car service', tags: ['errands'], over: false });
    expect(captureTags('Call the plumber #home #calls', KNOWN)).toEqual({ title: 'Call the plumber', tags: ['home', 'calls'], over: false });
  });

  it('keeps a #word for a tag nobody has in the title, as Capture always has', () => {
    expect(captureTags('Post update in #eng-standup', KNOWN)).toEqual({ title: 'Post update in #eng-standup', tags: [], over: false });
    expect(captureTags('Post update in #eng-standup', [])).toEqual({ title: 'Post update in #eng-standup', tags: [], over: false });
  });

  it('makes a tag of a word picked as New tag', () => {
    expect(captureTags('Post update in #eng-standup', KNOWN, ['eng-standup'])).toEqual({ title: 'Post update in', tags: ['eng-standup'], over: false });
  });

  it('keeps the words of a tag before other words, tagging the item too', () => {
    expect(captureTags('Ask #sam about the deck', KNOWN)).toEqual({ title: 'Ask #sam about the deck', tags: ['sam'], over: false });
  });

  it('takes the punctuation right after the tags at the end with them', () => {
    expect(captureTags('Call Sam #calls.', KNOWN).title).toBe('Call Sam');
    expect(captureTags('Buy milk #errands, #home!', KNOWN)).toEqual({ title: 'Buy milk', tags: ['errands', 'home'], over: false });
  });

  it('ends the run at the end with any word that is not a tag', () => {
    expect(captureTags('Buy milk #errands #town', KNOWN)).toEqual({ title: 'Buy milk #errands #town', tags: ['errands'], over: false });
    expect(captureTags('Buy milk #errands now', KNOWN).title).toBe('Buy milk #errands now');
  });

  it('leaves a # with no letter after it, inside a word or in a link as text', () => {
    for (const line of ['Fix issue #42', '#1 priority', 'C# course', 'Read https://x.com/#errands', 'Set up #2fa', 'Look at ##errands']) {
      expect(captureTags(line, [...KNOWN, '2fa'])).toEqual({ title: line, tags: [], over: false });
    }
  });

  it('reads a tag in any case, and a full-width ＃, as the tag in its one form', () => {
    expect(captureTags('Buy milk #Errands', KNOWN).tags).toEqual(['errands']);
    expect(captureTags('Buy milk ＃errands', KNOWN)).toEqual({ title: 'Buy milk', tags: ['errands'], over: false });
    expect(captureTags('Get a coffee #CAFÉ', KNOWN).tags).toEqual(['café']);
  });

  it('counts a tag typed twice once', () => {
    expect(captureTags('#errands Buy milk #errands', KNOWN)).toEqual({ title: '#errands Buy milk', tags: ['errands'], over: false });
  });

  it('leaves a word too long to be a tag as text', () => {
    const long = `a${'b'.repeat(32)}`;
    expect(captureTags(`Plan #${long}`, [...KNOWN, long])).toEqual({ title: `Plan #${long}`, tags: [], over: false });
  });

  it('is empty of a title when the line is only tags', () => {
    expect(captureTags('#errands', KNOWN)).toEqual({ title: '', tags: ['errands'], over: false });
    expect(captureTags('  #errands #home. ', KNOWN).title).toBe('');
  });

  it('leaves an 11th tag in the text, counting the tags the item has besides', () => {
    const names = Array.from({ length: 11 }, (_, i) => `t${i}`);
    const line = `Lots ${names.map((n) => `#${n}`).join(' ')}`;
    expect(captureTags(line, names)).toEqual({ title: 'Lots #t0 #t1 #t2 #t3 #t4 #t5 #t6 #t7 #t8 #t9 #t10', tags: names.slice(0, 10), over: true });
    expect(captureTags('Buy milk #errands #home', KNOWN, [], ['t1', 't2', 't3', 't4', 't5', 't6', 't7', 't8', 't9'])).toEqual({
      title: 'Buy milk #errands #home',
      tags: ['errands'],
      over: true,
    });
    // A tag the item has already takes no more room.
    expect(captureTags('Buy milk #errands', KNOWN, [], ['errands', 't2', 't3', 't4', 't5', 't6', 't7', 't8', 't9', 't10'])).toEqual({
      title: 'Buy milk',
      tags: ['errands'],
      over: false,
    });
  });
});
