// Where to start a task (core/startWith.ts): the line a block says until its Start is pressed, and the field it's written
// in, the same where Partly asks how much is left and in the task's popup.

import { MAX_START_WITH, startLine } from '../../../core/startWith';
import type { BlockRow } from '../../../core/queries';
import { useApp } from '../../app/store';
import '../editors/editors.css';

export function StartLine(props: { block: BlockRow }) {
  const line = startLine(props.block);
  return line && <div className="small startline">{line}</div>;
}

/**
 * One line that takes more as it's needed, so all of it can be read at any text size, and never holds a line break. On a
 * computer Enter saves: `onEnter`, or the form it's in. On phone Return only puts the keyboard away, since what else is
 * asked, such as the time left, may be under it.
 */
export function StartWithField(props: { value: string; onChange(text: string): void; onEnter?(): void }) {
  const phone = useApp().layout === 'phone';
  return (
    <label className="popfield startwith">
      Next time, start with
      <textarea
        className="field"
        rows={1}
        enterKeyHint="done"
        maxLength={MAX_START_WITH}
        value={props.value}
        onChange={(event) => props.onChange(event.target.value.replace(/\s*[\r\n]+\s*/g, ' '))}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
          event.preventDefault();
          if (phone) event.currentTarget.blur();
          else if (props.onEnter) props.onEnter();
          else event.currentTarget.form?.requestSubmit();
        }}
      />
    </label>
  );
}
