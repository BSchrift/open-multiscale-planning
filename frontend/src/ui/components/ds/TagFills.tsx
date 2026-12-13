// The fill behind tag words in a text field, such as Capture's line and the two searches (decision 20). The field
// keeps its own letters, in ink, with the native caret, selection, autocorrect, dictation and undo; under it a layer
// holds the same text in the same box, its letters see-through, with each tag word's pill fill drawn behind it. Nothing
// is drawn while text is still being composed (kana, dictation, an autocorrect preview), and the caller decides which
// words get a fill: a tag it has, say, not every #word.

import { useEffect, useRef, useState } from 'react';
import type { ReactElement } from 'react';
import { tagWords } from '../../../core/tags';
import type { TagColour } from '../../../core/tags';

export function TagFills(props: {
  /** The field's text, as it holds it. */
  value: string;
  /** A tag word's colour, or null to leave it plain. */
  colourOf(tag: string): TagColour | null;
  /** The field's own classes, which the layer takes so its box, padding and type match the field's to the pixel. */
  fieldClass: string;
  /** The field: an input or a textarea with fieldClass and tagfillsfield. A textarea should grow rather than scroll. */
  children: ReactElement;
}) {
  const { value } = props;
  const wrap = useRef<HTMLDivElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const [composing, setComposing] = useState(false);
  const [line, setLine] = useState(true);

  // A one-line field scrolls sideways as the caret runs past its end, so the layer follows it.
  useEffect(() => {
    const field = wrap.current?.querySelector<HTMLInputElement | HTMLTextAreaElement>('input, textarea');
    if (!field) return;
    setLine(field.tagName === 'INPUT');
    const follow = () => {
      if (!layer.current) return;
      layer.current.scrollLeft = field.scrollLeft;
      layer.current.scrollTop = field.scrollTop;
    };
    follow();
    const events = ['scroll', 'input', 'select', 'keyup'];
    for (const e of events) field.addEventListener(e, follow);
    return () => {
      for (const e of events) field.removeEventListener(e, follow);
    };
  }, [value]);

  const parts: ReactElement[] = [];
  let at = 0;
  if (!composing) {
    for (const word of tagWords(value)) {
      const colour = props.colourOf(word.tag);
      if (!colour) continue;
      parts.push(<span key={`t${at}`}>{value.slice(at, word.start)}</span>);
      parts.push(
        <span key={`w${word.start}`} className={`tagfill tag-${colour}`}>
          {value.slice(word.start, word.end)}
        </span>,
      );
      at = word.end;
    }
  }
  return (
    <div ref={wrap} className="tagfills" onCompositionStart={() => setComposing(true)} onCompositionEnd={() => setComposing(false)}>
      <div ref={layer} className={`${props.fieldClass} tagfillslayer${line ? ' line' : ''}`} aria-hidden="true">
        <span>
          {parts}
          {value.slice(at)}
        </span>
      </div>
      {props.children}
    </div>
  );
}
