import { describe, expect, it } from 'vitest';
import { toastLine } from './toastWords';

describe('toastLine', () => {
  it('says what was done, verb first, naming the thing', () => {
    expect(toastLine({ did: 'Moved', name: 'Renew passport', rest: 'to Wed 10am' }).shown).toBe('Moved Renew passport to Wed 10am.');
    expect(toastLine({ did: 'Changed', name: 'Bake bread' }).shown).toBe('Changed Bake bread.');
  });

  it("says what couldn't be done, with a reason only when given one", () => {
    expect(toastLine({ couldnt: 'save your change' }).shown).toBe("Couldn't save your change.");
    expect(toastLine({ couldnt: 'add the photo', why: "it's over 10 MB" }).shown).toBe("Couldn't add the photo: it's over 10 MB.");
  });

  it("says a block's answer in the words its button shows, a practice's in its own", () => {
    const task = (answered: 'done' | 'partly' | 'notdone', minutes?: number) => toastLine({ answered, name: 'Write the report', ...(minutes ? { minutes } : {}) });
    expect(task('done').shown).toBe('Answered Write the report with Done.');
    expect(task('partly', 30).shown).toBe('Answered Write the report with Partly, 30m left.');
    expect(task('notdone').shown).toBe('Answered Write the report with Not done and moved it to To schedule.');
    const practice = (answered: 'done' | 'partly' | 'notdone', minutes?: number) => toastLine({ answered, name: 'Feed the starter', practice: true, ...(minutes ? { minutes } : {}) });
    expect(practice('done').shown).toBe('Answered Feed the starter with Did it.');
    expect(practice('partly', 15).shown).toBe('Answered Feed the starter with Some, 15m worked.');
    expect(practice('notdone').shown).toBe('Answered Feed the starter with Skipped.');
    expect(toastLine({ answeredBlocks: 2 }).shown).toBe('Answered 2 blocks.');
  });

  it('gives a screen reader the minutes in full', () => {
    expect(toastLine({ answered: 'partly', name: 'Write the report', minutes: 75 }).said).toBe('Answered Write the report with Partly, 1 hour 15 minutes left.');
  });
});
