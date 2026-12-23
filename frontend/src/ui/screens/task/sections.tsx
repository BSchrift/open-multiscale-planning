// The sections a popup opens with, shared by the task and practice popups so they keep one order.

import type { ReactNode } from 'react';
import { ToScheduleSection } from '../today/ToScheduleRows';

/**
 * To schedule's section first, when it was opened from To schedule; then the block's own section, when a calendar
 * opened it from a block, or else the popup's own actions.
 */
export function PopupSections(props: { schedule?: string | undefined; week?: string | undefined; block?: ReactNode; actions: ReactNode }) {
  return (
    <>
      {props.schedule && <ToScheduleSection id={props.schedule} week={props.week} />}
      {props.block || props.actions}
    </>
  );
}
