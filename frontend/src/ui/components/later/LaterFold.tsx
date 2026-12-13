// The heading of a list's Later group, closed at first, as One offs, a goal's backlog and Pick tasks show it: one button
// that opens the group below, named with its count, and its hours beside the count (core/later.ts).

import { formatMinutes } from "../../../core/dates";
import type { Minutes } from "../../../core/types";
import { plural } from "../../../core/words";
import { Icon } from "../ds";
import "./later.css";

/** `controls` is the id of the group's rows, there while it's open. `level` is the heading's, under the list's own. */
export function LaterFold(props: {
  count: number;
  minutes: Minutes;
  open: boolean;
  controls: string;
  onToggle(): void;
  level?: 2 | 3 | 4;
}) {
  const { count, minutes, open } = props;
  const Heading = `h${props.level ?? 2}` as const;
  const tasks = plural(count, "task");
  return (
    <Heading className="laterfoldh">
      <button
        className="laterfold"
        type="button"
        aria-expanded={open}
        aria-controls={props.controls}
        aria-label={`Later, ${tasks}`}
        onClick={props.onToggle}
      >
        Later{" "}
        <span className="latern">
          {minutes > 0 ? `${tasks}, ${formatMinutes(minutes)}` : tasks}
        </span>
        <Icon name={open ? "chevron-down" : "chevron-right"} size={16} />
      </button>
    </Heading>
  );
}
