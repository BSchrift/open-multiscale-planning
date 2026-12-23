import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { setTextSize, TEXT_SIZE_KEY } from './textSize';

describe("desktop's Text size", () => {
  it('marks the root for Large and Larger, keeps the choice on this device, and clears both for Default', () => {
    setTextSize('larger');
    expect(document.documentElement.dataset.textsize).toBe('larger');
    expect(localStorage.getItem(TEXT_SIZE_KEY)).toBe('larger');
    setTextSize('default');
    expect(document.documentElement.dataset.textsize).toBeUndefined();
    expect(localStorage.getItem(TEXT_SIZE_KEY)).toBeNull();
  });

  // Before the first paint, so a chosen size never flashes the default first.
  it('is applied before the first paint from the same key', () => {
    const script = readFileSync(join(import.meta.dirname, '../../../public/appearance.js'), 'utf8');
    expect(script).toContain(`localStorage.getItem('${TEXT_SIZE_KEY}')`);
    expect(script).toMatch(/size === 'large' \|\| size === 'larger'\) document\.documentElement\.dataset\.textsize = size/);
  });
});
