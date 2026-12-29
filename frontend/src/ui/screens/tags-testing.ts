// Shared by the screens' tags.test.tsx files. Tests import this file; the app never does.

import { screen } from '@testing-library/react';
import type { TagFilter } from '../../core/tags';

/** The tag filter as the slot keeps it on this device, chosen on `day` (by default the harness's Monday). */
export const filtered = (filter: TagFilter, day = '2026-11-02') => localStorage.setItem('multiscale.tagFilter', JSON.stringify({ ...filter, day }));
export const pills = (el: Element) => [...el.querySelectorAll('.tagpill')].map((p) => p.textContent);
export const slotButton = () => screen.getByRole('button', { name: /^Filter by tag, showing/ });
/** The slot's button once the screen has read its tags, which it does only after its own data is in (useFilterTags). */
export const findSlotButton = () => screen.findByRole('button', { name: /^Filter by tag, showing/ });
