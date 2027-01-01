// What's on your mind?, first run's last page, and shown again with the tutorial that begins there. What's typed is kept on this
// device till it's saved, as connecting Google Calendar can leave the page and come back to it.

import { useEffect, useRef, useState } from 'react';
import { newId } from '../../../core/records';
import type { Layout } from '../../app/registry';
import { useApp, useStickyState } from '../../app/store';
import { Button } from '../../components/ds/Button';
import { ListRow } from '../../components/ds/Layout';
import { linesOf, saveLeft, TYPED, TYPING } from './thoughts';
import type { Thought } from './thoughts';

/** What's typed so far. It goes to the Inbox whichever way they leave: by a press, which takes it all, or as the page goes. */
export function useMind() {
  const { db, clock } = useApp();
  const [title, setTitle] = useStickyState(TYPING, '');
  const [items, setItems] = useStickyState<Thought[]>(TYPED, []);
  const withLines = (text: string): Thought[] => [...items, ...linesOf(text).map((line) => ({ id: newId(clock), text: line }))];
  // The app can come without a press, as when signing in brings an account set up before.
  const here = useRef(false);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
      // Development runs this once as the page comes, too, and it's still there.
      queueMicrotask(() => void (here.current || saveLeft(db, clock)));
    };
  }, [db, clock]);
  return {
    title,
    setTitle,
    items,
    setItems,
    withLines,
    /** All of it, the line being typed with the rest, and kept so until it's saved. */
    take() {
      const all = withLines(title);
      setItems(all);
      setTitle('');
      return all;
    },
  };
}

/** Where they go next: planning the week, Plan to set up goals, or nowhere more. */
export type Then = 'planning' | 'goals' | null;

export function Mind(props: ReturnType<typeof useMind> & { layout: Layout; ready: boolean; onBack(): void; onDone(then: Then): void }) {
  const { title, setTitle, items, setItems, withLines, layout, ready, onBack, onDone } = props;
  const field = useRef<HTMLInputElement>(null);
  const [said, setSaid] = useState('');
  const btn = { className: layout === 'phone' ? 'grow' : undefined };
  const addLines = (text: string) => {
    const lines = linesOf(text);
    if (!lines.length) return;
    setItems(withLines(text));
    setSaid(lines.length === 1 ? `Added ${lines[0]}` : `${lines.length} added`);
  };
  const add = () => {
    addLines(title);
    setTitle('');
    field.current?.focus();
  };
  return (
    <form
      className="stack"
      onSubmit={(event) => {
        event.preventDefault();
        add();
      }}
    >
      {/* The last step focuses its field, which the question names. */}
      <h1 id="mind-q">
        What's on your mind?
      </h1>
      <div className="mindadd" data-tour="mind-add">
        <input
          ref={field}
          className="field"
          aria-labelledby="mind-q"
          value={title}
          enterKeyHint="enter"
          onChange={(event) => setTitle(event.target.value)}
          // Return in an empty field starts planning, as the filled button suggests; the form's Add is disabled then.
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || event.nativeEvent.isComposing || title.trim() || !ready) return;
            event.preventDefault();
            onDone('planning');
          }}
          onPaste={(event) => {
            const text = event.clipboardData.getData('text');
            if (!text.includes('\n')) return;
            event.preventDefault();
            addLines(text);
          }}
          autoFocus
        />
        <Button type="submit" disabled={!title.trim()}>
          Add
        </Button>
      </div>
      {items.length > 0 && (
        // WebKit drops a list's role when its bullets are hidden, so the role is given back.
        <ul className="card mindlist" role="list" aria-label="On your mind">
          {items.map((item) => (
            <li key={item.id}>
              <ListRow
                title={item.text}
                trailing={
                  <Button
                    variant="icon"
                    className="plain"
                    icon="close"
                    type="button"
                    label={`Remove ${item.text}`}
                    onClick={() => {
                      setItems(items.filter((x) => x.id !== item.id));
                      setSaid(`Removed ${item.text}`);
                      field.current?.focus();
                    }}
                  />
                }
              />
            </li>
          ))}
        </ul>
      )}
      <div className="sr" role="status" aria-live="polite">
        {said}
      </div>
      <div className="row">
        <Button {...btn} type="button" data-tour-to="hours" onClick={onBack}>
          Back
        </Button>
        <Button {...btn} variant="primary" type="button" disabled={!ready} onClick={() => onDone('planning')}>
          Start planning
        </Button>
      </div>
      <div className="row mindother">
        <Button variant="quiet" type="button" onClick={() => onDone(null)}>
          Skip
        </Button>
        <Button variant="quiet" type="button" onClick={() => onDone('goals')}>
          Set up goals myself
        </Button>
      </div>
    </form>
  );
}
