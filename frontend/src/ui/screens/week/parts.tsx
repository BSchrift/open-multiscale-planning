// Pieces both Week layouts use.

import { weekday } from '../../../core/dates';
import type { Minutes, Project, Task } from '../../../core/types';
import { KIND_WORD } from '../../components/blocks/describe';
import type { BlockKind } from '../../components/blocks/describe';
import { KeepAsk } from '../../components/editors/KeepAsk';
import type { WeekModel } from './data';
import { useWeekActions } from './useWeekActions';

/** The placing bar's word for what's placed: a task's project by name, else One off, Practice or Planning. */
export function placeOf(records: { tasks: readonly Task[]; projects: readonly Project[] }, taskId: string | null | undefined, kind: BlockKind): string {
  if (kind !== 'project') return KIND_WORD[kind];
  const projectId = records.tasks.find((t) => t.id === taskId)?.project_id;
  return records.projects.find((p) => p.id === projectId)?.title ?? KIND_WORD.project;
}

/** After a practice session moves to a new time on its day or changes length. Leaving it unanswered means this week only. */
export function PracticeAsk(props: { ask: { blockId: string; wasMin: Minutes }; model: WeekModel; onDone(): void }) {
  const { ask, model, onDone } = props;
  const act = useWeekActions();
  const block = model.blocks.find((b) => b.id === ask.blockId);
  const practice = block && model.practices.find((p) => p.id === block.practice_id);
  if (!block || !practice) return null;
  return (
    <KeepAsk
      practice={practice}
      slot={block}
      day={weekday(block.date)}
      wasMin={ask.wasMin}
      onKeep={(choice) => {
        void act.keepPractice(block.id, choice);
        onDone();
      }}
      onNo={() => {
        onDone();
        document.querySelector<HTMLElement>(`[data-id="${block.id}"]`)?.focus();
      }}
    />
  );
}
