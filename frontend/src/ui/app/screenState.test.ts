import { afterEach, describe, expect, it } from 'vitest';
import { diagnosticLog } from '../../core/diagnosticLog';
import { WHATS_NEW_IDS_KEY, WHATS_NEW_KEY } from '../../core/whatsNew';
import { forgetScreenState } from './screenState';

afterEach(() => localStorage.clear());

describe("forgetting the account's screen state", () => {
  it("keeps what this device has seen of What's new, so another account signing in doesn't show the lines again", () => {
    localStorage.setItem(WHATS_NEW_KEY, '23');
    localStorage.setItem(WHATS_NEW_IDS_KEY, '[1,2,23]');
    localStorage.setItem('multiscale.captureDraft', JSON.stringify({ text: 'Buy a brush' }));
    forgetScreenState();
    expect(localStorage.getItem(WHATS_NEW_KEY)).toBe('23');
    expect(localStorage.getItem(WHATS_NEW_IDS_KEY)).toBe('[1,2,23]');
    // What was typed in Capture and kept as it closed.
    expect(localStorage.getItem('multiscale.captureDraft')).toBeNull();
  });

  it("forgets the diagnostic log, whose entries name the account's records", () => {
    diagnosticLog.add('error', 'sync', 'record r1 failed');
    diagnosticLog.save();
    diagnosticLog.add('error', 'sync', 'record r2 failed');
    forgetScreenState();
    expect(diagnosticLog.entries()).toEqual([]);
  });
});
