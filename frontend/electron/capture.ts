declare const multiscaleCapture: { save(text: string): Promise<string>; dismiss(): Promise<void>; onOpen(listener: () => void): void };

interface Document {
  /** Chromium's, which macOS hears as an announcement of the app's. */
  ariaNotify?(words: string, options?: { priority: 'high' | 'normal' }): void;
}

const field = document.querySelector('input')!;
const problem = document.querySelector<HTMLElement>('[data-problem]')!;

let saving = false;

async function save() {
  if (saving || !field.value.trim()) return;
  saving = true;
  problem.hidden = true;
  try {
    const title = await multiscaleCapture.save(field.value);
    field.value = '';
    // The app's toast's words, said by the system, so VoiceOver goes on reading them once the panel has gone, which is now.
    document.ariaNotify?.(`Saved ${title} to Inbox.`, { priority: 'high' });
    void multiscaleCapture.dismiss();
  } catch {
    // The text stays in the field, so nothing is lost, and Return tries again.
    problem.hidden = false;
  } finally {
    saving = false;
  }
}

field.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') void save();
  if (event.key === 'Escape') {
    field.value = '';
    problem.hidden = true;
    void multiscaleCapture.dismiss();
  }
});

// Each opening starts at the field.
multiscaleCapture.onOpen(() => field.focus());
window.addEventListener('focus', () => field.focus());
field.focus();
