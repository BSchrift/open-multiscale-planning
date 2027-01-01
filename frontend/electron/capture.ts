declare const multiscaleCapture: { save(text: string): Promise<void>; open(text: string): Promise<void>; dismiss(): Promise<void> };

const field = document.querySelector('input')!;
const problem = document.querySelector<HTMLElement>('[data-problem]')!;

let saving = false;

/** Saves the line, or opens it in the app's own Capture, which can make something else of it, or of nothing yet. */
async function send(to: 'save' | 'open') {
  if (saving || (to === 'save' && !field.value.trim())) return;
  saving = true;
  problem.hidden = true;
  try {
    await multiscaleCapture[to](field.value);
    field.value = '';
  } catch {
    // The text stays in the field, so nothing is lost.
    problem.textContent = to === 'open' ? "Couldn't open" : "Couldn't save";
    problem.hidden = false;
  } finally {
    saving = false;
  }
}

field.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') void send(event.altKey && !event.metaKey && !event.ctrlKey ? 'open' : 'save');
  // Esc puts the panel away and keeps what was typed for the next time it opens, as a click elsewhere does.
  if (event.key === 'Escape') {
    problem.hidden = true;
    void multiscaleCapture.dismiss();
  }
});

window.addEventListener('focus', () => field.focus());
field.focus();
