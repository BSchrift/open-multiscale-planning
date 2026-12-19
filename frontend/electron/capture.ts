declare const multiscaleCapture: { save(text: string): Promise<string>; dismiss(): Promise<void>; onOpen(listener: () => void): void };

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
    await multiscaleCapture.save(field.value);
    field.value = '';
    // The same words as the app's toast, in a status VoiceOver reads, then the panel goes.
    saved.textContent = 'Saved to Inbox.';
    document.body.classList.add('saved');
    going = window.setTimeout(() => void multiscaleCapture.dismiss(), SAVED_MS);
  } catch {
    // The text stays in the field, so nothing is lost.
    problem.hidden = false;
  } finally {
    saving = false;
  }
}

field.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') void save();
  // Esc cancels: what was typed goes, and the panel is put away. A click elsewhere puts it away and keeps the text.
  if (event.key === 'Escape') {
    field.value = '';
    problem.hidden = true;
    void multiscaleCapture.dismiss();
  }
});

// Each opening starts at the field, the last save's words gone.
multiscaleCapture.onOpen(() => {
  window.clearTimeout(going);
  document.body.classList.remove('saved');
  saved.textContent = '';
  field.focus();
});
window.addEventListener('focus', () => field.focus());
field.focus();
