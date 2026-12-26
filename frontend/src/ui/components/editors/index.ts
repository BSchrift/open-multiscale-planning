// Shared editors for projects, milestones, tasks and practices. Each takes live records from its caller's query and
// a PlanContext (pass planning: true inside the planning flow), and writes through core.
//
//   <TaskEditor plan={plan} ctx={ctx} milestoneId={id} onClose={close} />     adds tasks; a task's popup changes one
//   <MilestoneEditor plan={plan} ctx={ctx} milestoneId={id} onClose={close} /> omit the id to add one
//   <OverdueFix plan={plan} ctx={ctx} />                                        renders nothing unless overdue
//   <CloseProject plan={plan} ctx={ctx} />                                      Mark done, Update end date, Drop; with open
//                                                                               tasks they open CloseDialog
//   <DateForm label="Date for X" initial={due} min={on} phone={phone} onSet={set} onClose={close} />  one date
//   <PracticeFields practice={p} goals={objectives} onClose={close} />           edits in place, as planning ahead does
//   <HomeForm item={title} kind="project" ... onSave={make} />                  a new home for an Inbox item

import './editors.css';

export { CloseDialog, CloseProject, CloseQuestion, useCloseProject } from './CloseProject';
export type { Closing } from './CloseProject';
export { DateForm } from './DateForm';
export { HomeForm } from './HomeForm';
export type { HomeKind } from './HomeForm';
export { diamondFor, doneDiamond, MilestoneEditor } from './MilestoneEditor';
export { OverdueFix, OverdueQuestion } from './OverdueFix';
export { addPractice, GoalSelect, PracticeAdd, PracticeFields, practiceRule } from './PracticeEditor';
export type { SaidChange } from './PracticeEditor';
export { ProjectAdd } from './ProjectAdd';
export { TaskEditor } from './TaskEditor';
export { DATE_UNSET, UNSAVED, useLeave } from './useLeave';
export { usePlanChange } from './usePlanChange';
export { isClosed, useProjectChanges } from './useProjectChanges';
