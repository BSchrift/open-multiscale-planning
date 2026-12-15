import { describe, expect, it } from 'vitest';
import { MAX_TYPED_MIN, parseMinutes } from './dates';

describe('parseMinutes', () => {
  it.each([
    ['5h 20m', 320],
    ['5h20m', 320],
    ['5h20', 320],
    ['5H 20M', 320],
    [' 5 h 20 m ', 320],
    ['5:20', 320],
    ['0:45', 45],
    ['320m', 320],
    ['45 min', 45],
    ['45 mins', 45],
    ['1.5h', 90],
    ['.5h', 30],
    ['2 hours', 120],
    ['1 hour 30 min', 90],
    ['1 hr 30 minutes', 90],
    ['1hrs', 60],
  ])('reads %j as %i minutes', (text, minutes) => {
    expect(parseMinutes(text, { bare: 'split' })).toBe(minutes);
    expect(parseMinutes(text, { bare: 'hours' })).toBe(minutes);
  });

  it('reads a number on its own as hours under 10 and minutes from 10 for an estimate', () => {
    expect(parseMinutes('2', { bare: 'split' })).toBe(120);
    expect(parseMinutes('9', { bare: 'split' })).toBe(540);
    expect(parseMinutes('9.5', { bare: 'split' })).toBe(570);
    expect(parseMinutes('1.5', { bare: 'split' })).toBe(90);
    expect(parseMinutes('10', { bare: 'split' })).toBe(10);
    expect(parseMinutes('45', { bare: 'split' })).toBe(45);
  });

  it('reads a number on its own as hours for an aim', () => {
    expect(parseMinutes('20', { bare: 'hours' })).toBe(1200);
    expect(parseMinutes('2', { bare: 'hours' })).toBe(120);
    expect(parseMinutes('1.5', { bare: 'hours' })).toBe(90);
  });

  it('rounds to the nearest 5 minutes, and 1 or 2 minutes up to 5', () => {
    expect(parseMinutes('5h 22m', { bare: 'split' })).toBe(320);
    expect(parseMinutes('5h 23m', { bare: 'split' })).toBe(325);
    expect(parseMinutes('1m', { bare: 'split' })).toBe(5);
    expect(parseMinutes('2m', { bare: 'split' })).toBe(5);
    expect(parseMinutes('0.01h', { bare: 'split' })).toBe(5);
  });

  it('reads an empty field or 0 as none', () => {
    expect(parseMinutes('', { bare: 'split' })).toBe(0);
    expect(parseMinutes('  ', { bare: 'hours' })).toBe(0);
    expect(parseMinutes('0', { bare: 'split' })).toBe(0);
    expect(parseMinutes('0h 0m', { bare: 'split' })).toBe(0);
  });

  it('takes anything up to 99h 55m, and sets a longer time to 99h 55m', () => {
    expect(MAX_TYPED_MIN).toBe(99 * 60 + 55);
    expect(parseMinutes('99h 55m', { bare: 'split' })).toBe(MAX_TYPED_MIN);
    expect(parseMinutes('20h', { bare: 'split' })).toBe(1200);
    expect(parseMinutes('100h', { bare: 'split' })).toBe(MAX_TYPED_MIN);
    expect(parseMinutes('100000', { bare: 'hours' })).toBe(MAX_TYPED_MIN);
  });

  it.each(['about 5', 'h', 'm', '5x', '5h 20m 3', '5:75', '5:2:1', '-1', '1h -5m', '5..5', 'five', '5 m h', '20m 5h', 'NaN', 'Infinity'])(
    'reads %j as not a time',
    (text) => {
      expect(parseMinutes(text, { bare: 'split' })).toBeNull();
    },
  );
});
