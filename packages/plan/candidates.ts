// Admin: who could mix on a date – the people offered in the dialog behind ✎ (assign.ts), with their answer for the
// date and how often they mix anyway, so the admin can pick by tapping and spread the dates fairly.
import type { Availability, PlanEntry } from './plan';

export type CandidateAnswer = Availability | 'open';

export interface Candidate {
  sign: string;
  /** full name from the key of the plan ('' if not there) */
  name: string;
  /** in the key of the Mischer (or there is no such key); the others answered or mixed but are not in it (a guest) */
  regular: boolean;
  /** the answer for this date ('open': none yet) */
  answer: CandidateAnswer;
  /** dates in the year of this date on which the person mixes (this date not counted) */
  count: number;
  /** the closest dates before / after this one on which the person mixes */
  prev?: string;
  next?: string;
  /** reasons to think twice besides the answer: runs the Beamer that day, mixes on a date within a week */
  warnings: string[];
}

const ORDER: CandidateAnswer[] = ['yes', 'maybe', 'open', 'no'];
const SIGN = /^[A-ZÄÖÜ][A-ZÄÖÜ0-9]{0,5}$/;
const WEEK_MS = 7 * 86_400_000;

const parseIso = (iso: string) => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d); };
export const fmtShortDate = (iso: string) => parseIso(iso).toLocaleDateString('de-DE', { day: 'numeric', month: 'short' });

/** The Kürzel in a Mischer cell ("AS, JD" / "JD + Gast" → AS, JD); "??" and other text are none. */
export const mischerSigns = (text: string) => text.split(/[\s,;/+&]+/).filter(c => SIGN.test(c));

/**
 * Who could mix on `entry`, with their answer for it: the Mischer of the key (`mischerTeam`) and everyone else who
 * answered or was assigned anywhere in the plan (not `regular`). Sorted Ja, Vielleicht, offen, Nein and within each
 * by how often they mix (fewest first).
 */
export function candidates(entries: PlanEntry[], names: Record<string, string>, mischerTeam: string[], entry: PlanEntry): Candidate[] {
  const team = new Set<string>(mischerTeam);
  for (const e of entries) {
    Object.keys(e.votes ?? {}).forEach(s => team.add(s));
    mischerSigns(e.mischer).forEach(s => team.add(s));
  }
  const year = entry.date.slice(0, 4);
  const others = entries.filter(e => e.date !== entry.date);
  const at = parseIso(entry.date).getTime();

  const list = [...team].map((sign): Candidate => {
    const mixes = others.filter(e => mischerSigns(e.mischer).includes(sign)).map(e => e.date).sort();
    const prev = mixes.filter(d => d < entry.date).at(-1);
    const next = mixes.find(d => d > entry.date);
    const answer: CandidateAnswer = entry.votes?.[sign] ?? 'open';
    const warnings: string[] = [];
    if (mischerSigns(entry.beamer).includes(sign)) warnings.push('macht an dem Tag Beamer');
    const close = [prev, next].filter((d): d is string => !!d && Math.abs(parseIso(d).getTime() - at) <= WEEK_MS);
    if (close.length) warnings.push(`mischt schon am ${close.map(fmtShortDate).join(' und ')}`);
    const regular = !mischerTeam.length || mischerTeam.includes(sign);
    return { sign, name: names[sign] ?? '', regular, answer, count: mixes.filter(d => d.startsWith(year)).length, prev, next, warnings };
  });
  return list.sort((a, b) => ORDER.indexOf(a.answer) - ORDER.indexOf(b.answer) || a.count - b.count || a.sign.localeCompare(b.sign));
}

/** The next upcoming date after `date` that has no Mischer yet (to go on to it after saving). */
export function nextOpenDate(entries: PlanEntry[], date: string, today: string): PlanEntry | undefined {
  return entries.filter(e => e.date > date && e.date >= today && /^\?*$/.test(e.mischer.trim()))
    .sort((a, b) => a.date.localeCompare(b.date))[0];
}
