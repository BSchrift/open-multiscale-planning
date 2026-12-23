// The heading of a list's Later group, closed at first, as One offs, a goal's backlog and Pick tasks show it: a FoldHeader
// that opens the group below.

import { FoldHeader } from '../ds/Layout';
import './later.css';

/** `controls` is the id of the group's rows, there while it's open. `level` is the heading's, under the list's own. */
export function LaterFold(props: { count: number; open: boolean; controls: string; onToggle(): void; level?: 2 | 3 | 4 }) {
  const Heading = `h${props.level ?? 2}` as const;
  return (
    <Heading className="foldheading">
      <FoldHeader className="laterfold" label="Later" count={props.count} open={props.open} controls={props.controls} onToggle={props.onToggle} />
    </Heading>
  );
}
