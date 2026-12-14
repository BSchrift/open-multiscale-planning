// Pick tasks on phone: the same list as desktop under two tabs: Tasks, and Planned, which holds the week's shape and
// its tasks. The week's dates sit on the heading's row and each project's adder goes to the bottom bar's +, which adds
// to the project under the sticky name, so four tasks fit on the first screen. A one-line strip over the bottom bar
// counts what still needs you, at any scroll. Does it fit, in the top bar, shows Planned. ⋯ holds Change aims and
// Select; Select's bar takes the bottom bar's place, and the strip's.

import { useEffect, useId, useRef, useState } from 'react';
import { formatMinutes, formatWeekRange } from '../../../../core/dates';
import { Sheet } from '../../../components/Sheet';
import { useFit, useNextName } from '../WeekFit';
import { AimsPopover } from './Aims';
import { EmptyCard } from './Cards';
import { ProjectAdder, useAdding, usePickAddMenu } from './Adders';
import { needOf, NeedYou } from './NeedYou';
import { Lede, StretchLine, useOutside } from './Outside';
import { NewTimeGroup } from './NewTime';
import { OverdueLine } from './OverdueDates';
import { PickList, selectable } from './PickDesktop';
import type { PickProps } from './PickStep';
import { SelectBar, useSelection } from './Select';
import { SuggestPreview } from './Suggest';
import { WeekList, WeekShape } from './WeekShape';
import { Button } from '../../../components/ds/Button';

export function PickPhone(props: PickProps) {
  const { view } = props;
  const [tab, setTab] = useState<'projects' | 'week'>('projects');
  const [sheet, setSheet] = useState<'menu' | 'aims' | 'suggest' | null>(props.back ? 'suggest' : null);
  const sel = useSelection();
  const adder = useAdding();
  const out = useOutside(view, props.week);
  const descId = useId();
  const namesId = useId();
  const need = needOf(view);
  useNextName({ label: need.words.next, ...(need.words.n ? { describedBy: namesId } : {}) });
  // The project in view: the first one still showing at the top of the list as it scrolls. At the accessibility text
  // sizes the flow pane scrolls instead, with the list's top going out of view above the screen's.
  const [inView, setInView] = useState<string | undefined>(undefined);
  useEffect(() => {
    const list = root.current;
    const pane = list?.closest('.flowpane');
    if (!list) return;
    const onScroll = () => {
      const top = Math.max(list.getBoundingClientRect().top, pane?.getBoundingClientRect().top ?? 0);
      const section = [...list.querySelectorAll<HTMLElement>('.pproj[data-project]')].find((c) => c.getBoundingClientRect().bottom > top + 48);
      setInView(section?.dataset.project);
    };
    for (const el of [list, pane]) el?.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      for (const el of [list, pane]) el?.removeEventListener('scroll', onScroll);
    };
  }, []);
  usePickAddMenu(props, adder, inView ?? view.projects.find((s) => s.listed && out.visible(s))?.plan.project.id, () => {
    sel.exit();
    setTab('projects');
  });
  const root = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const empty = view.projects.length === 0 && view.pastEnd.length === 0;
  const n = view.planned.length;
  useFit(null, () => {
    setTab('week');
    root.current?.scrollTo?.({ top: 0 });
  });
  const rows = selectable(props, out);
  useEffect(() => {
    if (sel.on) root.current?.querySelector<HTMLElement>('.selbox')?.focus();
  }, [sel.on]);
  const closeSheet = () => {
    setSheet(null);
    props.back?.done();
  };
  const list = { ...props, phone: true, select: sel, adder, out };
  const projectAdder = <ProjectAdder {...props} adder={adder} onAdded={(id) => adder.setAdding({ kind: 'task', project: id })} />;

  return (
    <>
      <div ref={root} className="scroll pkscroll">
        <div className="pkhead">
          <div className="pkt">
            <span className="small strong">{formatWeekRange(props.week)}</span>
            <h2 aria-describedby={props.tags.statusId}>Pick tasks</h2>
          </div>
          {view.hintMin > 0 && (
            <Button type="button" aria-haspopup="dialog" onClick={() => setSheet('suggest')}>
              Add suggested {formatMinutes(view.hintMin)}
            </Button>
          )}
          <button ref={moreRef} className="pkmore" type="button" aria-haspopup="dialog" aria-label="More: change aims, select" onClick={() => setSheet('menu')}>
            ⋯
          </button>
        </div>
        {props.tags.slot}
        <div className="seg" role="group" aria-label="Show">
          <button type="button" aria-pressed={tab === 'projects'} onClick={() => setTab('projects')}>
            Tasks
          </button>
          <button type="button" aria-pressed={tab === 'week'} aria-label={`Planned, ${n} ${n === 1 ? 'task' : 'tasks'}`} onClick={() => setTab('week')}>
            Planned · {n}
          </button>
        </div>
        {tab === 'week' ? (
          <>
            <WeekShape {...props} phone preview={{ project: 0, oneOff: 0 }} />
            <WeekList {...props} />
          </>
        ) : (
          <>
            {props.tags.nothing && <p className="small quiet">{props.tags.nothing}</p>}
            <OverdueLine {...list} />
            <NewTimeGroup {...list} />
            <Lede view={view} out={out} phone descId={descId} />
            <StretchLine view={view} />
            {empty && <EmptyCard>{projectAdder}</EmptyCard>}
            <PickList {...list} descId={descId} />
            {!empty && !sel.on && <div className="addline">{projectAdder}</div>}
          </>
        )}
        <div className="sr" role="status">
          {props.said}
        </div>
      </div>
      {!sel.on && <NeedYou {...props} phone />}
      <span id={namesId} className="sr">
        {need.names}
      </span>

      {sel.on && (
        <SelectBar
          {...props}
          rows={rows}
          sel={sel}
          phone
          onCancel={() => {
            sel.exit();
            moreRef.current?.focus();
          }}
        />
      )}

      {sheet === 'suggest' && <SuggestPreview {...props} phone onClose={closeSheet} />}
      {sheet === 'aims' && <AimsPopover {...props} phone onClose={closeSheet} />}
      {sheet === 'menu' && (
        <Sheet key="menu" label="More" onClose={closeSheet}>
          <Button type="button" onClick={() => setSheet('aims')}>
            Change aims for this week
          </Button>
          <Button
           
            type="button"
            onClick={() => {
              closeSheet();
              setTab('projects');
              sel.start();
            }}
          >
            Select
          </Button>
          <Button type="button" onClick={closeSheet}>
            Close
          </Button>
        </Sheet>
      )}
    </>
  );
}
