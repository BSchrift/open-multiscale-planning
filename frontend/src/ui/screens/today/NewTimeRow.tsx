// What's left from before this week, as one row of Today's list, "4 need a new time": a link outside the list that
// opens this week's planning at Pick tasks, where those tasks wait under Needs a new time.

import { weekStart } from "../../../core/dates";
import type { DayListRow } from "../../../core/dayList";
import type { LocalDate } from "../../../core/types";
import { useNav } from "../../app/nav";
import { Icon } from "../../components/ds/Icon";

export function NewTimeRow(props: {
  rows: readonly DayListRow[];
  today: LocalDate;
}) {
  const nav = useNav();
  const n = props.rows.length;
  if (!n) return null;
  const words = `${n} ${n === 1 ? "needs" : "need"} a new time`;
  return (
    <button
      className="dlnew"
      type="button"
      aria-label={`${words}. Open Needs a new time in planning`}
      onClick={() =>
        nav.openFlow("planning", { week: weekStart(props.today), step: "pick" })
      }
    >
      <Icon name="calendar" size={16} />
      <span>{words}</span>
      <Icon name="chevron-right" size={16} />
    </button>
  );
}
