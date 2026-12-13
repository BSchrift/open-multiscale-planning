// Wall-clock times for tests.

import { localToInstant } from './dates';
import type { Instant, LocalDate } from './types';

/** `time` ('HH:MM') on `date` in `zone`, as an instant. */
export function instantAt(date: LocalDate, time: string, zone: string): Instant {
  const [h, m] = time.split(':').map(Number);
  return localToInstant(date, h! * 60 + (m ?? 0), zone);
}
