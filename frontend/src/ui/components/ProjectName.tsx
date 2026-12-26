// Opening a project's popup, from anywhere a project can be changed: its name as a button, as a task's is (TaskName).

import { useCallback } from 'react';
import { useNav } from '../app/nav';
import type { Project } from '../../core/types';
import './task/task.css';

export function useOpenProject() {
  const { openOverlay } = useNav();
  return useCallback((id: string) => openOverlay('project', { project: id }), [openOverlay]);
}

export function ProjectName(props: { project: Pick<Project, 'id' | 'title'> }) {
  const open = useOpenProject();
  return (
    <button className="taskname rowname" type="button" onClick={() => open(props.project.id)}>
      {props.project.title}
    </button>
  );
}
