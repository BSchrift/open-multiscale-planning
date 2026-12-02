// What's new in the iPhone app: one file per line in whatsNew/, so changes made side by side never edit the same file.
// Each iPhone shows the lines it hasn't seen once, the first time an update with them runs (docs/releasing.md, "What's
// new").
//
// A pull request that changes what someone can do on the iPhone adds a file named by the UTC minute it was written, from
// `date -u +%Y%m%d%H%M`, such as whatsNew/202612011530.txt. It holds one plain sentence in the app's voice: sentence
// case, what the person can now do, no jargon, no pull request numbers. The name is the line's id: ids are never reused
// or changed. The first lines were numbered 1 to 23. core/whatsNew.test.ts checks the rules.

import { entriesFromFiles } from './core/whatsNew';

export const WHATS_NEW = entriesFromFiles(import.meta.glob<string>('./whatsNew/*.txt', { eager: true, query: '?raw', import: 'default' }));
