// Process's keys, which no button shows any more: a short legend under the desktop card's choices, which follows the
// filled button, and All keys, every key in four groups. A key needs Option or Alt held until Settings makes single keys
// work, and still inside a field, so each shows with what it needs: ⌥ on a Mac, Alt+ elsewhere.

import { keyText } from '../../components/Menu';
import { Icon } from '../../components/ds/Icon';
import type { ReactNode } from 'react';
import { Sheet } from '../../components/Sheet';

/** A key as aria-keyshortcuts names it: alone too once Settings makes single keys work. */
export const keyshortcuts = (k: string, alone: boolean) => (alone ? `${k} Alt+${k}` : `Alt+${k}`);

/** A key as its cap shows it, with what it needs held. */
export const capText = (k: string, alone: boolean) => (alone ? k : keyText(`Alt+${k}`));

/** One quiet line of keys and what each does. Each control names its own key, so screen readers skip the line. */
export function Legend(props: { keys: readonly (readonly [cap: string, label: string])[] }) {
  return (
    <div className="pxlegend" aria-hidden="true">
      {props.keys.map(([cap, label]) => (
        <span key={label}>
          <kbd className="keycap">{keyFace(cap)}</kbd>
          {label}
        </span>
      ))}
    </div>
  );
}

/** A key's face on its cap: a trailing Return as its icon after any modifiers, the rest as text. */
export function keyFace(k: string): ReactNode {
  if (!k.endsWith('↩')) return k;
  return (
    <>
      {k.slice(0, -1)}
      <Icon name="return" size={16} />
    </>
  );
}

/** The keys whose caps are a glyph or short word, as a screen reader should say them. */
const SAID: Record<string, string> = { '↩': 'Return', esc: 'Escape' };

/** Every key, in four groups: the item, where it goes, finishing it, and around the card. */
export function AllKeys(props: { cap(k: string): string; week: readonly [key: string, label: string][]; later?: boolean; onClose(): void }) {
  const { cap } = props;
  const undo = /Mac/.test(navigator.userAgent) ? '⌘Z' : 'Ctrl+Z';
  const groups: [string, [string, string][]][] = [
    [
      'The item',
      [
        [cap('E'), 'Edit the title'],
        [cap('T'), 'Add tags'],
      ],
    ],
    [
      'Where it goes',
      [
        ['↩', 'Choose a place, then add it'],
        ...props.week.map(([k, label]): [string, string] => [cap(k), label]),
        [cap('U'), 'Change the milestone'],
        [cap('M'), 'Add milestone'],
        [cap('B'), 'A goal, no project'],
        [`${cap('1')} to 9`, 'A goal, in the list of goals'],
        [cap('K'), 'Save as a note'],
        [cap('P'), 'Add practice'],
        [cap('G'), 'Add goal'],
      ],
    ],
    [
      'Done with it',
      [
        [cap('S'), 'Skip'],
        [cap('F'), 'Mark done'],
        ...(props.later ? [[cap('L'), 'Later'] as [string, string]] : []),
        [cap('D'), 'Delete'],
      ],
    ],
    [
      'Around the card',
      [
        [cap('Z'), 'Undo'],
        [undo, 'Undo'],
        [cap('H'), 'All keys'],
        ['esc', 'Close a list or form'],
      ],
    ],
  ];
  return (
    <Sheet label="All keys" title="All keys" className="pxallkeys" onClose={props.onClose}>
      <div className="pxkeygroups">
        {groups.map(([title, keys]) => (
          <section key={title} aria-label={title}>
            <h3 className="pkhead">{title}</h3>
            <dl className="pxkeys">
              {keys.map(([k, what]) => (
                <div key={`${k} ${what}`}>
                  <dt>
                    <kbd className="keycap">
                      {SAID[k] ? (
                        <>
                          <span aria-hidden="true">{keyFace(k)}</span>
                          <span className="sr">{SAID[k]}</span>
                        </>
                      ) : (
                        k
                      )}
                    </kbd>
                  </dt>
                  <dd>{what}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </Sheet>
  );
}
