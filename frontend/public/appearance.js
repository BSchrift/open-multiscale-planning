// Settings > Appearance, applied before the first paint so a chosen theme or desktop text size never flashes the
// default first. A plain script, since the content security policy allows no inline ones; src/ui/app/appearance.ts and
// textSize.ts own the keys after this.
try {
  const theme = localStorage.getItem('multiscale.appearance');
  if (theme === 'light' || theme === 'dark') document.documentElement.dataset.theme = theme;
} catch {
  // Storage can be blocked; the system's theme shows then.
}
try {
  const size = localStorage.getItem('multiscale.textsize');
  if (size === 'large' || size === 'larger') document.documentElement.dataset.textsize = size;
} catch {
  // As above: the default size shows then.
}
