// A week's planned time against its free time, in one line with the Meter: '3h 40m planned · 86h 50m free', or
// '3h 40m planned · 2h over' with the warning icon. Desktop Week's head and the phone strip's footer both say it.

import { numbersWords } from '../../../core/weekNumbers';
import type { WeekNumbers } from '../../../core/weekNumbers';
import { Icon } from '../ds/Icon';
import { Meter } from '../ds/Meter';
import './week.css';

export function WeekSum(props: { numbers: WeekNumbers }) {
  const { planned, free } = props.numbers;
  const words = numbersWords(props.numbers);
  return (
    <span className="weeksum">
      <Meter
        bare
        label="The week's time"
        value={planned.total}
        total={Math.max(0, planned.total + free)}
        valueWord="planned"
        parts={[
          { kind: 'project', value: planned.project },
          { kind: 'practice', value: planned.practice },
          { kind: 'oneoff', value: planned.one_off },
        ]}
      />
      {free < 0 ? (
        <span>
          {words.planned} ·{' '}
          <span className="weekover">
            <Icon name="warning" size={16} className="fwarn" />
            {words.free}
          </span>
        </span>
      ) : (
        <span>{`${words.planned} · ${words.free}`}</span>
      )}
    </span>
  );
}
