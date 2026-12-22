// A day's name in a strip or a calendar's heading (docs/design.md), with today's one mark.

/**
 * A day as a strip or a calendar's heading names it, "Tue Nov 3". Today has one mark of its own everywhere, its figure on
 * an ink disc, whichever day is on view.
 */
export function DayLabel(props: { name: string; today?: boolean }) {
  const at = props.name.search(/\d+$/);
  if (!props.today || at < 0) return <>{props.name}</>;
  return (
    <>
      {props.name.slice(0, at)}
      <span className="todayfigure">{props.name.slice(at)}</span>
    </>
  );
}
