// A practice's popup and a planning block's: the task popup's frame and order, with each one's own fields. A calendar
// opens one from a practice's session or a planning block, with the block's own section at its top, as a task's block
// opens the task's popup (BlockPopup). Where a session is named away from a calendar, such as the Now card, Done and the
// prompts, it opens over the page with the same section (BlockName), and a practice's card in Unscheduled and its row on
// Plan open it with no block. Top to bottom: its name, which a tap renames; the block's section, or with no block its last
// weeks, with a suggestion where there's one (screens/kept), then Pause or Resume practice; its goal, its schedule (how
// often, each session's length and its time) and its notes; then Drop practice, Cancel and Save. The fields save together on Save, with Undo, as the form that adds one does; the actions save as
// they go, each with its own Undo. A dropped practice shows its block and says so. Planning has no fields: it's
// the app's own task, finished by finishing the plan, so its popup has its block's section and Close.

import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { formatDate } from '../../../core/dates';
import type { Sql } from '../../../core/db';
import type { KeptPractice } from '../../../core/kept';
import { planningWeekOf } from '../../../core/planning';
import { blockRow } from '../../../core/queries';
import { getRecord, listRecords } from '../../../core/records';
import type { Objective, Practice } from '../../../core/types';
import type { ScreenProps } from '../../app/registry';
import { useQuery } from '../../app/store';
import type { PopFor } from '../../components/blocks/BlockName';
import { BlockSection } from '../../components/blocks/BlockSection';
import { Button } from '../../components/ds/Button';
import { GoalSelect, usePracticeActions, usePracticeDraft } from '../../components/editors/PracticeEditor';
import type { Filled } from '../../components/editors/PracticeEditor';
import { practiceRule, ScheduleFields } from '../../components/editors/PracticeSchedule';
import { KeptRecord, useKept } from '../kept/Kept';
import { suggestionWords } from '../kept/words';
import { HomeNotes } from '../notes/NoteList';
import { TaskPopupFor } from '../task';
import { PopupShell } from '../task/PopupShell';

/** Over the page: params block, for a session or planning, with practice or planning; or practice alone, with no block. */
export default function Screen(props: ScreenProps) {
  const { practice, answer } = props.params;
  return practice && answer ? <AnswerThrough id={practice} close={props.close} /> : <Opened {...props} />;
}

function Opened(props: ScreenProps) {
  const { block, practice, planning, button } = props.params;
  const data = useQuery(async (sql) => ({ row: block ? await blockRow(sql, block) : undefined }), [block]).data;
  // Drawn once the block is read, so its section doesn't take the place of the practice's actions as it opens.
  if (!data) return null;
  const section = data.row && <BlockSection block={data.row} />;
  if (practice) return <PracticePopupFor id={practice} close={props.close} block={section} weeks={!block} {...(button ? { button: Number(button) } : {})} />;
  if (planning) return <PlanningPopupFor id={planning} close={props.close} block={section} />;
  return null;
}

/**
 * A practice's sessions with no answer, one at a time from the oldest: its popup on each, whose section asks how it went,
 * and the next once it's answered, until there are none.
 */
function AnswerThrough({ id, close }: { id: string; close(): void }) {
  const asking = useKept()?.practices.find((k) => k.practice.id === id)?.asking;
  const next = asking?.[0];
  const row = useQuery(async (sql) => (next ? await blockRow(sql, next) : undefined), [next]).data;
  useEffect(() => {
    if (asking && !next) close();
  }, [asking, next]);
  // The question answered goes, with focus, which the next one takes.
  const first = useRef(row?.id);
  useEffect(() => {
    if (first.current && row) document.querySelector<HTMLElement>('.taskpop .blocksec')?.focus();
    first.current = row?.id;
  }, [row?.id]);
  return row ? <PracticePopupFor id={id} close={close} block={<BlockSection key={row.id} block={row} />} /> : null;
}

/** The popup a calendar's block opens, drawn by the calendar so the block's section can reach back into it, as Move does. */
export function BlockPopup(props: { pop: PopFor; close(): void; section: ReactNode }) {
  const { pop, close, section } = props;
  if ('practice' in pop) return <PracticePopupFor id={pop.practice} close={close} block={section} />;
  if ('planning' in pop) return <PlanningPopupFor id={pop.planning} close={close} block={section} />;
  return <TaskPopupFor id={pop.task} close={close} block={section} />;
}

/** The way out of a popup with nothing to save, which always closes. */
const closed = (close: () => void) => () => {
  close();
  return true;
};

async function loadPractice(sql: Sql, id: string) {
  return { practice: await getRecord(sql, 'practice', id), goals: await listRecords(sql, 'objective') };
}

/** `weeks`, where it's opened with no session, puts its last weeks at the top, and `button` fills it in as its suggestion's button in that place does. */
export function PracticePopupFor(props: { id: string; close(): void; block?: ReactNode; weeks?: boolean; button?: number }) {
  const { id, close } = props;
  const data = useQuery((sql) => loadPractice(sql, id), [id]).data;
  const list = useKept();
  // Deleted, here or on another device, it has nothing left to show.
  const gone = !!data && (!data.practice || !!data.practice.deleted_at);
  useEffect(() => {
    if (gone) close();
  }, [gone, close]);
  // Drawn once its weeks are read, so nothing under them moves down as it opens.
  if (!data?.practice || gone || (props.weeks && !list)) return null;
  const kept = props.weeks ? list?.practices.find((k) => k.practice.id === id) : undefined;
  return <PracticePopup key={id} practice={data.practice} goals={data.goals} close={close} block={props.block} kept={kept} button={props.button} />;
}

/** What a suggestion's button fills in, if it leaves a choice. */
function filledBy(kept: KeptPractice | undefined, button: number | undefined): Filled | undefined {
  if (!kept?.suggestion || button === undefined) return undefined;
  const act = suggestionWords(kept.practice, kept.suggestion).buttons[button]?.act;
  return act?.do === 'open' ? act : undefined;
}

function PracticePopup(props: { practice: Practice; goals: readonly Objective[]; close(): void; block?: ReactNode; kept: KeptPractice | undefined; button: number | undefined }) {
  const { practice: p, close, kept } = props;
  const [start] = useState(() => filledBy(kept, props.button));
  const draft = usePracticeDraft(p, { filled: start, onClose: close });
  const time = useRef<HTMLInputElement>(null);
  const { filled } = draft;
  // To the choice it leaves, after the dialog has taken focus.
  useEffect(() => {
    if (filled) (filled.focus === 'time' ? time : draft.monday).current?.focus();
  }, [filled]);
  const { paused, pause, end } = usePracticeActions(p, close);
  if (p.state === 'ended') {
    return (
      <PopupShell label={p.title} name={p.title} leave={closed(close)} close={close}>
        {props.block}
        <p className="small quiet">{`${p.title} was dropped. No sessions are planned, and its history stays.`}</p>
      </PopupShell>
    );
  }
  return (
    <PopupShell
      label={p.title}
      name={draft.form.title}
      rename={(title) => draft.edit({ title })}
      leave={draft.leave}
      close={close}
      error={draft.error}
      remove={{ label: 'Drop practice', run: () => void end() }}
      save={{
        ref: draft.saveRef,
        submit: (event) => {
          event.preventDefault();
          void draft.save();
        },
      }}
    >
      {kept && !filled && <KeptRecord kept={kept} onFill={draft.fill} onSaved={draft.unedit} />}
      {/* Not where its suggestion has the same button. */}
      {props.block || (!paused && !filled && kept?.suggestion?.rule === 'little') || (
        <section className="taskacts" aria-label="Actions">
          <div className="row blocksecacts">
            <Button size="compact" type="button" onClick={() => void pause()}>
              {paused ? 'Resume practice' : 'Pause practice'}
            </Button>
          </div>
        </section>
      )}
      <GoalSelect goals={props.goals} value={draft.form.objective_id ?? ''} onChange={(id) => draft.edit({ objective_id: id || null })} />
      {filled && <p className="strong kfilled">{`${filled.line} It was ${practiceRule(p)}.`}</p>}
      <ScheduleFields value={draft.form.schedule} onChange={(schedule) => draft.edit({ schedule })} daysError={draft.daysError} mondayRef={draft.monday} timeRef={time} />
      <HomeNotes home={{ type: 'practice', id: p.id }} />
    </PopupShell>
  );
}

export function PlanningPopupFor(props: { id: string; close(): void; block?: ReactNode }) {
  const { id, close } = props;
  const data = useQuery(async (sql) => ({ task: await getRecord(sql, 'task', id) }), [id]).data;
  const gone = !!data && (!data.task || !!data.task.deleted_at);
  useEffect(() => {
    if (gone) close();
  }, [gone, close]);
  if (!data?.task || gone) return null;
  const week = planningWeekOf(id);
  return (
    <PopupShell label={data.task.title} name={data.task.title} leave={closed(close)} close={close}>
      {props.block}
      <p className="small quiet">{week ? `Done once you finish planning the week of ${formatDate(week)}.` : 'Done once you finish planning ahead.'}</p>
    </PopupShell>
  );
}
