// An editor's foot: the ActionBar, Cancel then the one primary at the end. On phone, where every editor is a sheet, it's
// pinned to the sheet's foot, so Save stays in reach while the fields scroll.

import type { ComponentProps } from 'react';
import { useApp } from '../../app/store';
import { ActionBar, PinnedBar } from '../ds/Bars';

export function EditorBar(props: ComponentProps<typeof ActionBar>) {
  const { layout } = useApp();
  const bar = <ActionBar {...props} />;
  return layout === 'phone' ? <PinnedBar edge="bottom">{bar}</PinnedBar> : bar;
}
