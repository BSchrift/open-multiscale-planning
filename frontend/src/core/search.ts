// One matcher for every search in the app, and the search list that Search reads (the full-text search spec). Text is
// compared folded, so case and accents don't count, and each word typed must start a word of the item: "fen" finds
// "Fix the fence", not "offense". In scripts written without spaces, such as Chinese or Japanese, a word matches
// anywhere. A #word for a tag someone has narrows to that tag, as the tags spec has it.
//
// The search list holds every live task's, note's and repeat finish's words, folded, in memory only: nothing is stored
// or synced. It's built by one read the first time it's used, then patched by the ids each change names (records.ts),
// one refresh at a time, and none while a first sync is landing. Dropped, it builds again when next used.

import { backlogGoal, isBacklog } from './backlog';
import type { Db, DbChange } from './db';
import { folded } from './memos';
import { searchRows } from './queries';
import type { SearchRow } from './queries';
import { tagsOf, tagWords } from './tags';
import type { Instant, LocalDate } from './types';

const ASCII = /^[\x00-\x7f]*$/;

/**
 * A text's words as the matcher reads them: folded, each after a space, so a space and a word typed find its start.
 * Plain ASCII, most of what's written, skips the Unicode folding, which is most of the search list's making.
 */
export function words(text: string | null | undefined): string {
  if (!text) return '';
  const spaced = ASCII.test(text) ? ` ${text.toLowerCase()}`.replace(/[^a-z0-9]+/g, ' ') : ` ${folded(text)}`.replace(/[^\p{L}\p{N}]+/gu, ' ');
  return spaced.endsWith(' ') ? spaced.slice(0, -1) : spaced;
}

/** Scripts written without spaces between words, where a word typed matches anywhere. */
const UNSPACED = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}\p{sc=Myanmar}]/u;

/** What a word typed is looked for as in a text's words(): its start, after a space, or anywhere in an unspaced script. */
const needle = (word: string) => (UNSPACED.test(word) ? word : ` ${word}`);

/** A search as typed. */
export interface Query {
  /** Each #word typed for a tag someone has. */
  tags: string[];
  /** The rest, folded, word by word. */
  words: string[];
}

/**
 * Reads what's typed: each #word for a tag in known is that tag, and the rest is words to find. A #word for no tag stays
 * a word, so "C# #region" finds what it says.
 */
export function readQuery(typed: string, known: readonly string[] = []): Query {
  const tags: string[] = [];
  let text = '';
  let at = 0;
  for (const word of tagWords(typed)) {
    if (!known.includes(word.tag)) continue;
    if (!tags.includes(word.tag)) tags.push(word.tag);
    text += `${typed.slice(at, word.start)} `;
    at = word.end;
  }
  return { tags, words: words(text + typed.slice(at)).split(' ').filter(Boolean) };
}

/** A search for a screen's own list. */
export interface Matcher {
  readonly query: Query;
  /** Nothing typed, so everything matches. */
  readonly empty: boolean;
  /** Whether an item has every tag typed, and every word typed starts a word of one of its texts or tags. */
  test(texts: readonly (string | null | undefined)[], tags?: readonly string[] | null): boolean;
  /** Whether every word typed starts a word of one of these, each already as words() gives it. */
  among(fields: readonly string[]): boolean;
}

export function matcher(typed: string, known: readonly string[] = []): Matcher {
  const query = readQuery(typed, known);
  const needles = query.words.map(needle);
  const among = (fields: readonly string[]) => needles.every((n) => fields.some((f) => f.includes(n)));
  return {
    among,
    query,
    empty: !needles.length && !query.tags.length,
    test(texts, tags) {
      const own = tags ?? [];
      if (!query.tags.every((tag) => own.includes(tag))) return false;
      if (!needles.length) return true;
      return among([...texts.map(words), words(own.join(' '))]);
    },
  };
}

/** Where the words searched for match in a text as written, as [start, end) pairs in order, for the bold. */
export function marks(text: string, query: Query): [number, number][] {
  if (!query.words.length) return [];
  // Each folded character's place in the text as written, so a match maps back across accents and ligatures.
  let f = '';
  const starts: number[] = [];
  const ends: number[] = [];
  let i = 0;
  for (const char of text) {
    const c = folded(char);
    // A mark on its own belongs to the character before it.
    if (!c && ends.length) ends[ends.length - 1] = i + char.length;
    for (let k = 0; k < c.length; k++) {
      starts.push(i);
      ends.push(i + char.length);
    }
    f += c;
    i += char.length;
  }
  const found: [number, number][] = [];
  for (const word of query.words) {
    const anywhere = UNSPACED.test(word);
    for (let at = f.indexOf(word); at >= 0; at = f.indexOf(word, at + 1)) {
      if (anywhere || at === 0 || /[^\p{L}\p{N}]/u.test(f[at - 1]!)) found.push([starts[at]!, ends[at + word.length - 1]!]);
    }
  }
  found.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  // One range where two words overlap, as "fen" and "fence" do.
  const out: [number, number][] = [];
  for (const [s, e] of found) {
    const last = out[out.length - 1];
    if (last && s <= last[1]) last[1] = Math.max(last[1], e);
    else out.push([s, e]);
  }
  return out;
}

export type SearchKind = 'task' | 'note' | 'done';
/** A task's state: open, an unsorted Inbox item, done or cancelled. */
export type SearchState = 'open' | 'inbox' | 'done' | 'cancelled';

interface Entry {
  id: string;
  kind: SearchKind;
  state: SearchState | null;
  /** An open task's next date, a note's saved day, or when a task was done or cancelled. */
  day: LocalDate | Instant | null;
  /** The goal, project or practice it lives in, whose name finds it too. */
  home: string | null;
  /** A repeat finish's task, whose words find it. */
  of: string | null;
  tags: readonly string[];
  /** Its title's, description's or body's, and tags' words. */
  t: string;
  b: string;
  g: string;
}

/** A goal, project or practice to find by name beside the list, from what the screen already read. */
export interface Place {
  id: string;
  type: 'objective' | 'project' | 'practice';
  title: string;
}

export interface Hit {
  id: string;
  kind: SearchKind | 'place';
  state: SearchState | null;
  day: LocalDate | Instant | null;
  home: string | null;
  of: string | null;
  /** Its task's or note's tags: none for a place. */
  tags: readonly string[];
  /** Every word typed is in its title, so its row needs no line showing where. */
  inTitle: boolean;
  score: number;
}

/** A kind's hits, best first. */
export interface Group {
  kind: SearchKind | 'place';
  hits: Hit[];
}

const GROUPS: readonly Group['kind'][] = ['task', 'note', 'done', 'place'];
const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
/** Ties within a group: open tasks soonest first, notes and done ones newest first, places by name. */
const TIES: Record<Group['kind'], (a: Hit, b: Hit) => number> = {
  // shortcut: the newest made stands in for the newest changed, since the list keeps no clocks; read them if it misleads.
  task: (a, b) => (a.day ? (b.day ? byText(a.day, b.day) : -1) : b.day ? 1 : 0) || byText(b.id, a.id),
  note: (a, b) => byText(b.day ?? '', a.day ?? '') || byText(b.id, a.id),
  done: (a, b) => byText(b.day ?? '', a.day ?? '') || byText(b.id, a.id),
  place: () => 0,
};

export class SearchList {
  private entries: Map<string, Entry> | null = null;
  /** Each goal's, project's and practice's name, as words. */
  private homes = new Map<string, string>();
  private pending = new Set<string>();
  /** A change named no records, or came while a first sync was landing, so the next refresh reads everything. */
  private stale = false;
  private landing = false;
  private refreshing: Promise<void> | null = null;
  /** Counts drops, so a refresh under way when the list was dropped keeps nothing. */
  private generation = 0;

  constructor(private readonly db: Db) {
    db.subscribe((change) => this.changed(change));
  }

  private changed(change: DbChange): void {
    if (!this.entries && !this.refreshing) return;
    // A sync's status changes no record, and comes as a sync ends, so whatever pages a landing brought are all in.
    if (change.source === 'status') {
      this.landing = false;
      return;
    }
    if (change.source === 'remote') this.landing = !!change.landing;
    if (change.landing || !change.ids) this.stale = true;
    else for (const id of change.ids) this.pending.add(id);
  }

  /** Resolves once the list holds every change so far: built on first use, then patched. Only one refresh runs at a time. */
  async ready(): Promise<void> {
    while (this.refreshing) await this.refreshing;
    if (this.entries && (this.landing || (!this.stale && !this.pending.size))) return;
    this.refreshing = this.refresh().finally(() => (this.refreshing = null));
    await this.refreshing;
  }

  /** Lets go of the list, as the phone does going to the background. The next ready() builds it again. */
  drop(): void {
    this.generation++;
    this.entries = null;
    this.homes = new Map();
    this.pending.clear();
    this.stale = false;
  }

  private async refresh(): Promise<void> {
    const generation = this.generation;
    const all = !this.entries || this.stale;
    const ids = all ? undefined : [...this.pending];
    this.pending.clear();
    this.stale = false;
    const rows = await searchRows(this.db, ids);
    if (generation !== this.generation) return;
    const entries = all ? new Map<string, Entry>() : this.entries!;
    if (all) this.homes = new Map();
    for (const id of ids ?? []) entries.delete(id);
    for (const row of rows) {
      if (row.deleted) {
        this.homes.delete(row.id);
        continue;
      }
      if (row.type === 'objective' || row.type === 'project' || row.type === 'practice') this.homes.set(row.id, words(row.title));
      const entry = toEntry(row);
      if (entry) entries.set(row.id, entry);
    }
    this.entries = entries;
  }

  /** The text the list holds, in megabytes as JavaScript keeps it, two bytes a character: WebKit tells a page no heap size. */
  heldMb(): number {
    let chars = 0;
    for (const e of this.entries?.values() ?? []) chars += e.t.length + e.b.length + e.g.length;
    for (const h of this.homes.values()) chars += h.length;
    return Math.round((chars * 2) / 104857.6) / 10;
  }

  private homeWords(id: string | null): string {
    if (!id) return '';
    return this.homes.get(isBacklog({ id }) ? backlogGoal({ id }) : id) ?? '';
  }

  /**
   * What matches what's typed, in groups: open tasks, notes, done ones, then the places given, which go first when one's
   * name starts with what's typed. Each group is ranked: every word in the title first, then a title starting with
   * what's typed, then a match in its tags, then in its description, body or home. Empty until ready() has built it.
   */
  find(typed: string, known: readonly string[] = [], places: readonly Place[] = []): Group[] {
    const query = readQuery(typed, known);
    if (!this.entries || (!query.words.length && !query.tags.length)) return [];
    const needles = query.words.map(needle);
    const phrase = needles.length ? needle(query.words.join(' ')) : null;
    const score = (e: Pick<Entry, 't' | 'b' | 'g' | 'home'>, tags: readonly string[]) => {
      if (!query.tags.every((tag) => tags.includes(tag))) return null;
      let title = 0;
      let titleOrTags = 0;
      for (const n of needles) {
        if (e.t.includes(n)) title++;
        else if (e.g.includes(n)) titleOrTags++;
        else if (!e.b.includes(n) && !this.homeWords(e.home).includes(n)) return null;
      }
      const inTitle = title === needles.length;
      return { inTitle, score: (inTitle ? 4 : 0) + (phrase && e.t.startsWith(phrase) ? 2 : 0) + (title + titleOrTags === needles.length ? 1 : 0) };
    };
    const groups = new Map<Group['kind'], Hit[]>(GROUPS.map((kind) => [kind, []]));
    for (const e of this.entries.values()) {
      const source = e.of ? this.entries.get(e.of) : e;
      // A one-time task's finish is on the task as well as in its completion, so the task alone stands for it.
      if (!source || (e.of && source.state === 'done' && source.day === e.day)) continue;
      const s = score(source, source.tags);
      if (s) groups.get(e.kind)!.push({ id: e.id, kind: e.kind, state: e.state, day: e.day, home: source.home, of: e.of, tags: source.tags, ...s });
    }
    let placeFirst = false;
    for (const p of places) {
      const t = words(p.title);
      const s = query.tags.length ? null : score({ t, b: '', g: '', home: null }, []);
      if (!s) continue;
      if (phrase && t.startsWith(phrase)) placeFirst = true;
      groups.get('place')!.push({ id: p.id, kind: 'place', state: null, day: null, home: null, of: null, tags: NO_TAGS, ...s });
    }
    const order = placeFirst ? ['place' as const, ...GROUPS.filter((k) => k !== 'place')] : GROUPS;
    return order.flatMap((kind) => {
      const hits = groups.get(kind)!;
      return hits.length ? [{ kind, hits: hits.sort((a, b) => b.score - a.score || TIES[kind](a, b)) }] : [];
    });
  }
}

const NO_TAGS: readonly string[] = [];

/** A record as the list keeps it, or null for one it doesn't find: a planning task, or a goal, project or practice. */
function toEntry(row: SearchRow): Entry | null {
  let kind: SearchKind;
  let state: SearchState | null = null;
  let day = row.day;
  if (row.type === 'memo') kind = 'note';
  else if (row.type === 'task_completion') {
    return { id: row.id, kind: 'done', state: 'done', day: row.done_at, home: null, of: row.task_id, tags: NO_TAGS, t: '', b: '', g: '' };
  } else if (row.type !== 'task' || row.kind === 'planning') return null;
  else if (row.done_at || row.cancelled_at) {
    kind = 'done';
    state = row.done_at ? 'done' : 'cancelled';
    day = row.done_at ?? row.cancelled_at;
  } else {
    kind = 'task';
    state = row.kind === 'inbox' ? 'inbox' : 'open';
  }
  const tags = row.tags ? tagsOf(row.tags) : NO_TAGS;
  return { id: row.id, kind, state, day, home: row.home, of: null, tags, t: words(row.title), b: words(row.text), g: tags.length ? words(tags.join(' ')) : '' };
}

const lists = new WeakMap<Db, SearchList>();

/** The search list of a database: one for each, made when first asked for and built when first used. */
export function searchList(db: Db): SearchList {
  let list = lists.get(db);
  if (!list) lists.set(db, (list = new SearchList(db)));
  return list;
}
