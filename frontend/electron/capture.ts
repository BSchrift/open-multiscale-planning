declare const multiscaleCapture: { save(text: string): Promise<string>; dismiss(): Promise<void>; onOpen(listener: (kept: string) => void): void; keep(name: string): void };

interface Document {
  /** Chromium's, which macOS hears as an announcement of the app's. */
  ariaNotify?(words: string, options?: { priority: 'high' | 'normal' }): void;
}

const field = document.querySelector('input')!;
const problem = document.querySelector<HTMLElement>('[data-problem]')!;
const saved = document.querySelector<HTMLElement>('[data-saved] > span')!;

/** How long the tick and its words stay before the panel goes: long enough to read the place. */
const SAVED_MS = 700;

let saving = false;
let going: number | undefined;

async function save() {
  if (saving || !field.value.trim()) return;
  saving = true;
  problem.hidden = true;
  try {
    const title = await multiscaleCapture.save(field.value);
    field.value = '';
    multiscaleCapture.keep('');
    // The same words as the app's toast, then the panel goes.
    const words = `Saved ${title} to Inbox.`;
    saved.textContent = words;
    document.body.classList.add('saved');
    // Said by the system, so VoiceOver goes on reading it once the panel has gone.
    document.ariaNotify?.(words, { priority: 'high' });
    going = window.setTimeout(() => void multiscaleCapture.dismiss(), SAVED_MS);
  } catch {
    // The text stays in the field, so nothing is lost.
    problem.hidden = false;
  } finally {
    saving = false;
  }
}

field.addEventListener('input', () => multiscaleCapture.keep(field.value));
field.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') void save();
  // Esc puts the panel away and keeps what was typed for the next time it opens, as a click elsewhere does.
  if (event.key === 'Escape') {
    problem.hidden = true;
    void multiscaleCapture.dismiss();
  }
});

// Each opening starts at the field, with what the last Capture left unsaved, the last save's words gone.
multiscaleCapture.onOpen((kept) => {
  if (!saving) field.value = kept;
  window.clearTimeout(going);
  document.body.classList.remove('saved');
  saved.textContent = '';
  field.focus();
});
window.addEventListener('focus', () => field.focus());
field.focus();
