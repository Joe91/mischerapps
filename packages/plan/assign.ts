// Admin: who mixes on a date – the dialog behind ✎ on the start page and in Termine. The server writes it into the
// Einsatzplan (in OpenCloud only that one cell, see server/plan-store.ts).
//
// The dialog offers the Mischer team with their answers for the date (candidates.ts): a tap selects someone. Saving
// shows the new Mischer at once; the assignments are written one after another in the background (each is a round
// trip to OpenCloud), so the admin can go straight on to the next date without a Mischer.
import { h, toast } from '../ui-kit/dom';
import { isoDate } from './cells';
import { candidates, fmtShortDate, mischerSigns, nextOpenDate, type Candidate, type CandidateAnswer } from './candidates';
import { withSign, withoutSign, type PlanEntry, type PlanResponse } from './plan';

/** What the dialog needs from the page that shows the plan. */
export interface AssignHooks {
  /** the plan as shown now */
  plan: () => PlanResponse | null;
  /** show the plan again (it was changed here) */
  render: () => void;
  /** read the plan from the server again */
  reload: () => void;
}

const ERRORS: Record<number, string> = {
  401: 'Die Anmeldung ist abgelaufen. Bitte die Seite neu laden und anmelden.',
  403: 'Nur der Admin darf den Mischer eintragen.',
  404: 'Dieses Datum steht nicht (mehr) in der Tabelle.',
  409: 'Die Tabelle wurde gerade von jemand anderem geändert. Bitte noch einmal versuchen.',
  423: 'Die Tabelle ist gerade in OpenCloud zum Bearbeiten geöffnet. Bitte später noch einmal versuchen.',
  500: 'Die Tabelle kann nicht gelesen werden (beschädigt, oder die Zelle enthält eine Formel).',
  502: 'OpenCloud ist gerade nicht erreichbar, oder das App-Token ist abgelaufen.',
};

const GROUPS: CandidateAnswer[] = ['yes', 'maybe', 'open', 'no'];
const GROUP_HEAD: Record<CandidateAnswer, string> = { yes: 'Ja', maybe: 'Vielleicht', open: 'Noch keine Antwort', no: 'Nein' };
const ANSWER_WARNING: Partial<Record<CandidateAnswer, string>> = { no: 'hat abgesagt', maybe: 'hat „vielleicht“ gesagt' };
const ANSWER_SHORT: Record<CandidateAnswer, string> = { yes: 'Ja', maybe: 'Vielleicht', open: 'keine Antwort', no: 'Nein' };

const parseIso = (iso: string) => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d); };
const isOpen = (text: string) => /^\?*$/.test(text.trim());

/** Kürzel from the key below the plan and from earlier assignments, for the suggestions. */
export function knownMischer(plan: Pick<PlanResponse, 'names' | 'entries'>): string[] {
  const codes = new Set(Object.keys(plan.names));
  for (const e of plan.entries) mischerSigns(e.mischer).forEach(c => codes.add(c));
  return [...codes].sort();
}

/** "KL" → "Udo Klaus", also several ("AS, JD"); words that are no known Kürzel stay as they are. */
export const fullNames = (names: Record<string, string>, text: string) => text.replace(/\p{L}+/gu, w => names[w] ?? w);

// ---- saving: shown at once, written one after another ----

/** assignments not written yet: date → Mischer (and which save it is; a later save of the same date replaces it) */
const pending = new Map<string, { mischer: string; id: number }>();
let saves = 0;
let written = 0;
let queue: Promise<void> = Promise.resolve();
/** the error line of the open dialog: a save failing in the background is reported there too */
let dialogStatus: HTMLElement | null = null;

/** `plan` with the assignments still being written – for every plan read from the server, so they do not flicker back. */
export function withPending<T extends { entries: PlanEntry[] }>(plan: T): T {
  for (const e of plan.entries) { const p = pending.get(e.date); if (p) e.mischer = p.mischer; }
  return plan;
}

// leaving the page would lose what is not written yet
addEventListener('beforeunload', ev => { if (pending.size) ev.preventDefault(); });

async function post(date: string, mischer: string) {
  let res: Response;
  try {
    res = await fetch('/api/plan/mischer', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ date, mischer }) });
  } catch { throw new Error('Server nicht erreichbar.'); }
  if (!res.ok) throw new Error(ERRORS[res.status] ?? `Speichern fehlgeschlagen (${res.status}).`);
}

function save(date: string, mischer: string, hooks: AssignHooks) {
  const id = ++saves;
  pending.set(date, { mischer, id });
  const plan = hooks.plan();
  if (plan) withPending(plan);
  hooks.render();
  queue = queue.then(async () => {
    try {
      await post(date, mischer);
      written++;
    } catch (err) {
      const msg = `Mischer am ${fmtShortDate(date)} nicht eingetragen: ${(err as Error).message}`;
      toast(msg, 'error', 10_000);
      if (dialogStatus) dialogStatus.textContent = msg;
    } finally {
      if (pending.get(date)?.id === id) pending.delete(date);
    }
    if (!pending.size && written) {
      const where = hooks.plan()?.source === 'OpenCloud' ? 'in der Tabelle in OpenCloud' : 'in der Tabelle';
      toast(written === 1 ? `Mischer ${where} eingetragen.` : `${written} Mischer ${where} eingetragen.`, 'ok');
      written = 0;
    }
    hooks.reload(); // a failed one shows what the table says
  });
}

// ---- dialog ----

/**
 * The button that opens the dialog (only shown to the admin by the callers): "✎ Ändern" / "＋ Mischer eintragen",
 * `compact` just ✎ (in lists). It pulses while the date is written.
 */
export function assignButton(e: PlanEntry, hooks: AssignHooks, compact = false) {
  const busy = pending.has(e.date);
  const open = isOpen(e.mischer);
  return h('button', {
    class: `btn btn-sm edit-mischer${compact ? ' compact' : ''}${busy ? ' pending' : ''}`, type: 'button',
    title: busy ? 'Wird in die Tabelle eingetragen …' : 'Mischer eintragen', 'aria-label': `Mischer am ${fmtShortDate(e.date)} eintragen`,
    onclick: () => openAssignDialog(e.date, hooks),
  }, compact ? '✎' : open ? '＋ Mischer eintragen' : '✎ Ändern');
}

/** Admin, above the plan: opens the next upcoming date without a Mischer ('' if every date has one). */
export function nextOpenButton(hooks: AssignHooks) {
  const plan = hooks.plan();
  const next = plan && nextOpenDate(plan.entries, '', isoDate(new Date()));
  if (!next) return '';
  return h('button', {
    class: 'btn btn-sm next-open', type: 'button', title: 'Den nächsten kommenden Termin öffnen, für den noch kein Mischer eingetragen ist',
    onclick: () => openAssignDialog(next.date, hooks),
  }, `＋ Nächster ohne Mischer: ${fmtShortDate(next.date)}`);
}

function candidateButton(c: Candidate, year: string, onclick: () => void) {
  const meta = [!c.regular && ANSWER_SHORT[c.answer], `${c.count}× ${year}`, c.prev && `zuletzt ${fmtShortDate(c.prev)}`,
    c.next && `wieder ${fmtShortDate(c.next)}`].filter(Boolean).join(' · ');
  return h('button', { type: 'button', class: `cand ans-${c.answer}`, 'aria-pressed': 'false', onclick },
    h('span', { class: 'cand-sign' }, c.sign),
    h('span', { class: 'cand-text' },
      c.name ? h('span', { class: 'cand-name' }, c.name) : '',
      h('span', { class: 'cand-meta' }, meta),
      c.warnings.length ? h('span', { class: 'cand-warn' }, c.warnings.join(' · ')) : ''),
  );
}

export function openAssignDialog(date: string, hooks: AssignHooks) {
  const plan = hooks.plan();
  const e = plan?.entries.find(x => x.date === date);
  if (!plan || !e) return;
  const known = knownMischer(plan);
  const team = plan.mischerTeam ?? [];
  const people = candidates(plan.entries, plan.names, team, e);
  const next = nextOpenDate(plan.entries, date, isoDate(new Date()));
  const before = isOpen(e.mischer) ? '' : e.mischer.trim();

  // suggestions: only the Mischer (the key has everyone, Beamer and music too)
  const list = h('datalist', { id: 'mischer-codes' }, (team.length ? team : known).map(c => h('option', { value: c }, plan.names[c] ?? '')));
  const input = h('input', { value: before, list: 'mischer-codes', maxlength: 60, autocomplete: 'off', placeholder: 'Kürzel, z. B. JD' });
  const hint = h('p', { class: 'muted small' });
  const warn = h('div', { class: 'field-warn' });
  const status = h('p', { class: 'login-error', role: 'alert' });

  // a tap selects someone (or takes them out again); several are possible, other text in the field stays
  const buttons = new Map<string, HTMLButtonElement>();
  const toggle = (sign: string) => {
    const v = input.value.trim();
    input.value = mischerSigns(v).includes(sign) ? withoutSign(v, sign) : withSign(v, sign);
    update();
  };
  for (const c of people) buttons.set(c.sign, candidateButton(c, date.slice(0, 4), () => toggle(c.sign)));
  const group = (cls: string, head: string, l: Candidate[], folded: boolean) => {
    const items = h('div', { class: 'cand-list' }, l.map(c => buttons.get(c.sign)!));
    return folded
      ? h('details', { class: `cand-group ${cls}`, open: l.some(c => mischerSigns(before).includes(c.sign)) }, h('summary', { class: 'cand-head' }, head), items)
      : h('div', { class: `cand-group ${cls}` }, h('div', { class: 'cand-head' }, head), items);
  };
  const regular = people.filter(c => c.regular), others = people.filter(c => !c.regular);
  // who said no is rarely the one, and who is not in the key of the Mischer (a guest) neither: folded, unless entered already
  const groups = [
    ...GROUPS.map(a => [a, regular.filter(c => c.answer === a)] as const).filter(([, l]) => l.length)
      .map(([a, l]) => group(`ans-${a}`, `${GROUP_HEAD[a]} (${l.length})`, l, a === 'no')),
    others.length ? group('others', `Weitere (${others.length})`, others, true) : '',
  ].filter(Boolean);

  const update = () => {
    const v = input.value.trim();
    const chosen = mischerSigns(v);
    for (const [sign, b] of buttons) {
      const on = chosen.includes(sign);
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
    }
    hint.textContent = v ? fullNames(plan.names, v) : 'Leer = niemand eingeteilt';
    const notes = chosen.flatMap(sign => {
      const c = people.find(p => p.sign === sign);
      const w = c ? [ANSWER_WARNING[c.answer], ...c.warnings].filter(Boolean) : [];
      return w.length ? [`${sign} ${w.join(', ')}`] : [];
    });
    // a typo would end up in the shared spreadsheet unnoticed: say so (saving stays possible, e.g. for a guest)
    const unknown = chosen.filter(c => !known.includes(c));
    if (unknown.length) notes.push(`${unknown.join(', ')} steht nicht in der Legende der Tabelle – Tippfehler?`);
    warn.replaceChildren(...notes.map(n => h('div', null, n)));
  };
  input.addEventListener('input', update);

  const finish = (goOn: boolean) => {
    const value = input.value.trim();
    if (value !== before) save(date, value, hooks);
    dlg.close();
    if (goOn && next) openAssignDialog(next.date, hooks);
  };

  const dlg = h('dialog', { class: 'assign' },
    h('form', { onsubmit: (ev: Event) => { ev.preventDefault(); finish(false); } },
      h('div', { class: 'dlg-head' }, h('h2', null, 'Mischer eintragen')),
      h('div', { class: 'dlg-body' },
        h('p', { class: 'assign-date' }, parseIso(date).toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }),
          e.team || e.lead ? h('span', { class: 'muted' }, ` · ${[e.team, e.lead].filter(Boolean).join(' · ')}`) : ''),
        e.special ? h('p', { class: 'muted small' }, e.special) : '',
        groups.length ? h('div', { class: 'cands' }, groups) : '',
        h('label', null, groups.length ? 'Mischer (oder Kürzel eingeben)' : 'Mischer', input), list, hint, warn, status,
        h('p', { class: 'muted small' }, plan.source === 'OpenCloud'
          ? 'Wird im Hintergrund in die Tabelle Musik_Mischer_Beamer.xlsx in OpenCloud geschrieben – nur diese eine Zelle.'
          : 'Wird in die Tabelle auf dem NAS geschrieben.'),
        h('div', { class: 'actions' },
          h('button', { class: 'btn', type: 'button', onclick: () => dlg.close() }, 'Abbrechen'),
          next ? h('button', {
            class: 'btn', type: 'button', title: 'Speichern und gleich den nächsten Termin ohne Mischer öffnen', onclick: () => finish(true),
          }, `Speichern → ${fmtShortDate(next.date)}`) : '',
          h('button', { class: 'btn btn-primary', type: 'submit' }, 'Speichern')),
      ),
    ),
  );
  dlg.addEventListener('close', () => {
    dlg.remove();
    if (dialogStatus === status) dialogStatus = null; // the next dialog may be open already
  });
  dialogStatus = status;
  update();
  document.body.append(dlg);
  dlg.showModal();
  // with a keyboard straight into the field; on a touch screen no keyboard popping up over the list
  if (matchMedia('(pointer: fine)').matches) input.focus();
}
