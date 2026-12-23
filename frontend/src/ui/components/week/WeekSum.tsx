// A week's planned time against its free time, in one line with the fit bar: '3h 40m planned · 86h 50m free', or
// '3h 40m planned · 2h over' with the warning icon. Desktop Week's title row and the phone strip's footer both say it.

import { fitState, numbersWords } from '../../../core/weekNumbers';
import type { WeekNumbers } from '../../../core/weekNumbers';
import { Icon } from '../ds/Icon';
import { FitBar } from './FitBar';
import './week.css';

export function WeekSum(props: { numbers: WeekNumbers }) {
  const n = props.numbers;
  const words = numbersWords(n);
  return (
    <span className="weeksum">
      <FitBar numbers={n} state={fitState(n, false)} />
      {n.free < 0 ? (
        <span>
          {words.planned} ·{' '}
          <span className="weekover">
            <Icon name="warning" size="text" className="fwarn" />
            {words.rest}
          </span>
        </span>
      ) : (
        <span>{`${words.planned} · ${words.rest}`}</span>
      )}
    </span>
  );
}
