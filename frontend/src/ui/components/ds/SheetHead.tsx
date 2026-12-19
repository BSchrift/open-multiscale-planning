// A sheet's or dialog's head (docs/design.md): its title at Heading in ink and the way out. On phone a grabber sits
// above, the title centred and the word Close at the trailing edge; on desktop the title starts the row and Close, a
// chrome × named Close, ends it. `close: 'icon'` keeps the × on phone too.

import { useApp } from '../../app/store';
import { Button } from './Button';

export function SheetHead(props: { title: string; id?: string; onClose(): void; close?: 'word' | 'icon' }) {
  const { layout } = useApp();
  const phone = layout === 'phone';
  const word = phone && (props.close ?? 'word') === 'word';
  return (
    <div className={`sheethead${phone ? ' phone' : ''}`}>
      {phone && <span className="grabber" aria-hidden="true" />}
      <h2 id={props.id}>{props.title}</h2>
      {word ? (
        <Button variant="quiet" className="sheetclose" onClick={props.onClose}>
          Close
        </Button>
      ) : (
        <Button variant="chrome" icon="close" label="Close" className="sheetclose" onClick={props.onClose} />
      )}
    </div>
  );
}
