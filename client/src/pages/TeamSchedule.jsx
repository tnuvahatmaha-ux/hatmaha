import { useEffect, useState } from 'react';
import { Download, NotebookPen } from 'lucide-react';
import { useApi, useAction } from '../lib/useApi.js';
import { usePermissions } from '../context/PermissionsContext.jsx';
import { ViewHead, Person } from '../components/layout/AppLayout.jsx';
import { download } from '../lib/api.js';
import { useToast } from '../context/ToastContext.jsx';
import { Panel, StateView, Tag, Segmented, WeekNav } from '../components/ui/index.jsx';
import { fmtDate, dayName, today, addDays, weekStartOf, weekDays, fmtWeekRange } from '../lib/format.js';

/**
 * לו״ז צוותי: תחומים בצד, ימים ומשמרות בכותרת. אפשר גם לפי אדם או כרשימה.
 *
 * השדות המוצגים נקבעים בהגדרות והשרת מחזיר רק אותם — מזעור המידע נאכף
 * בשרת ולא בהסתרה בלקוח. אין כאן סיבות אילוץ ואין הערות פרטיות (§7, §14).
 */
const CATEGORIES = [
  { id: 'morning', label: 'בוקר' }, { id: 'afternoon', label: 'ערב' }, { id: 'night', label: 'לילה' },
];
const LABELS = { name: 'שם', activity: 'פעילות', location: 'מיקום', time: 'שעות', domain: 'תחום', status: 'סטטוס' };
const small = () => window.matchMedia?.('(max-width: 860px)').matches ?? false;

export default function TeamSchedule() {
  const { role } = usePermissions();
  const toast = useToast();
  const [siteId, setSiteId] = useState('');
  const [date, setDate] = useState(today());
  const [layout, setLayout] = useState(() => (small() ? 'list' : 'domain'));
  const [mode, setMode] = useState(() => (small() ? 'day' : 'week'));
  // מדריך: כל הצוות באתר, או רק המטמיעים שמשויכים אליו
  const [scope, setScope] = useState(role === 'mentor' ? 'mine' : 'all');

  const siteList = useApi('/api/schedule/team/sites');
  const options = siteList.data?.sites ?? [];

  useEffect(() => {
    if (!siteId && options.length) setSiteId(options[0].id);
  }, [options, siteId]);

  const weekStart = weekStartOf(date);
  const range = mode === 'week' ? { from: weekStart, to: addDays(weekStart, 6) } : { date };
  const query = { siteId, ...range, ...(scope === 'mine' ? { mine: '1' } : {}) };
  const schedule = useApi(siteId ? '/api/schedule/team' : null, query);
  const entries = schedule.data?.entries ?? [];
  const leads = schedule.data?.leads ?? [];
  const fields = schedule.data?.fields ?? [];
  const days = mode === 'week' ? weekDays(weekStart) : [date];
  // לפי אדם אפשר רק כשההגדרות מתירות להציג שמות
  const byPerson = fields.includes('name') || !schedule.data;
  const view = layout === 'person' && !byPerson ? 'domain' : layout;
  const shift = (n) => setDate(addDays(date, mode === 'week' ? 7 * n : n));

  const exportXlsx = useAction(
    () => download('/api/schedule/team/export.xlsx', query, `לוז-צוות-${range.from ?? date}.xlsx`),
    { onError: (err) => toast.error(err) },
  );

  return (
    <>
      <ViewHead
        title="לו״ז צוות"
        actions={
          <>
            <select value={siteId} onChange={(e) => setSiteId(e.target.value)} aria-label="בחירת אתר" style={{ width: 'auto', minWidth: 160 }}>
              {options.length === 0 && <option value="">אין אתרים זמינים</option>}
              {options.map((site) => <option key={site.id} value={site.id}>{site.name}</option>)}
            </select>
            <WeekNav
              label={mode === 'week' ? fmtWeekRange(weekStart) : `${dayName(date)} ${fmtDate(date)}`}
              onPrev={() => shift(-1)} onNext={() => shift(1)} onToday={() => setDate(today())}
            />
          </>
        }
      />

      <div className="toolbar">
        <Segmented label="תצוגה" value={view} onChange={setLayout} options={[
          { value: 'domain', label: 'לפי תחום' },
          ...(byPerson ? [{ value: 'person', label: 'לפי אדם' }] : []),
          { value: 'list', label: 'רשימה' },
        ]} />
        <Segmented label="טווח" value={mode} onChange={setMode} options={[{ value: 'day', label: 'יום' }, { value: 'week', label: 'שבוע' }]} />
        {role === 'mentor' && (
          <Segmented label="מי מוצג" value={scope} onChange={setScope}
            options={[{ value: 'mine', label: 'המטמיעים שלי' }, { value: 'all', label: 'כל הצוות' }]} />
        )}
        <button type="button" className="btn row-end" onClick={() => exportXlsx.run()} disabled={!siteId || exportXlsx.busy}>
          <Download /> {exportXlsx.busy ? 'מייצא…' : 'ייצוא לאקסל'}
        </button>
      </div>

      {(schedule.data?.weekNotes ?? []).map((n) => (
        <div key={n.week_start} className="note-strip"><NotebookPen size={17} aria-hidden="true" /><div>{n.note}</div></div>
      ))}

      <StateView
        loading={schedule.first || siteList.first}
        skeleton
        error={schedule.error ?? siteList.error}
        onRetry={schedule.reload}
        empty={!schedule.loading && entries.length === 0 && leads.length === 0}
        emptyProps={{ icon: '👥', title: mode === 'day' ? 'אין פעילות מתוכננת ביום הזה' : 'אין פעילות מתוכננת בשבוע הזה' }}
      >
        {view === 'list'
          ? <TeamList days={days} entries={entries} fields={fields} />
          : <TeamMatrix days={days} entries={entries} leads={leads} by={view} />}
      </StateView>
    </>
  );
}

/** מטריצה. בכל יום מוצגות רק המשמרות שיש בו, ולפחות אחת. אותו מבנה כמו באקסל. */
function TeamMatrix({ days, entries, leads, by }) {
  const columns = days.flatMap((day) => {
    const used = CATEGORIES.filter((c) => entries.some((e) => e.date === day && e.category === c.id));
    return (used.length ? used : [CATEGORIES[0]]).map((c, i) => ({ day, first: i === 0, ...c }));
  });
  const spans = days.map((day) => ({ day, span: columns.filter((c) => c.day === day).length }));
  const keyOf = (e) => (by === 'person' ? e.name : e.domain) || 'כללי';
  const rows = [...new Set(entries.map(keyOf))]
    .sort((a, b) => (a === 'כללי') - (b === 'כללי') || a.localeCompare(b, 'he'));
  const now = today();

  return (
    <Panel flush>
      <div className="board-scroll">
        <table className="board" style={{ minWidth: 140 + columns.length * 128 }}>
          <thead>
            <tr>
              <th className="corner" rowSpan={2} scope="col">{by === 'person' ? 'שם' : 'תחום'}</th>
              {spans.map(({ day, span }) => (
                <th key={day} colSpan={span} scope="colgroup" className={day === now ? 'is-today' : undefined}>
                  {dayName(day)} <span className="tnum" style={{ fontWeight: 400 }}>{fmtDate(day)}</span>
                </th>
              ))}
            </tr>
            <tr>{columns.map((c) => <th key={c.day + c.id} scope="col" className={`sh-${c.id}`}>{c.label}</th>)}</tr>
          </thead>
          <tbody>
            {leads.length > 0 && (
              <tr>
                <th scope="row">מלווים</th>
                {spans.map(({ day, span }) => (
                  <td key={day} colSpan={span}>
                    {leads.filter((l) => l.date === day).map((l) => (
                      <div key={`${l.personId}-${l.domain}`} className="board-entry"><strong>{l.name}</strong><small>{l.domain}</small></div>
                    ))}
                  </td>
                ))}
              </tr>
            )}
            {rows.map((row) => (
              <tr key={row}>
                <th scope="row">{row}</th>
                {columns.map((c) => (
                  <td key={c.day + c.id} className={`sh-${c.id}`}>
                    {entries.filter((e) => keyOf(e) === row && e.date === c.day && e.category === c.id).map((e, i) => (
                      <div key={i} className="board-entry" title={[e.name, e.activity, e.location, e.time, e.status].filter(Boolean).join(' · ')}>
                        <strong>{by === 'person' ? (e.activity ?? e.status) : (e.name ?? e.activity ?? e.status)}</strong>
                        <small>{[by === 'person' ? e.domain : e.name && e.activity, e.location].filter(Boolean).join(' · ')}</small>
                        {e.time && <small className="tnum">{e.time}</small>}
                      </div>
                    ))}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}

function TeamList({ days, entries, fields }) {
  const columns = Object.keys(LABELS).filter((k) => fields.includes(k) || (k === 'location' && fields.includes('site')));
  return days.map((day) => {
    const items = entries.filter((e) => e.date === day);
    return (
      <Panel key={day} title={`${dayName(day)} ${fmtDate(day)}`} flush>
        {items.length === 0 ? <p className="small muted" style={{ padding: '10px 18px 14px' }}>אין פעילות מתוכננת</p> : (
          <div className="table-wrap">
            <table className="table table-cards">
              <thead><tr>{columns.map((key) => <th key={key}>{LABELS[key]}</th>)}</tr></thead>
              <tbody>
                {items.map((entry, i) => (
                  <tr key={i}>
                    {columns.map((key) => (
                      <td key={key} data-label={LABELS[key]}>
                        {key === 'name' ? <Person name={entry.name} size={26} />
                          : key === 'status' ? <Tag tone={entry.kind === 'shift' ? 'accent' : ''}>{entry.status}</Tag>
                            : key === 'time' ? <span className="tnum">{entry.time ?? '—'}</span> : (entry[key] ?? '—')}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    );
  });
}
