// Today's and Week's tag filter, apart from BlockTags so the week grid, which loads with the app's first screen, draws
// tags without the app's store.

import { useId, useMemo } from 'react';
import { tagList } from '../../../core/queries';
import { colourOf } from '../../../core/tags';
import type { Settings } from '../../../core/types';
import { useQuery } from '../../app/store';
import { useTagFilter } from '../ds/TagFilter';
import type { CalendarTags } from './BlockTags';

/**
 * Today's and Week's tag filter: the tag list, read on its own so it never holds up the calendar's first draw, the filter
 * this device keeps, and what the blocks need from it.
 */
export function useCalendarTags(settings: Pick<Settings, 'tag_colours'> | undefined) {
  const known = useQuery(async (sql) => (await tagList(sql)).map((t) => t.tag), []).data;
  const { filter, setFilter, notice } = useTagFilter(known);
  const statusId = useId();
  const colours = settings?.tag_colours;
  const cal = useMemo<CalendarTags>(() => ({ filter, colourOf: (tag) => colourOf(tag, { tag_colours: colours }) }), [filter, colours]);
  return { known: known ?? [], filter, setFilter, notice, statusId, cal };
}
