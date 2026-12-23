// Where an item went, on its card as it swipes off (swipe.ts): the place's name in its kind's look, or the state the
// item is in now. The toast says it to a screen reader, so this is hidden from one.

import { AnswerBadge } from '../../components/ds/AnswerBadge';
import { Icon } from '../../components/ds/Icon';
import type { IconName } from '../../components/ds/Icon';

export interface Went {
  look: 'project' | 'one_off' | 'practice' | 'goal' | 'backlog' | 'note' | 'skip' | 'done' | 'delete';
  /** The place's name, the kind it became, or its state. */
  text: string;
}

const ICONS: Partial<Record<Went['look'], IconName>> = { goal: 'goals', backlog: 'goals', note: 'note', skip: 'inbox', delete: 'bin' };

export function WentLabel(props: { went: Went }) {
  const { look, text } = props.went;
  const icon = ICONS[look];
  return (
    <span className={`pxwent pxwent-${look}`} aria-hidden="true">
      {look === 'done' && <AnswerBadge answer="done" />}
      {icon && <Icon name={icon} size={16} />}
      {text}
    </span>
  );
}
