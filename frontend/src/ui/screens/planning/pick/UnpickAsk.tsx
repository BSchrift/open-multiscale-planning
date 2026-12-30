// Taking a task out of the week while it has blocks still to come asks once: take them off the calendar too, the
// default and Enter's choice, or keep them. Esc changes nothing. On desktop it hangs under what was pressed; on phone
// it's a sheet, as "Schedule both at the same time?" is. The task popup asks it too, as Save changes a task's week.

import { useState } from 'react';
import type { ReactNode } from 'react';
import { useApp } from '../../../app/store';
import { Hanging } from '../../../components/blocks/BothAsk';
import { Button } from '../../../components/ds/Button';
import { Sheet } from '../../../components/Sheet';

export type UnpickAnswer = 'take' | 'keep' | 'cancel';

interface Question {
  /** The task's title, or "2 tasks". */
  what: string;
  blocks: number;
  many: boolean;
  /** From the task popup, what it's called and what keeping the blocks is, with Cancel, as the popup is still behind it. */
  words?: { label: string; keep: string } | undefined;
  answer(a: UnpickAnswer): void;
}

/** Asks, and resolves to the answer. `asking` is the question while it's open, to draw anywhere in the step. */
export function useUnpickAsk(): { ask(what: string, blocks: number, many: boolean, words?: Question['words']): Promise<UnpickAnswer>; asking: ReactNode } {
  const [open, setOpen] = useState<Question | null>(null);
  const ask = (what: string, blocks: number, many: boolean, words?: Question['words']) =>
    new Promise<UnpickAnswer>((resolve) =>
      setOpen({
        what,
        blocks,
        many,
        words,
        answer: (a) => {
          setOpen(null);
          resolve(a);
        },
      }),
    );
  return { ask, asking: open && <UnpickQuestion {...open} /> };
}

function UnpickQuestion(props: Question) {
  const { layout } = useApp();
  const phone = layout === 'phone';
  const label = props.words?.label ?? `Remove ${props.what} from this week`;
  const whose = props.many ? 'their' : 'its';
  const body = (
    <div className={phone ? 'stack8' : 'row'}>
      {props.words && (
        <Button size="compact" className={phone ? 'grow' : undefined} type="button" onClick={() => props.answer('cancel')}>
          Cancel
        </Button>
      )}
      <Button size="compact" className={phone ? 'grow' : undefined} type="button" onClick={() => props.answer('keep')}>
        {props.words?.keep ?? (props.blocks === 1 ? 'Keep it' : 'Keep them')}
      </Button>
      <Button
        variant="primary"
        size="compact"
        className={phone ? 'grow' : undefined}
        type="button"
        autoFocus
        // Not one still held down from what asked.
        onKeyDown={(e) => e.key === 'Enter' && e.repeat && e.preventDefault()}
        onClick={() => props.answer('take')}
      >
        {props.blocks === 1 ? `Take ${whose} block off too` : `Take ${whose} ${props.blocks} blocks off too`}
      </Button>
    </div>
  );
  if (phone) {
    return (
      <Sheet label={label} className="bothsheet" onClose={() => props.answer('cancel')}>
        <h2>{label}</h2>
        {body}
      </Sheet>
    );
  }
  return (
    <Hanging label={label} onClose={() => props.answer('cancel')}>
      {body}
    </Hanging>
  );
}
