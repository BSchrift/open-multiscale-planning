// Words shown short that a screen reader needs in full, such as '4h 30m', which it would read as hours and metres. For
// text that names no control; a control says its full words in its own name.

export function Said(props: { shown: string; said: string }) {
  return (
    <>
      <span aria-hidden="true">{props.shown}</span>
      <span className="sr">{props.said}</span>
    </>
  );
}
