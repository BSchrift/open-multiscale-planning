// A project's popup: the task popup's frame and order, for a project. Its own page opens it from its name, and so does its
// pen where it's open in place on Plan, its name among done and dropped projects, and its menu in stretch planning. Top to
// bottom: its name, which a tap renames, and its status; what can be done to it, which is Mark done, Pause or Resume and
// Drop, or on a closed one Unmark done or Restore alone; then its goal, its dates and its weekly aim; then Cancel and
// Save. The fields save together on Save, with Undo; the actions save as they go, each with its own. Mark done and Drop
// ask first, with open tasks in a dialog that takes the popup's place. Its milestones, tasks and notes are on its page.

import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { isDay } from '../../../core/dates';
import type { Sql } from '../../../core/db';
import { doneDateError, gatherPlans, moveDone } from '../../../core/plan';
import type { PlanContext, ProjectPlan } from '../../../core/plan';
import { tasksOfProject } from '../../../core/queries';
import { getRecord, getSettings, listRecords } from '../../../core/records';
import { status } from '../../../core/status';
import type { Objective } from '../../../core/types';
import type { ScreenProps } from '../../app/registry';
import { useApp, useQuery, useToday } from '../../app/store';
import { UnmarkDone } from '../../components/blocks/BlockSection';
import { Button } from '../../components/ds/Button';
import { useFieldError } from '../../components/ds/Controls';
import { Icon } from '../../components/ds/Icon';
import { GoalSelect, isClosed, UNSAVED, useCloseProject, useLeave, usePlanChange, useProjectChanges } from '../../components/editors';
import { EstimateSlider } from '../../components/EstimateSlider';
import { Pill } from '../../components/Pill';
import { PauseInfo } from '../../components/planning/PauseInfo';
import { useFocusLanding } from '../../components/useFocusLanding';
import { PopupShell } from '../task/PopupShell';

async function loadProject(sql: Sql, id: string) {
  const [project, milestones, tasks, goals, settings, away] = await Promise.all([
    getRecord(sql, 'project', id),
    listRecords(sql, 'milestone'),
    tasksOfProject(sql, id),
    listRecords(sql, 'objective'),
    getSettings(sql),
    listRecords(sql, 'away_period'),
  ]);
  const [plan] = gatherPlans(project ? [project] : [], milestones, tasks.filter((t) => !t.deleted_at));
  return { plan, goals, settings, away };
}

export default function Screen(props: ScreenProps) {
  const { close } = props;
  const { clock } = useApp();
  const id = props.params.project ?? '';
  const today = useToday();
  const data = useQuery((sql) => loadProject(sql, id), [id, today]).data;
  // Deleted, here or on another device, it has nothing left to show.
  const gone = !!data && !data.plan;
  useEffect(() => {
    if (gone) close();
  }, [gone, close]);
  if (!data?.plan) return null;
  return <ProjectPopup key={id} plan={data.plan} goals={data.goals} ctx={{ settings: data.settings, clock, away: data.away }} close={close} />;
}

function ProjectPopup(props: { plan: ProjectPlan; goals: readonly Objective[]; ctx: PlanContext; close(): void }) {
  const { plan, ctx, close } = props;
  const { project } = plan;
  const apply = usePlanChange();
  const changes = useProjectChanges();
  const closed = isClosed(project);
  const actions = useRef<HTMLElement>(null);
  // An action that takes itself away, such as Mark done once it's done, lands focus on the section.
  const land = useFocusLanding();
  const landHere = () => land(() => actions.current);
  // Done, the popup stays, with Unmark done; dropped, it closes.
  const closing = useCloseProject(plan, ctx, { stays: true, onClosed: (state) => (state === 'finished' ? landHere() : close()) });
  const live = {
    title: project.title,
    objective_id: project.objective_id ?? null,
    start: project.start,
    end: project.end,
    weekly_aim: project.weekly_aim ?? null,
  };
  // Only the fields edited here are kept, so the rest show and are checked as the project is now, after a sync or
  // Resume, and Save writes only those.
  const [edits, setEdits] = useState<Partial<typeof live>>({});
  const form = { ...live, ...edits };
  const [error, setError] = useState('');
  const tie = useFieldError(error !== UNSAVED && error);
  const st = status(plan, ctx);
  const older = (project.slip_log ?? []).slice(0, -1).reverse();
  const edit = (fields: Partial<typeof live>) => {
    setEdits({ ...edits, ...fields });
    setError('');
  };
  const { saveRef, leave } = useLeave(
    Object.entries(edits).some(([k, v]) => v !== live[k as keyof typeof live]),
    close,
    setError,
  );

  const save = async (event: FormEvent) => {
    event.preventDefault();
    const title = form.title.trim();
    const { start, end } = form;
    if (!title) return setError('Give it a name.');
    if (!isDay(start) || !isDay(end) || end < start) return setError('Pick an end date on or after the start.');
    const { end: moved, ...fields } = Object.fromEntries(Object.entries({ ...form, title }).filter(([k, v]) => v !== live[k as keyof typeof live]));
    const endError = moved ? doneDateError({ ...plan, project: { ...project, start } }, end) : null;
    if (endError) return setError(endError);
    if (!moved && !Object.keys(fields).length) return close();
    // The end moves as it does anywhere else: logged, with Undo, which takes back a start changed with it too. A closed
    // project's isn't replanning, and Unmark done goes by its close still being the last thing logged.
    const end_ = moved && closed ? { end } : {};
    const writes = [{ type: 'project' as const, id: project.id, fields: { ...fields, ...end_ } }, ...(moved && !closed ? moveDone(plan, end, ctx, 'start' in fields ? start : undefined).writes : [])];
    if (await apply(() => ({ writes }), { message: `Saved ${title}.`, name: 'Save', subject: { type: 'project', id: project.id } })) close();
  };

  return (
    <>
      <PopupShell
        label={project.title}
        name={form.title}
        rename={(title) => edit({ title })}
        leave={leave}
        close={close}
        hidden={!!closing.dialog}
        top={
          <div className="pillrow">
            <Pill tone={st.tone}>{st.pill}</Pill>
            <span className="small quiet">{st.word}</span>
          </div>
        }
        error={error}
        tie={tie}
        save={{ ref: saveRef, submit: save }}
      >
        <section ref={actions} className="taskacts" aria-label="Actions" tabIndex={-1}>
          {closing.question || (
            <div className="row blocksecacts">
              {project.state === 'finished' ? (
                <UnmarkDone
                  onClick={() => {
                    landHere();
                    void changes.reopen(project);
                  }}
                />
              ) : closed ? (
                <Button
                  size="compact"
                  type="button"
                  onClick={() => {
                    landHere();
                    void changes.reopen(project);
                  }}
                >
                  Restore
                </Button>
              ) : (
                <>
                  <Button ref={closing.finishRef} size="compact" type="button" onClick={() => closing.ask('finished')}>
                    <Icon name="done" size={16} />
                    Mark done
                  </Button>
                  <span className="row nowrap">
                    <Button size="compact" type="button" onClick={() => void (project.state === 'paused' ? changes.resume(plan, ctx) : changes.pause(plan, ctx))}>
                      {project.state === 'paused' ? 'Resume' : 'Pause'}
                    </Button>
                    <PauseInfo />
                  </span>
                  <Button ref={closing.dropRef} variant="destructive" size="compact" type="button" onClick={() => closing.ask('dropped')}>
                    Drop
                  </Button>
                </>
              )}
            </div>
          )}
        </section>
        <GoalSelect goals={props.goals} value={form.objective_id ?? ''} onChange={(id) => edit({ objective_id: id || null })} />
        <div className="row nowrap projpopdates">
          <label className="popfield grow">
            Starts
            <input className="field datefield" type="date" value={form.start} onChange={(event) => edit({ start: event.target.value })} />
          </label>
          <label className="popfield grow">
            Ends
            <input className="field datefield" {...tie.field(!!form.title.trim())} type="date" value={form.end} onChange={(event) => edit({ end: event.target.value })} />
          </label>
        </div>
        {project.state === 'active' && (
          <EstimateSlider kind="aim" label="Weekly aim" noneLabel="None" value={form.weekly_aim} onChange={(aim) => edit({ weekly_aim: aim || null })} />
        )}
        {older.length > 0 && (
          <div className="stack8">
            <h3>Earlier changes</h3>
            {older.map((entry) => (
              <div key={entry.at + entry.text} className="small">
                {entry.text}
              </div>
            ))}
          </div>
        )}
      </PopupShell>
      {closing.dialog}
    </>
  );
}
