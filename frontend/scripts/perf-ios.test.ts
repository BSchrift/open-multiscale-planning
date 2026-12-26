import { describe, expect, it } from 'vitest';
import { batteryRaws, iphoneRaws } from './perf-ios';

describe("the iPhone run's numbers", () => {
  it('turns the PERF line into samples: the measures, each launch to Today interactive, and memory', () => {
    const line = `noise\nPERF iphone ${JSON.stringify({
      measures: { 'capture.save': [60, 70], 'nav.week': [120], 'today:interactive': [1500, 900, 800] },
      peakMb: 180,
      warnings: 0,
    })}\nmore noise`;
    const [raw, ...more] = iphoneRaws(line, 'one-year', 410);
    expect(more).toEqual([]);
    expect(raw).toEqual({
      target: 'this',
      platform: 'iphone',
      scenario: 'one-year',
      samples: { 'capture.save': [60, 70], 'nav.week': [120], 'start.cold': [1500], 'start.warm': [900, 800], 'mem.app': [180], 'mem.events': [0], 'mem.webview': [410] },
    });
  });

  it('puts Capture from Control Center with the app in the background and not running in scenarios of their own', () => {
    const line = `PERF iphone ${JSON.stringify({ measures: { 'capture.save': [60], 'capture.control': [300, 320], 'capture.control:launch': [1400] }, peakMb: null, warnings: null })}`;
    const raws = (scenario: string) => iphoneRaws(line, scenario).map((r) => [r.scenario, r.samples]);
    expect(raws('one-year')).toEqual([
      ['one-year', { 'capture.save': [60] }],
      ['background', { 'capture.control': [300, 320] }],
      ['not-running', { 'capture.control': [1400] }],
    ]);
    expect(raws('one-year+older').map(([scenario]) => scenario)).toEqual(['one-year+older', 'background+older', 'not-running+older']);
  });

  it('says so when the test printed no numbers', () => {
    expect(() => iphoneRaws('nothing here', 'one-year')).toThrow(/no PERF iphone line/);
  });
});

describe("the iPhone battery run's numbers", () => {
  // Away and back before the busy minute, which runs from coming back to leaving, then the soak, to coming back.
  const marks = [
    { state: 'background', at: 1_000, cpuMs: 5_000, timers: 40, syncs: 2, bytes: 900 },
    { state: 'foreground', at: 3_000, cpuMs: 5_010, timers: 41, syncs: 2, bytes: 900 },
    { state: 'background', at: 63_000, cpuMs: 6_210, timers: 341, syncs: 8, bytes: 4_996 },
    { state: 'foreground', at: 663_000, cpuMs: 6_260, timers: 344, syncs: 8, bytes: 4_996 },
  ];
  const log = `noise\nPERF battery ${JSON.stringify({ marks })}\nmore noise`;
  // The Mac's samples of WebKit's processes: 11 throughout, 12 from the busy minute until it ended in the soak, and 13
  // with an hour of CPU behind it, as ps prints that.
  const webkit = [
    '2500 11 0:01.00',
    '2500 13 1:00:00.00',
    '40000 11 0:02.00',
    '40000 12 0:01.50',
    '62000 11 0:09.00',
    '62000 12 0:03.50',
    '62000 13 1:00:00.25',
    '400000 11 0:09.10',
    '400000 13 1:00:00.25',
    '670000 11 0:09.30',
  ].join('\n');

  it("takes each window's CPU time, the app's and its web view's, and the syncs, sync bytes and timers in it", () => {
    expect(batteryRaws(log, webkit)).toEqual([
      // The app's 1200 ms, and WebKit's 8000 + 3500 + 250.
      { target: 'this', platform: 'iphone', scenario: 'busy', samples: { 'battery.busy.cpu': [12_950], 'battery.busy.bytes': [4], 'battery.busy.syncs': [6] } },
      // The app's 50 ms and WebKit's 100, none of it after the app came back.
      { target: 'this', platform: 'iphone', scenario: 'idle', samples: { 'battery.idle.cpu': [150], 'battery.idle.syncs': [0], 'battery.idle.timers': [3] } },
    ]);
  });

  it('says so when the test printed no numbers, or its marks are not coming back, leaving and coming back', () => {
    expect(() => batteryRaws('nothing here', webkit)).toThrow(/no PERF battery line/);
    const twice = `PERF battery ${JSON.stringify({ marks: marks.slice(0, 3) })}`;
    expect(() => batteryRaws(twice, webkit)).toThrow(/background, foreground, background/);
    const uncounted = `PERF battery ${JSON.stringify({ marks: marks.map(({ syncs: _, ...mark }) => mark) })}`;
    expect(() => batteryRaws(uncounted, webkit)).toThrow(/the page's counts/);
  });

  it('says so when the Mac took no samples of the web view', () => {
    expect(() => batteryRaws(log, '')).toThrow(/web view/);
  });
});
