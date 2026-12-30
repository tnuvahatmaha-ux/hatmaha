import { useState } from 'react';
import { Download } from 'lucide-react';
import { useApi } from '../lib/useApi.js';
import { download } from '../lib/api.js';
import { useToast } from '../context/ToastContext.jsx';
import { ViewHead } from '../components/layout/AppLayout.jsx';
import { Panel, StateView, Tag, Segmented, Empty } from '../components/ui/index.jsx';
import { fmtDate, dayName, today, addDays, weekStartOf, STATUS_NAMES } from '../lib/format.js';
import { ChartPanel, SERIES } from '../components/charts.jsx';
import { ScheduleRow } from '../components/ScheduleRow.jsx';
import { PersonReport } from '../components/PersonReport.jsx';
import { ActivityDetailDialog } from '../components/ActivityDetail.jsx';

/** דוחות: גרף תחילה, הנתונים בלחיצה, וייצוא של שניהם. */
export default function Reports() {
  const [tab, setTab] = useState('workload');
  const [personId, setPersonId] = useState('');
  const [range, setRange] = useState({
    from: weekStartOf(today()),
    to: addDays(weekStartOf(today()), 27),
    siteId: '',
    domainId: '',
  });

  const sites = useApi('/api/sites');
  const domains = useApi('/api/settings/domains');

  return (
    <>
      <ViewHead
        title="דוחות"
        actions={
          <Segmented
            label="סוג הדוח"
            value={tab}
            onChange={setTab}
            options={[
              { value: 'workload', label: 'שעות' },
              { value: 'person', label: 'לפי מטמיע' },
              { value: 'coverage', label: 'כיסוי' },
              { value: 'training', label: 'הכשרה' },
              { value: 'requests', label: 'בקשות' },
            ]}
          />
        }
      />

      {tab === 'person' ? <PersonTab personId={personId} setPersonId={setPersonId} /> : (<>
      <div className="toolbar">
        <input type="date" value={range.from} max={range.to} onChange={(e) => e.target.value && setRange({ ...range, from: e.target.value })} aria-label="מתאריך" />
        <input type="date" value={range.to} min={range.from} onChange={(e) => e.target.value && setRange({ ...range, to: e.target.value })} aria-label="עד תאריך" />
        <select value={range.siteId} onChange={(e) => setRange({ ...range, siteId: e.target.value })} aria-label="אתר">
          <option value="">כל האתרים</option>
          {(sites.data?.sites ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        {['workload', 'training'].includes(tab) && (
          <select value={range.domainId} onChange={(e) => setRange({ ...range, domainId: e.target.value })} aria-label="תחום">
            <option value="">כל התחומים</option>
            {(domains.data?.domains ?? []).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        )}
      </div>

      {tab === 'workload' && <Workload range={range} />}
      {tab === 'coverage' && <Coverage range={range} sites={sites.data?.sites ?? []} />}
      {tab === 'training' && <Training range={range} />}
      {tab === 'requests' && <Requests range={range} />}
      </>)}
    </>
  );
}

/** דוח למטמיע אחד: הלו״ז הנוכחי שלו, ושעות / משמרות / נוכחות / חופשים לפי שבוע וחודש */
function PersonTab({ personId, setPersonId }) {
  const [siteId, setSiteId] = useState('');
  const sites = useApi('/api/sites');
  const people = useApi('/api/users', { status: 'active', siteId: siteId || undefined, limit: 500 });
  const implementers = (people.data?.users ?? [])
    .filter((u) => ['implementer', 'lead'].includes(u.base_role))
    .sort((a, b) => a.full_name.localeCompare(b.full_name, 'he'));
  const [view, setView] = useState('hours');

  return (
    <>
        <div className="toolbar">
          <select value={siteId} onChange={(e) => setSiteId(e.target.value)} aria-label="אתר" style={{ width: 'auto' }}>
            <option value="">כל האתרים</option>
            {(sites.data?.sites ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          <select value={personId} onChange={(e) => setPersonId(e.target.value)} aria-label="מטמיע" style={{ width: 'auto', minWidth: 200 }}>
            <option value="">בחירת מטמיע</option>
            {implementers.map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}
          </select>
          {personId && (
            <Segmented label="תצוגה" value={view} onChange={setView}
              options={[{ value: 'hours', label: 'שעות והיסטוריה' }, { value: 'schedule', label: 'לו״ז נוכחי' }]} />
          )}
        </div>
      {!personId
        ? <Empty icon="👤" title="בחירת מטמיע תציג כאן את הדוח שלו" />
        : view === 'hours' ? <PersonReport userId={personId} /> : <PersonWeek userId={personId} />}
    </>
  );
}

/** הלו״ז של המטמיע לשבועיים הקרובים — אותו מקור כמו "הלו״ז שלי" שלו */
function PersonWeek({ userId }) {
  const from = weekStartOf(today());
  const schedule = useApi('/api/schedule/me', { from, to: addDays(from, 13), userId });
  const [openActivity, setOpenActivity] = useState(null);
  const items = schedule.data?.items ?? [];
  const days = [...new Set(items.map((i) => i.entry_date))];
  return (
    <StateView loading={schedule.first} error={schedule.error} onRetry={schedule.reload}
      empty={!schedule.loading && items.length === 0} emptyProps={{ icon: '🗓️', title: 'אין שיבוצים בשבועיים הקרובים' }}>
      {days.map((d) => (
        <Panel key={d} title={`${dayName(d)} ${fmtDate(d)}`} flush>
          <ul className="sched-list">
            {items.filter((i) => i.entry_date === d).map((i) => <ScheduleRow key={`${i.kind}-${i.id}`} item={i} onOpen={setOpenActivity} />)}
          </ul>
        </Panel>
      ))}
      {openActivity && <ActivityDetailDialog activityId={openActivity} onClose={() => setOpenActivity(null)} />}
    </StateView>
  );
}

const HOURS = [
  { key: 'shift', label: 'משמרות', color: SERIES[0] },
  { key: 'activity', label: 'פעילויות', color: SERIES[1] },
];

function Workload({ range }) {
  const report = useApi('/api/reports/workload', range);
  const rows = report.data?.rows ?? [];
  const total = rows.reduce((sum, r) => sum + Number(r.total_hours ?? 0), 0);

  return (
    <StateView loading={report.first} skeleton error={report.error} onRetry={report.reload}>
      <ChartPanel
        title="שעות לפי מטמיע"
        subtitle={rows.length ? `${Math.round(total * 10) / 10} שעות בסך הכול, ${Math.round((total / rows.length) * 10) / 10} בממוצע למטמיע` : undefined}
        rows={rows.map((r) => ({ id: r.user_id, label: r.full_name, values: { shift: Number(r.shift_hours), activity: Number(r.activity_hours) } }))}
        series={HOURS}
        limit={20}
        labelName="שם"
        data={{ path: '/api/reports/workload/export.xlsx', query: range, filename: `שעות ${range.from}.xlsx` }}
      />
    </StateView>
  );
}

const COVER = [{ key: 'assigned', label: 'משובצים', color: SERIES[0] }];
const REQUIRED = { key: 'required', label: 'תקן' };

function Coverage({ range, sites }) {
  // הדוח הוא לאתר אחד. בלי בחירה מוצג הראשון ברשימה.
  const siteId = range.siteId || sites[0]?.id;
  const params = { from: range.from, to: range.to, siteId };
  const report = useApi(siteId ? '/api/reports/coverage' : null, params);
  const rows = report.data?.rows ?? [];

  const sumBy = (key, label) => {
    const map = new Map();
    for (const r of rows) {
      const k = key(r);
      const row = map.get(k) ?? { id: k, ...label(r), values: { assigned: 0, required: 0, gap: 0 } };
      row.values.assigned += r.assigned;
      row.values.required += r.required_staff;
      row.values.gap += r.gap;
      map.set(k, row);
    }
    return [...map.values()];
  };
  const byDay = sumBy((r) => r.date, (r) => ({ label: `${dayName(r.date)} ${fmtDate(r.date)}`, short: fmtDate(r.date) }));
  const gaps = sumBy((r) => r.shift_type_id, (r) => ({ label: `${r.location_name}, ${r.shift_name}` }))
    .filter((r) => r.values.gap > 0).sort((a, b) => b.values.gap - a.values.gap);
  const missing = gaps.reduce((n, r) => n + r.values.gap, 0);
  const file = { path: '/api/reports/coverage/export.xlsx', query: params, filename: `כיסוי משמרות ${range.from}.xlsx` };

  return (
    <StateView loading={report.first} skeleton error={report.error} onRetry={report.reload}
      empty={!siteId} emptyProps={{ icon: '🏥', title: 'אין אתר להצגה' }}>
      <div className="charts">
        <ChartPanel className="span-all" type="columns" title={`כיסוי לפי יום, ${sites.find((s) => s.id === siteId)?.name ?? ''}`}
          subtitle={rows.length ? (missing ? `חסרים ${missing} שיבוצים בטווח` : 'כל המשמרות בתקן') : undefined}
          rows={byDay} series={COVER} target={REQUIRED} labelName="יום" data={file}
          table={(
            <table className="table">
              <thead><tr><th>תאריך</th><th>מיקום</th><th>משמרת</th><th>תקן</th><th>משובצים</th><th>חוסר</th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={`${r.date}-${r.shift_type_id}`}>
                    <td>{dayName(r.date)} {fmtDate(r.date)}</td><td>{r.location_name}</td><td>{r.shift_name}</td>
                    <td className="tnum">{r.required_staff}</td><td className="tnum">{r.assigned}</td>
                    <td>{r.gap > 0 ? <Tag tone="warn">{r.gap}</Tag> : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )} />
        {rows.length > 0 && (
          <ChartPanel className="span-all" title="איפה חסרים אנשים" rows={gaps}
            series={[{ key: 'gap', label: 'שיבוצים חסרים', color: SERIES[1] }]} labelName="משמרת" data={file}
            empty="אין משמרות בחוסר בטווח הזה." />
        )}
      </div>
    </StateView>
  );
}

function Training({ range }) {
  const filters = { siteId: range.siteId, domainId: range.domainId };
  const report = useApi('/api/reports/training', filters);
  const rows = report.data?.rows ?? [];
  const statuses = new Map();
  for (const r of rows) {
    const name = r.training_status ?? 'ללא סטטוס';
    statuses.set(name, (statuses.get(name) ?? 0) + 1);
  }
  const file = { path: '/api/reports/training/export.xlsx', query: filters, filename: 'הכשרה.xlsx' };

  return (
    <StateView loading={report.first} skeleton error={report.error} onRetry={report.reload}>
      <div className="charts">
        <ChartPanel title="התקדמות במסלול" subtitle="ממוצע השלבים שאושרו" unit="%" max={100} labelName="שם" data={file}
          rows={rows.map((r) => ({
            id: r.user_id, label: r.full_name, values: { percent: r.percent },
            note: `${r.completed_items} מתוך ${r.total_items} שלבים הושלמו`,
          }))}
          series={[{ key: 'percent', label: 'התקדמות', color: SERIES[0] }]} />
        <ChartPanel title="מטמיעים לפי סטטוס" labelName="סטטוס" data={file}
          rows={[...statuses].map(([label, n]) => ({ label, values: { n } })).sort((a, b) => b.values.n - a.values.n)}
          series={[{ key: 'n', label: 'מטמיעים', color: SERIES[2] }]} />
      </div>
      <TrainingProgress filters={filters} />
    </StateView>
  );
}

/** התקדמות לפי שלב: מאושר מול צפוי לפי לוח הזמנים */
function TrainingProgress({ filters }) {
  const toast = useToast();
  const report = useApi('/api/training/report', filters);
  const rows = report.data?.rows ?? [];
  return (
    <Panel
      title="שלבי ההכשרה"
      subtitle="ההתקדמות שאושרה מול הצפוי לפי התאריכים"
      actions={rows.length > 0 && <button type="button" className="btn btn-sm btn-ghost"
        onClick={() => download('/api/training/report/export.csv', filters, 'התקדמות-הכשרה.csv').catch(toast.error)}><Download /> ייצוא</button>}
      flush
    >
      <StateView loading={report.first} skeleton error={report.error} onRetry={report.reload}
        empty={!report.loading && rows.length === 0}
        emptyProps={{ icon: '🎓', title: 'עדיין אין תוכניות הכשרה', text: 'יוצרים תוכנית במסך ״הכשרה״.' }}>
        <div className="table-wrap" style={{ maxHeight: 520, overflow: 'auto' }}>
          <table className="table table-cards">
            <thead><tr><th>מטמיע</th><th>שלב</th><th>תאריכים</th><th>התקדמות</th><th>צפוי</th><th /></tr></thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i}>
                  <td data-label="מטמיע" className="bold">{r.full_name}<div className="tiny muted">{r.mentor_name ?? ''}</div></td>
                  <td data-label="שלב">{r.item_title}</td>
                  <td data-label="תאריכים" className="tnum small">{r.start_on ? fmtDate(r.start_on) : '—'} – {r.due_on ? fmtDate(r.due_on) : '—'}</td>
                  <td data-label="התקדמות">
                    <div className="progress"><div className="progress-fill" style={{ width: `${r.progress_pct}%` }} /></div>
                    <span className="tnum small bold">{r.progress_pct}%</span>
                  </td>
                  <td data-label="צפוי" className="tnum small">{r.expected_pct != null ? `${r.expected_pct}%` : '—'}</td>
                  <td>{r.completed_on ? <Tag tone="ok">הושלם</Tag> : r.behind ? <Tag tone="warn">בפיגור</Tag> : null}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </StateView>
    </Panel>
  );
}

const DECISIONS = [
  { key: 'approved', label: 'אושרו', color: SERIES[0] },
  { key: 'submitted', label: 'ממתינות', color: SERIES[1] },
  { key: 'rejected', label: 'נדחו', color: SERIES[3] },
  { key: 'other', label: 'טיוטה או בוטלו', color: SERIES[2] },
];

function Requests({ range }) {
  const params = { from: range.from, to: range.to, siteId: range.siteId };
  const report = useApi('/api/reports/requests', params);
  const types = new Map();
  for (const r of report.data?.requests ?? []) {
    const row = types.get(r.type_name) ?? { label: r.type_name, values: {} };
    const key = DECISIONS.some((d) => d.key === r.status) ? r.status : 'other';
    row.values[key] = (row.values[key] ?? 0) + r.count;
    types.set(r.type_name, row);
  }
  const exceptions = report.data?.exceptions ?? [];
  const file = { path: '/api/reports/requests/export.xlsx', query: params, filename: `בקשות ${range.from}.xlsx` };

  return (
    <StateView loading={report.first} skeleton error={report.error} onRetry={report.reload}>
      <div className="charts">
        <ChartPanel className="span-all" title="בקשות לפי סוג" rows={[...types.values()]} series={DECISIONS} labelName="סוג" data={file}
          empty="אין בקשות בטווח הזה." />
        <ChartPanel title="חריגות לפי החלטה" labelName="סטטוס" data={file} empty="אין חריגות בטווח הזה."
          rows={exceptions.map((r) => ({ label: STATUS_NAMES[r.status] ?? r.status, values: { count: r.count } }))}
          series={[{ key: 'count', label: 'חריגות', color: SERIES[2] }]} />
        <ChartPanel title="זמן ממוצע להחלטה בחריגה" labelName="סטטוס" data={file} unit=" ש׳" empty="עדיין לא הוכרעו חריגות בטווח הזה."
          rows={exceptions.filter((r) => r.avg_hours_to_decision != null)
            .map((r) => ({ label: STATUS_NAMES[r.status] ?? r.status, values: { hours: Number(r.avg_hours_to_decision) } }))}
          series={[{ key: 'hours', label: 'שעות עד החלטה', color: SERIES[0] }]} />
      </div>
    </StateView>
  );
}
