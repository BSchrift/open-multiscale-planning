// Settings > Appearance, applied before the first paint so a chosen theme, colours or desktop text size never flash
// the default first. A plain script, since the content security policy allows no inline ones; src/ui/app/appearance.ts,
// colors.ts and textSize.ts own the keys after this.
try {
  const theme = localStorage.getItem('multiscale.appearance');
  if (theme === 'light' || theme === 'dark') {
    document.documentElement.dataset.theme = theme;
    for (const meta of document.querySelectorAll('meta[name="theme-color"]')) meta.setAttribute('media', meta.dataset.scheme === theme ? 'all' : 'not all');
  }
} catch {
  // Storage can be blocked; the system's theme shows then.
}
try {
  const colors = localStorage.getItem('multiscale.colors');
  if (colors === 'orange' || colors === 'blue') document.documentElement.dataset.colors = colors;
} catch {
  // As above: Brown shows then.
}
try {
  const size = localStorage.getItem('multiscale.textsize');
  if (size === 'large' || size === 'larger') document.documentElement.dataset.textsize = size;
} catch {
  // As above: the default size shows then.
}
