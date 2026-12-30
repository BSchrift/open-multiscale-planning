// What core/kept.ts and core/keptSuggest.ts work out, in the words the screens use: Analytics' card, a goal's card and the
// practice's popup. A suggestion's words come with what each of its buttons does.

import { formatDate, formatMinutes, formatTimeOfDay } from '../../../core/dates';
import type { KeptPractice, KeptWeek, Verdict } from '../../../core/kept';
import type { Suggestion } from '../../../core/keptSuggest';
import { sessionLength } from '../../../core/slots';
import type { Minutes, Practice, TimeOfDay, Weekday } from '../../../core/types';
import { DAY_NAMES, practiceRule, sayMinutes, sayTime, scheduleOf } from '../../components/editors/PracticeSchedule';
import type { ScheduleDraft } from '../../components/editors/PracticeSchedule';
import type { Filled } from '../../components/editors/PracticeEditor';
import type { PillTone } from '../../components/Pill';

/** Worst first, as the card lists them. */
export const VERDICTS: readonly Verdict[] = ['not', 'partly', 'unanswered', 'kept', 'early', 'few', 'paused'];
export const VERDICT: Record<Verdict, { word: string; tone: PillTone }> = {
  kept: { word: 'Kept', tone: 'green' },
  partly: { word: 'Partly kept', tone: 'amber' },
  not: { word: 'Not kept', tone: 'red' },
  early: { word: 'Too early', tone: 'grey' },
  few: { word: 'Too few weeks', tone: 'grey' },
  unanswered: { word: 'Not enough answers', tone: 'grey' },
  paused: { word: 'Paused', tone: 'grey' },
};

/** Worst first, then the smaller share done, then by name. */
export const inOrder = (practices: readonly KeptPractice[]): KeptPractice[] =>
  [...practices].sort(
    (a, b) => VERDICTS.indexOf(a.verdict) - VERDICTS.indexOf(b.verdict) || a.done / (a.want || 1) - b.done / (b.want || 1) || a.practice.title.localeCompare(b.practice.title),
  );

/** 2.5 as '2½', and as a screen reader says it, '2 and a half'. */
export const half = (n: number) => (n % 1 ? `${Math.floor(n) || ''}½` : `${n}`);
export const sayHalf = (n: number) => (n % 1 ? (n < 1 ? 'half' : `${Math.floor(n)} and a half`) : `${n}`);

/** 'once', 'twice' or '3 times'. */
const times = (n: number) => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`);
const list = (words: readonly string[]) => new Intl.ListFormat('en-GB').format(words);
const dayList = (days: readonly Weekday[], spoken: boolean) => list(days.map((d) => (spoken ? DAY_NAMES[d]! : DAY_NAMES[d]!.slice(0, 3))));

const summed = (k: KeptPractice) => ['kept', 'partly', 'not', 'unanswered'].includes(k.verdict);
/** '9 of 12', where there's a sum to show. */
export const sum = (k: KeptPractice) => (summed(k) ? `${half(k.done)} of ${k.want}` : '');

const OUT: Record<NonNullable<KeptWeek['out']>, string> = { before: '', away: 'Away', paused: 'Paused', free: 'Nothing planned' };
/** A week's count: '2 of 3', 'No answer' where that's all there is to say, or why it's left out. */
export const weekWords = (w: KeptWeek) => (w.out ? OUT[w.out] : w.unanswered === w.want ? 'No answer' : `${half(w.done)} of ${w.want}`);

/** What a row says under its schedule: 'New since Nov 9', 'Away 3 of the four weeks', 'Changed Nov 2, from 3 times a week'. */
export function notes(k: KeptPractice, covers: number): string[] {
  const four = k.weeks.slice(-covers);
  const left = (out: 'away' | 'paused') => four.filter((w) => w.out === out).length;
  const from = k.changed?.from;
  return [
    k.verdict === 'early' ? `New since ${formatDate(k.added)}` : '',
    left('away') ? `Away ${left('away')} of the four weeks` : '',
    left('paused') && k.verdict !== 'paused' ? `Paused ${left('paused')} of the four weeks` : '',
    from ? `Changed ${formatDate(k.changed!.on)}, from ${from.days ? dayList(from.days, false) : `${times(from.sessions!)} a week`}` : '',
  ].filter(Boolean);
}

/** A row's name: 'Read before bed, Kept, 24 and a half of 28, 1 not answered, 20 minutes every day, around 9:30 PM'. */
export const rowName = (k: KeptPractice, covers: number) =>
  [k.practice.title, VERDICT[k.verdict].word, summed(k) && `${sayHalf(k.done)} of ${k.want}`, k.unanswered && `${k.unanswered} not answered`, practiceRule(k.practice, true), ...notes(k, covers)]
    .filter(Boolean)
    .join(', ');

/** What a button does: saves a schedule or pauses, at once; or opens the popup with a schedule filled in, for one more choice. */
export type Act = { do: 'save'; schedule: ScheduleDraft } | { do: 'pause' } | ({ do: 'open' } & Filled);

export interface Said {
  /** 'You plan 3 a week and do 2. Set days for it, or make it 2?' */
  text: string;
  buttons: { label: string; name: string; act: Act }[];
}

/** A suggestion in words, with its buttons' names for a screen reader, which hold the practice and the reason. */
export function suggestionWords(p: Practice, s: Suggestion): Said {
  const plan = scheduleOf(p);
  const say = (spoken: boolean): { fact: string; ask: string; labels: string[] } => {
    const T = (t: TimeOfDay) => (spoken ? sayTime(t) : formatTimeOfDay(t));
    const M = (m: Minutes) => (spoken ? sayMinutes(m) : formatMinutes(m));
    const count = (n: number) => `Make it ${times(n)} a week`;
    switch (s.rule) {
      case 'day':
        return { fact: `You've missed ${s.missed} of the last ${s.known} ${DAY_NAMES[s.day]}s.`, ask: 'Move it to another day?', labels: ['Choose another day…'] };
      case 'hour':
        return { fact: `You start it around ${T(s.to)}, and it's set for ${T(s.from)}.`, ask: 'Change the time?', labels: [`Make it ${T(s.to)}`] };
      case 'untimed':
        return s.set
          ? { fact: `${s.untimed} of ${s.want} never got on your calendar.`, ask: 'Choose another time?', labels: ['Choose another time…'] }
          : { fact: `${s.untimed} of ${s.want} never had a time.`, ask: 'Set one?', labels: ['Set a time…'] };
      case 'short':
        return { fact: `${s.short} of ${s.sessions} sessions were cut short, to about ${M(s.to)} of ${M(sessionLength(p))}.`, ask: `Make it ${M(s.to)}?`, labels: [`Make it ${M(s.to)}`] };
      case 'little':
        return { fact: `You've done ${s.sessions} of ${s.want}.`, ask: s.to ? `${count(s.to)}, or pause it?` : 'Pause it for now?', labels: [...(s.to ? [count(s.to)] : []), 'Pause practice'] };
      case 'under': {
        const keep = `Keep ${dayList(s.days, spoken)}`;
        return p.per === 'day'
          ? { fact: `You plan ${s.plan} days a week and do ${s.average}.`, ask: `${keep}, the ${s.days.length === 1 ? 'day' : 'days'} you do most?`, labels: [keep] }
          : { fact: `You plan ${s.plan} a week and do ${s.average}.`, ask: `Set days for it, or make it ${s.average}?`, labels: ['Set days…', count(s.average)] };
      }
      case 'back':
        return { fact: `You've kept ${times(s.now)} a week for four weeks.`, ask: `Go back to ${times(s.to)}?`, labels: [count(s.to)] };
    }
  };
  const acts = (): Act[] => {
    const save = (change: Partial<ScheduleDraft>): Act => ({ do: 'save', schedule: { ...plan, ...change } });
    switch (s.rule) {
      case 'day':
        return [{ do: 'open', schedule: { ...plan, days: plan.days.filter((d) => d !== s.day) }, line: `Choose a day instead of ${DAY_NAMES[s.day]}.`, focus: 'days', days: true }];
      case 'hour':
        return [save({ time: s.to })];
      case 'untimed':
        if (s.set) return [{ do: 'open', schedule: plan, line: 'Choose another time.', focus: 'time' }];
        return [
          p.per === 'day'
            ? { do: 'open', schedule: { ...plan, timed: true, time: s.at }, line: 'Choose its time.', focus: 'time' }
            : { do: 'open', schedule: { ...plan, mode: 'days', days: s.days, timed: true, time: s.at }, line: 'Choose its days and time.', focus: 'days' },
        ];
      case 'short':
        return [save({ length: s.to })];
      case 'little':
        return [...(s.to ? [save({ mode: 'times', count: s.to })] : []), { do: 'pause' }];
      case 'under':
        return p.per === 'day' ? [save({ days: s.days })] : [{ do: 'open', schedule: { ...plan, mode: 'days', days: s.days }, line: 'Choose its days.', focus: 'days' }, save({ count: s.average })];
      case 'back':
        return [save({ count: s.to })];
    }
  };
  const [shown, spoken] = [say(false), say(true)];
  return { text: `${shown.fact} ${shown.ask}`, buttons: acts().map((act, i) => ({ label: shown.labels[i]!, name: `${spoken.labels[i]!}, ${p.title}. ${spoken.fact}`, act })) };
}
