// The offer of a web address in a task's name or description as one of its links, one quiet line shaped like Capture's
// offer of a day and time: the site, Add this link, and a dismiss button at its end. One address at a time; once it's
// answered, the next shows. Process's card shows it under the title, and the popup first in its Attachments.

import { Button } from '../ds/Button';
import { Fragment, useEffect, useState } from 'react';
import type { MouseEvent, Ref } from 'react';
import { protocol } from '@multiscale/config';
import { nextOffer } from '../../../core/linkOffers';
import type { FoundLink } from '../../../core/linkOffers';
import type { Attachment } from '../../../core/types';
import { Icon } from '../ds/Icon';

/**
 * The address to offer, or null: none, the task already at its most attachments, or while it's still being worked out,
 * so a line for text that has changed never shows.
 */
export function useLinkOffer(
  title: string,
  notes: string | null | undefined,
  attachments: readonly Pick<Attachment, 'kind' | 'url'>[],
  answered: readonly string[] | null | undefined,
): FoundLink | null {
  const full = attachments.length >= protocol.attachments.maxPerTask;
  const inputs = JSON.stringify([title, notes ?? '', attachments.filter((a) => a.kind === 'link').map((a) => a.url ?? ''), answered ?? []]);
  const [offer, setOffer] = useState<{ inputs: string; found: FoundLink | null } | null>(null);
  useEffect(() => {
    let live = true;
    const [t, n, urls, done] = JSON.parse(inputs) as [string, string, string[], string[]];
    void nextOffer(
      t,
      n,
      urls.map((url) => ({ url })),
      done,
    ).then((found) => live && setOffer({ inputs, found }));
    return () => void (live = false);
  }, [inputs]);
  return !full && offer?.inputs === inputs ? offer.found : null;
}

/** A long site breaks at its dots first. */
const breakable = (site: string) =>
  site.split('.').map((part, i, all) => (
    <Fragment key={i}>
      {part}
      {i < all.length - 1 && (
        <>
          .<wbr />
        </>
      )}
    </Fragment>
  ));

/** Keeps focus, and the phone's keyboard, in the field being typed in as a button is pressed, as in Capture. */
export const keepFocus = { onMouseDown: (event: MouseEvent) => event.preventDefault() };

export function LinkOffer(props: { found: FoundLink; onTake(): void; onDismiss(): void; takeRef?: Ref<HTMLButtonElement>; keepFocus?: boolean }) {
  const { site } = props.found;
  const hold = props.keepFocus ? keepFocus : {};
  return (
    <p className="linkoffer">
      <Icon name="link" size="text" />
      <span className="linkoffertext">
        <span>{breakable(site)}?</span>{' '}
        <Button ref={props.takeRef} variant="link" type="button" aria-label={`Add this link: ${site}`} onClick={props.onTake} {...hold}>
          Add this link
        </Button>
      </span>
      <button className="offerx" type="button" aria-label={`Don't offer ${site} again`} onClick={props.onDismiss} {...hold}>
        <Icon name="close" size="text" />
      </button>
    </p>
  );
}
