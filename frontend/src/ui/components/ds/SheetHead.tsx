// A sheet's or dialog's head (docs/design.md), which Sheet draws from its title: the title at Heading in ink and the way
// out. On phone a grabber sits above, the title centred and the word Close at the trailing edge, and the whole head drags
// the sheet down to close it; on desktop the title starts the row and a × named Close ends it. `close: 'icon'` keeps the
// × on phone too. At the largest text every head is one line, as on desktop, so a sheet's field and its buttons both fit
// above the keyboard.

import { useLargeText } from '../../app/largeText';
import { useApp } from '../../app/store';
import { dragToClose } from '../dragToClose';
import { Button } from './Button';

export function SheetHead(props: { title: string; id?: string; onClose(): void; close?: 'word' | 'icon' }) {
  const { layout } = useApp();
  const phone = layout === 'phone';
  const large = useLargeText();
  const word = phone && !large && (props.close ?? 'word') === 'word';
  return (
    <div
      className={`sheethead${phone ? ' phone' : ''}`}
      // Not from Close: a press there is a tap on it.
      onPointerDown={phone ? (event) => !(event.target as Element).closest('button') && dragToClose(event, props.onClose) : undefined}
    >
      {phone && <span className="grabber" aria-hidden="true" />}
      <h2 id={props.id}>{props.title}</h2>
      {word ? (
        <Button variant="quiet" type="button" className="sheetclose" onClick={props.onClose}>
          Close
        </Button>
      ) : (
        <Button variant="icon" type="button" icon="close" label="Close" className="sheetclose" onClick={props.onClose} />
      )}
    </div>
  );
}
