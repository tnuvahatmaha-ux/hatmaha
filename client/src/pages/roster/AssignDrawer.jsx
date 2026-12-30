import { useMemo, useState } from 'react';
import { useAction } from '../../lib/useApi.js';
import { post, newIdempotencyKey } from '../../lib/api.js';
import { useToast } from '../../context/ToastContext.jsx';
import { Drawer, Empty, Notice, Segmented, Tag } from '../../components/ui/index.jsx';
import { Avatar } from '../../components/layout/AppLayout.jsx';
import { dayName, dayShort, fmtClock, fmtDate } from '../../lib/format.js';
import { cellHours, flagsFor, isIssue, shiftsOn, worstOf } from './board.js';

const TONE = { blocking: 'danger', warning: 'warn', info: '', ok: 'ok' };
const ORDER = { ok: 0, info: 1, warning: 2, blocking: 3 };

/** הסיבות, כל אחת עם הימים שלה: "ב׳ ד׳: השבוע בסבב ערב" */
function reasons(byDay) {
  const map = new Map();
  for (const x of byDay) {
    if (x.there) continue;
    for (const f of x.flags.filter(isIssue)) map.set(f.label, [...(map.get(f.label) ?? []), dayShort(x.date)]);
  }
  return [...map].map(([label, list]) => `${list.join(' ')}: ${label}`).join(' · ');
}

/**
 * בחירת עובד למשמרת: ליום אחד, לימים נבחרים או לכל השבוע.
 * ליד כל שם מופיע מה שצריך לדעת לפני שמשבצים; החסומים בסוף הרשימה.
 */
export function AssignDrawer({ board, location, shift, date, onClose, onChanged }) {
  const toast = useToast();
  const [mode, setMode] = useState('day');
  const [picked, setPicked] = useState([date]);
  const [search, setSearch] = useState('');
  const [busyId, setBusyId] = useState(null);
  const [report, setReport] = useState(null);

  const active = board.days.filter((d) => shiftsOn(board, location, d).some((s) => s.id === shift.id));
  const days = mode === 'day' ? [date] : mode === 'week' ? active : active.filter((d) => picked.includes(d));
  const hours = cellHours(board, shift, date);
  const inShift = (userId, d) => board.assignments.some(
    (a) => a.user_id === userId && a.shift_type_id === shift.id && a.assignment_date === d);

  const candidates = useMemo(() => board.people
    .filter((p) => p.full_name.includes(search.trim()))
    .map((person) => {
      const byDay = days.map((d) => ({ date: d, there: inShift(person.id, d), flags: flagsFor(board, person.id, { location, shift, date: d }) }));
      const severity = worstOf(byDay.flatMap((x) => (x.there ? [] : x.flags)));
      return { person, byDay, severity, done: byDay.length > 0 && byDay.every((x) => x.there) };
    })
    .sort((a, b) => a.done - b.done || ORDER[a.severity] - ORDER[b.severity] || a.person.full_name.localeCompare(b.person.full_name, 'he')),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [board, search, days.join()]);

  const assign = useAction(
    async (person) => {
      setBusyId(person.id);
      setReport(null);
      try {
        const base = { userId: person.id, locationId: location.id, shiftTypeId: shift.id };
        const url = `/api/roster/versions/${board.version.id}/assignments`;
        const key = { idempotencyKey: newIdempotencyKey() };
        if (days.length === 1) {
          const result = await post(url, { ...base, date: days[0] }, key);
          if (result.status === 'approval_required') toast.warn('השיבוץ דורש אישור חריגה, והוא יבוצע רק אחרי שיאושר');
          else if (result.status === 'warning') toast.warn(`${person.full_name} שובץ, עם אזהרה: ${result.warnings.map((w) => w.message).join(' · ')}`);
          else toast.success(`${person.full_name} שובץ`);
          onChanged();
          // המשמרת מלאה — אין סיבה להשאיר את החלונית פתוחה
          const filled = board.assignments.filter((a) => a.shift_type_id === shift.id && a.assignment_date === days[0]).length + 1;
          if (mode === 'day' && result.status !== 'approval_required' && filled >= (shift.required_staff ?? 1)) onClose();
          return;
        }
        const result = await post(`${url}/bulk`, { ...base, dates: days }, key);
        if (result.assigned) toast.success(`נוספו ${result.assigned} שיבוצים: ${person.full_name}`);
        const rest = result.results.filter((r) => r.status !== 'assigned');
        if (rest.length) setReport({ name: person.full_name, rows: rest });
        onChanged();
      } finally {
        setBusyId(null);
      }
    },
    { onError: (err) => toast.error(err) },
  );

  return (
    <Drawer
      title={`שיבוץ · ${shift.name}, ${location.name}`}
      onClose={onClose}
      footer={<button type="button" className="btn" onClick={onClose}>סיום</button>}
    >
      <p className="small muted" style={{ marginBlockEnd: 12 }}>
        {dayName(date)} {fmtDate(date)} · <span className="tnum">{fmtClock(hours.start)}–{fmtClock(hours.end)}</span>
      </p>
      <Segmented label="לאילו ימים" value={mode} onChange={setMode} options={[
        { value: 'day', label: 'היום הזה' }, { value: 'pick', label: 'ימים נבחרים' }, { value: 'week', label: 'כל השבוע' },
      ]} />

      {mode !== 'day' && (
        <div className="day-pick mt-3" role="group" aria-label="ימים">
          {board.days.map((d) => (
            <button key={d} type="button" disabled={!active.includes(d) || mode === 'week'} aria-pressed={days.includes(d)}
              style={mode === 'week' && active.includes(d) ? { opacity: 1 } : undefined} aria-label={`${dayName(d)} ${fmtDate(d)}`}
              onClick={() => setPicked(picked.includes(d) ? picked.filter((x) => x !== d) : [...picked, d])}>
              {dayShort(d)}<small className="tnum">{fmtDate(d)}</small>
            </button>
          ))}
        </div>
      )}

      {report && (
        <div className="mt-3">
          <Notice tone="warn" icon="⚠" title={`ימים שלא שובצו: ${report.name}`}>
            {report.rows.map((r) => (
              <div key={r.date} className="small">{dayName(r.date)} {fmtDate(r.date)}: {r.status === 'pending' ? 'ממתין לאישור חריגה' : r.message}</div>
            ))}
          </Notice>
        </div>
      )}

      <input type="search" className="mt-3" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="חיפוש לפי שם" aria-label="חיפוש עובד" />

      <div className="mt-3">
        {candidates.map(({ person, byDay, done }) => {
          const free = byDay.filter((x) => !x.there && !['blocking', 'warning'].includes(worstOf(x.flags))).length;
          return (
            <button key={person.id} type="button" className="cand" disabled={done || !days.length || assign.busy} onClick={() => assign.run(person)}>
              <Avatar name={person.full_name} size={32} />
              <span>
                <span className="bold">{person.full_name}</span>
                {days.length > 1 && !done && (
                  <span className="small muted" style={{ display: 'block' }}>
                    {reasons(byDay)}
                  </span>
                )}
              </span>
              {busyId === person.id ? <span className="small muted">משבץ…</span>
                : done ? <Tag tone="accent">משובץ</Tag>
                  : days.length > 1 ? <Tag tone={free === byDay.filter((x) => !x.there).length ? 'ok' : free ? 'warn' : 'danger'}>פנוי ב־{free} מתוך {days.length}</Tag>
                    : <span className="row" style={{ gap: 4, justifyContent: 'flex-end' }}>{(byDay[0]?.flags ?? []).map((f) => <Tag key={f.label} tone={TONE[f.severity]}>{f.label}</Tag>)}</span>}
            </button>
          );
        })}
        {!candidates.length && <Empty icon="👤" title="אין עובדים להצגה" text={search ? 'אין שם שמתאים לחיפוש.' : 'שיוך עובדים לאתר נעשה במסך האנשים.'} />}
      </div>
    </Drawer>
  );
}
