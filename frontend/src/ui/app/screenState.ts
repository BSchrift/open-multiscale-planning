// What screens keep in this device's local storage, such as a plan in progress, belongs to the account signed in here.
// Erasing it keeps the device's own choices.

import { diagnosticLog } from '../../core/diagnosticLog';
import { WHATS_NEW_IDS_KEY, WHATS_NEW_KEY } from '../../core/whatsNew';
import { APPEARANCE_KEY } from './appearance';
import { COLORS_KEY } from './colors';
import { DIAGNOSTICS_KEY } from './diagnostics';
import { DONE_VIEW_KEY } from './doneView';
import { forgetHeldFiles } from './heldFiles';
import { HEADS_UP_KEY, HEADS_UP_MIN_KEY } from './headsUp';
import { LATER_KEY } from './laterSetting';
import { PROCESS_KEYS_KEY } from './processKeys';
import { SHOW_COMPLETED_KEY } from './showCompleted';
import { TEXT_SIZE_KEY } from './textSize';

/** Choices about this device rather than the account, so an account switch or deletion keeps them. */
const DEVICE_KEYS = [
  APPEARANCE_KEY,
  COLORS_KEY,
  TEXT_SIZE_KEY,
  SHOW_COMPLETED_KEY,
  DONE_VIEW_KEY,
  PROCESS_KEYS_KEY,
  WHATS_NEW_KEY,
  WHATS_NEW_IDS_KEY,
  LATER_KEY,
  HEADS_UP_KEY,
  HEADS_UP_MIN_KEY,
  DIAGNOSTICS_KEY,
];

/** Erases what screens keep for the account, as when another account signs in here or this one is deleted. */
export function forgetScreenState(): void {
  // Its entries name the account's records by id, and those still in memory would be saved again.
  diagnosticLog.clear();
  forgetHeldFiles();
  try {
    const kept = DEVICE_KEYS.map((key) => [key, localStorage.getItem(key)] as const);
    localStorage.clear();
    for (const [key, value] of kept) if (value !== null) localStorage.setItem(key, value);
  } catch {
    // Storage can be blocked, and then holds nothing.
  }
}
