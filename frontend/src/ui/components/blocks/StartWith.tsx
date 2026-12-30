// Where to start a task (core/startWith.ts): the line a block says until its Start is pressed, and the field it's written
// in, the same where Partly asks how much is left and in the task's popup.

import type { ComponentPropsWithRef } from 'react';
import { MAX_START_WITH, startLine } from '../../../core/startWith';
import type { BlockRow } from '../../../core/queries';

export function StartLine(props: { block: BlockRow }) {
  const line = startLine(props.block);
  return line && <div className="small startline">{line}</div>;
}

export function StartWithField(props: Omit<ComponentPropsWithRef<'input'>, 'onChange'> & { onChange(text: string): void }) {
  return (
    <label className="popfield startwith">
      Next time, start with
      <input {...props} className="field" maxLength={MAX_START_WITH} onChange={(event) => props.onChange(event.target.value)} />
    </label>
  );
}
