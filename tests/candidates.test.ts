import { describe, expect, it } from 'vitest';
import { candidates, mischerSigns, nextOpenDate } from '../packages/plan/candidates';
import type { PlanEntry } from '../packages/plan/plan';

const entry = (date: string, mischer: string, votes: PlanEntry['votes'] = {}, beamer = ''): PlanEntry =>
  ({ date, team: '', lead: '', mischer, beamer, special: '', note: '', votes });

describe('Mischer candidates', () => {
  const entries = [
    entry('2025-12-28', 'AS'),
    entry('2026-11-22', 'JD'),
    entry('2026-11-29', 'AS, JD'),
    entry('2026-12-06', '??', { JD: 'yes', AS: 'yes', KL: 'no', MS: 'maybe' }, 'AS'),
    entry('2026-12-13', ''),
    entry('2026-12-20', 'JD + Gast', { RR: 'yes' }),
  ];
  const names = { JD: 'Jo Dorn', AS: 'Alex Sommer', KL: 'Karl Lang' };

  it('reads the Kürzel of a Mischer cell', () => {
    expect(mischerSigns('AS, JD')).toEqual(['AS', 'JD']);
    expect(mischerSigns('JD + Gast')).toEqual(['JD']);
    expect(mischerSigns('??')).toEqual([]);
  });

  it('offers the team by answer (Ja, Vielleicht, offen, Nein), fewest dates first', () => {
    const list = candidates(entries, names, [], entries[3]);
    expect(list.map(c => [c.sign, c.answer, c.count])).toEqual([
      ['AS', 'yes', 1], ['JD', 'yes', 3], ['MS', 'maybe', 0], ['RR', 'open', 0], ['KL', 'no', 0],
    ]);
    const jd = list.find(c => c.sign === 'JD')!;
    expect(jd).toMatchObject({ name: 'Jo Dorn', prev: '2026-11-29', next: '2026-12-20' });
  });

  it('marks who is not in the key of the Mischer (e.g. a guest who answered)', () => {
    const list = candidates(entries, names, ['JD', 'AS', 'KL', 'EF'], entries[3]);
    expect(list.filter(c => c.regular).map(c => c.sign)).toEqual(['AS', 'JD', 'EF', 'KL']);
    expect(list.filter(c => !c.regular).map(c => c.sign)).toEqual(['MS', 'RR']);
  });

  it('warns about the Beamer on the same day and a date within a week', () => {
    const [as, jd] = candidates(entries, names, [], entries[3]);
    expect(as.warnings).toEqual(['macht an dem Tag Beamer', 'mischt schon am 29. Nov.']);
    expect(jd.warnings).toEqual(['mischt schon am 29. Nov.']);
    // two weeks apart is fine
    expect(candidates(entries, names, [], entries[4]).find(c => c.sign === 'AS')!.warnings).toEqual([]);
  });

  it('finds the next upcoming date without a Mischer', () => {
    expect(nextOpenDate(entries, '2026-12-06', '2026-12-01')?.date).toBe('2026-12-13');
    expect(nextOpenDate(entries, '2026-11-01', '2026-12-01')?.date).toBe('2026-12-06');
    expect(nextOpenDate(entries, '2026-12-13', '2026-12-01')).toBeUndefined();
  });
});
