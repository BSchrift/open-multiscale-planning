// The clear check (docs/design.md): a ring and a tick, at the --mark size. Green on the Inbox clear card; quiet, with the
// ring in --ink-3, where it stays, on the empty Inbox. Hidden from screen readers: the words beside it say it.

export function DoneCheck(props: { quiet?: boolean; 'data-tour'?: string }) {
  return (
    <svg className={props.quiet ? 'doneck quiet' : 'doneck'} viewBox="0 0 56 56" data-tour={props['data-tour']} aria-hidden="true">
      <circle cx="28" cy="28" r="24" />
      <path d="M17 29l7.5 7.5L39 21" />
    </svg>
  );
}
