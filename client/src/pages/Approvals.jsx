import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useApi } from '../lib/useApi.js';
import { usePermissions } from '../context/PermissionsContext.jsx';
import { ViewHead, Person } from '../components/layout/AppLayout.jsx';
import { Panel, StateView, Tag, Notice, Modal, Segmented, SelectBar, useSelection } from '../components/ui/index.jsx';
import { DecisionButtons } from '../components/decisions.jsx';
import { Facts, requestHours } from '../components/Facts.jsx';
import { RequestManageDialog } from '../components/RequestManage.jsx';
import {
  addDays, today, dayName, fmtClock, fmtDate, fmtDateTime, fmtTime, fmtWeekRange,
  AVAIL_VALUES, STATUS_NAMES, statusTone, SEVERITY_NAMES, SEVERITY_TONE,
} from '../lib/format.js';

/**
 * תור האישורים: בקשות, חריגות, זמינות ושעות בדיעבד.
 *
 * אותה שורה בכל תור: סימון, מי, על מה, והפירוט שכתב המגיש. אפשר לאשר
 * אחד־אחד, או לסמן כמה ולהחליט יחד. נימוק נדרש רק בדחייה.
 */
export default function Approvals() {
  const { can } = usePermissions();
  const [params, setParams] = useSearchParams();
  const [allAvailability, setAllAvailability] = useState(false);

  const seesAvailability = can('availability', 'approve');
  const seesHours = can('attendance', 'approve');
  const exceptions = useApi('/api/exceptions', { status: 'pending', limit: 200 });
  const requests = useApi('/api/requests', { status: 'submitted', limit: 200 });
  const availability = useApi(seesAvailability ? '/api/availability/pending' : null, allAvailability ? { all: '1' } : undefined);
  const hours = useApi(seesHours ? '/api/attendance/pending' : null);

  const exceptionRows = exceptions.data?.exceptions ?? [];
  // בקשה שיש עליה חריגה פתוחה מוכרעת דרך החריגה, ולכן מופיעה רק שם
  const requestRows = (requests.data?.requests ?? []).filter((r) => !r.has_pending_exception);
  const declarationRows = availability.data?.declarations ?? [];
  const hourRows = hours.data?.records ?? [];

  const count = (label, n) => (n ? `${label} (${n})` : label);
  const options = [
    { value: 'requests', label: count('בקשות', requestRows.length) },
    { value: 'exceptions', label: count('חריגות', exceptionRows.length) },
    seesAvailability && { value: 'availability', label: count('זמינות', declarationRows.filter((d) => d.status === 'pending_approval').length) },
    seesHours && { value: 'hours', label: count('שעות', hourRows.length) },
    { value: 'history', label: 'היסטוריה' },
  ].filter(Boolean);

  // בלי בחירה מפורשת נפתחת הלשונית הראשונה שיש בה משהו
  const firstFull = requestRows.length ? 'requests' : exceptionRows.length ? 'exceptions'
    : declarationRows.length ? 'availability' : hourRows.length ? 'hours' : 'requests';
  const asked = params.get('tab');
  const tab = options.some((o) => o.value === asked) ? asked : firstFull;

  const reloadAll = () => { exceptions.reload(); requests.reload(); availability.reload(); hours.reload(); };

  return (
    <>
      <ViewHead
        title="אישורים"
        actions={<Segmented label="סוג הפריטים" value={tab} onChange={(t) => setParams({ tab: t }, { replace: true })} options={options} />}
      />

      {tab === 'requests' && (
        <Queue query={requests} kind="requests" rows={requestRows} onChanged={reloadAll} emptyTitle="אין בקשות שממתינות להחלטה"
          render={(r) => ({
            name: r.user_name,
            sub: [r.site_name, r.submitted_at && `הוגשה ${fmtDateTime(r.submitted_at)}`].filter(Boolean).join(' · '),
            main: <><strong>{r.type_name}</strong> · {dayName(r.constraint_date)} {fmtDate(r.constraint_date)} · {requestHours(r.start_time, r.end_time)}</>,
            quote: r.note,
          })}
          detail={(r, close) => <RequestManageDialog request={r} onClose={close} onChanged={reloadAll} />}
        />
      )}

      {tab === 'exceptions' && (
        <Queue query={exceptions} kind="exceptions" rows={exceptionRows} onChanged={reloadAll} emptyTitle="אין חריגות פתוחות"
          render={(ex) => ({
            name: ex.target_name ?? ex.requested_by_name,
            sub: [ex.site_name, `הוגשה ${fmtDateTime(ex.created_at)}`, ex.expires_at && `בתוקף עד ${fmtDate(ex.expires_at.slice(0, 10))}`].filter(Boolean).join(' · '),
            main: ex.request_id
              ? <><strong>{ex.request_type}</strong> · {dayName(ex.request_date)} {fmtDate(ex.request_date)} · {requestHours(ex.request_start, ex.request_end)}</>
              : <strong>{ex.rule_name}</strong>,
            extra: ex.summary,
            quote: ex.request_note,
          })}
          detail={(ex, close) => <ExceptionDialog exceptionId={ex.id} onClose={close} onDecided={() => { close(); reloadAll(); }} />}
        />
      )}

      {tab === 'availability' && (
        <Queue query={availability} kind="availability" rows={declarationRows} onChanged={reloadAll}
          emptyTitle="אין הגשות זמינות שממתינות להחלטה"
          tools={(
            <label className="check small">
              <input type="checkbox" checked={allAvailability} onChange={(e) => setAllAvailability(e.target.checked)} />
              <span>גם הגשות תקינות</span>
            </label>
          )}
          render={(d) => ({
            name: d.user_name,
            sub: [d.site_name, `הוגשה ${fmtDateTime(d.submitted_at)}`].filter(Boolean).join(' · '),
            main: <><strong>שבוע {fmtWeekRange(d.week_start)}</strong> · {availabilityText(d.cells)}</>,
            extra: (d.violations ?? []).map((v) => v.detail?.message ?? v.kind).join(' · '),
            quote: d.note,
          })}
          detail={(d, close) => <AvailabilityDialog declaration={d} onClose={close} onDecided={() => { close(); reloadAll(); }} />}
        />
      )}

      {tab === 'hours' && (
        <Queue query={hours} kind="attendance" rows={hourRows} onChanged={reloadAll} emptyTitle="אין דיווחי שעות שממתינים"
          render={(h) => ({
            name: h.full_name,
            sub: [h.site_name, `דווח ${fmtDateTime(h.created_at)}`].filter(Boolean).join(' · '),
            main: <><strong>{dayName(h.work_date)} {fmtDate(h.work_date)}</strong> · <span className="tnum">{fmtTime(h.clock_in_at)}–{fmtTime(h.clock_out_at)}</span> · {Number(h.hours)} שעות</>,
            extra: h.planned_start
              ? <>לפי הסידור: <span className="tnum">{fmtTime(h.planned_start)}–{fmtTime(h.planned_end)}</span></>
              : 'אין משמרת מתאימה בסידור',
            quote: h.note,
          })}
        />
      )}

      {tab === 'history' && <DecidedRequests onChanged={reloadAll} />}
    </>
  );
}

/** "לא יכול: ראשון 07:00–15:00, שני כל היום" */
function availabilityText(cells = []) {
  if (!cells.length) return 'זמין בכל השבוע';
  const of = (value) => cells.filter((c) => c.value === value)
    .map((c) => `${dayName(c.date)} ${fmtClock(c.startTime)}–${fmtClock(c.endTime)}`).join(', ');
  return ['cannot', 'prefer_not'].filter((v) => of(v)).map((v) => `${AVAIL_VALUES[v].label}: ${of(v)}`).join(' · ');
}

function Queue({ query, kind, rows, onChanged, render, detail, tools, emptyTitle }) {
  const selection = useSelection(rows.map((r) => r.id));
  const [open, setOpen] = useState(null);
  const done = () => { selection.clear(); onChanged(); };

  return (
    <Panel flush>
      <StateView loading={query.first} skeleton error={query.error} onRetry={query.reload}>
        <div className="row" style={{ padding: '10px 18px', borderBlockEnd: rows.length ? '1px solid var(--line-soft)' : undefined }}>
          {rows.length > 0 && (
            <label className="check small">
              <input type="checkbox" className="pick" checked={selection.all} onChange={selection.toggleAll} />
              <span>סימון הכול</span>
            </label>
          )}
          <span className="row-end">{tools}</span>
        </div>
        <StateView empty={rows.length === 0} emptyProps={{ icon: '✓', title: emptyTitle }}>
          {rows.map((row) => {
            const { name, sub, main, extra, quote } = render(row);
            return (
              <article key={row.id} className={`queue-item${selection.has(row.id) ? ' is-picked' : ''}`}>
                <input type="checkbox" className="pick" checked={selection.has(row.id)} onChange={() => selection.toggle(row.id)} aria-label={`סימון: ${name}`} />
                <Person name={name} sub={sub} />
                <span className="row" style={{ gap: 6 }}>
                  {detail && <button type="button" className="btn btn-sm btn-ghost" onClick={() => setOpen(row)}>פרטים</button>}
                  <DecisionButtons kind={kind} ids={[row.id]} name={name} onDone={onChanged} />
                </span>
                <div style={{ gridColumn: '2 / -1' }}>
                  <div>{main}</div>
                  {extra && <div className="small muted">{extra}</div>}
                </div>
                {quote && <div className="quote">{quote}</div>}
              </article>
            );
          })}
        </StateView>
        <SelectBar selection={selection}>
          <DecisionButtons kind={kind} ids={selection.ids} onDone={done} />
        </SelectBar>
      </StateView>
      {open && detail(open, () => setOpen(null))}
    </Panel>
  );
}

function ExceptionDialog({ exceptionId, onClose, onDecided }) {
  const detail = useApi(`/api/exceptions/${exceptionId}`);
  const ex = detail.data?.exception;
  const results = detail.data?.evaluation?.results ?? [];
  const failed = results.filter((r) => !r.passed);

  return (
    <Modal title="פרטי החריגה" onClose={onClose} width={620} footer={
      <>
        {detail.data?.canDecide && <DecisionButtons kind="exceptions" ids={[exceptionId]} name={ex.target_name} small={false} onDone={onDecided} />}
        <button type="button" className="btn btn-ghost" onClick={onClose}>סגירה</button>
      </>
    }>
      <StateView loading={detail.first} skeleton error={detail.error} onRetry={detail.reload}>
        {ex && (
          <>
            {!detail.data.canDecide && (
              <Notice tone="warn" icon="🔒">ההחלטה בחריגה הזו שייכת ל{ex.approver_name ?? 'גורם אחר'}.</Notice>
            )}
            <Notice tone="warn" icon="⚠" title={ex.rule_name ?? 'חריגה מחוק'}>{ex.summary}</Notice>
            <Facts rows={[
              ['על מי', ex.target_name],
              ['הגיש/ה', ex.requested_by_name],
              ['סוג הבקשה', ex.request_type],
              ['תאריך', ex.request_date && `${dayName(ex.request_date)} ${fmtDate(ex.request_date)}`],
              ['שעות', ex.request_start && requestHours(ex.request_start, ex.request_end)],
              ['פירוט', ex.request_note ?? ex.reason],
              ['אתר', ex.site_name],
              ['הוגשה', fmtDateTime(ex.created_at)],
              ['חוקים שלא עברו', failed.length > 0 && failed.map((r) => (
                <div key={r.name}><Tag tone={SEVERITY_TONE[r.severity]}>{SEVERITY_NAMES[r.severity]}</Tag> {r.name}</div>
              ))],
              ['חוקים שעברו', results.length - failed.length || null],
            ]} />
            <p className="small muted mt-3">באישור, הפעולה מתבצעת מיד, אחרי בדיקה חוזרת שהיא עדיין אפשרית. בדחייה היא לא תתבצע.</p>
          </>
        )}
      </StateView>
    </Modal>
  );
}

function AvailabilityDialog({ declaration: d, onClose, onDecided }) {
  const byValue = (value) => (d.cells ?? []).filter((c) => c.value === value).map((c, i) => (
    <div key={i}>{dayName(c.date)} {fmtDate(c.date)} <span className="tnum">{fmtClock(c.startTime)}–{fmtClock(c.endTime)}</span></div>
  ));
  return (
    <Modal title={`זמינות · ${d.user_name}`} onClose={onClose} footer={
      <>
        <DecisionButtons kind="availability" ids={[d.id]} name={d.user_name} small={false} onDone={onDecided} />
        <button type="button" className="btn btn-ghost" onClick={onClose}>סגירה</button>
      </>
    }>
      {(d.violations ?? []).length > 0 && (
        <Notice tone="warn" icon="⚠" title="חורג מהכללים">
          {d.violations.map((v, i) => <div key={i}>{v.detail?.message ?? v.kind}</div>)}
        </Notice>
      )}
      <Facts rows={[
        ['שבוע', fmtWeekRange(d.week_start)],
        ['אתר', d.site_name],
        ['לא יכול', d.cannot_count > 0 && <>{byValue('cannot')}<div className="small muted">{d.cannot_count} מתוך מכסה של {d.max_cannot_snapshot}</div></>],
        ['מעדיף שלא', d.prefer_not_count > 0 && <>{byValue('prefer_not')}<div className="small muted">{d.prefer_not_count} מתוך מכסה של {d.max_prefer_not_snapshot}</div></>],
        ['פירוט', d.note],
        ['הוגשה', fmtDateTime(d.submitted_at)],
      ]} />
      <p className="small muted mt-3">אחרי אישור, שיבוץ במשמרת שסומנה ״לא יכול״ ייחסם. אחרי דחייה הסימון נשאר כאזהרה בלבד.</p>
    </Modal>
  );
}

/* ── היסטוריה: בקשות שאושרו / נדחו / בוטלו ─────────────────── */

export function DecidedRequests({ onChanged, initialStatus = 'approved,rejected' }) {
  const [status, setStatus] = useState(initialStatus);
  const [range, setRange] = useState({ from: addDays(today(), -60), to: addDays(today(), 60) });
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState(null);
  const query = useApi('/api/requests', { status, from: range.from, to: range.to, limit: 200 });

  const rows = (query.data?.requests ?? []).filter(
    (r) => !search.trim() || r.user_name?.includes(search.trim()) || r.type_name?.includes(search.trim()),
  );

  return (
    <>
      <div className="toolbar">
        <Segmented label="סטטוס" value={status} onChange={setStatus} options={[
          { value: 'approved,rejected', label: 'הכול' }, { value: 'approved', label: 'אושרו' },
          { value: 'rejected', label: 'נדחו' }, { value: 'cancelled', label: 'בוטלו' },
        ]} />
        <input type="date" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} aria-label="מתאריך" />
        <input type="date" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} aria-label="עד תאריך" />
        <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="חיפוש לפי שם או סוג" aria-label="חיפוש" />
      </div>
      <Panel flush>
        <StateView loading={query.first} skeleton error={query.error} onRetry={query.reload}
          empty={!query.loading && rows.length === 0} emptyProps={{ icon: '🗓️', title: 'אין בקשות בטווח הזה' }}>
          <div className="table-wrap">
            <table className="table table-cards">
              <thead><tr><th>מטמיע</th><th>בקשה</th><th>פירוט</th><th>סטטוס</th><th>הוכרע</th><th /></tr></thead>
              <tbody>
                {rows.map((r) => {
                  const cancelled = r.status === 'cancelled';
                  const at = cancelled ? r.cancelled_at : r.decided_at;
                  return (
                    <tr key={r.id}>
                      <td data-label="מטמיע"><Person name={r.user_name} sub={r.site_name} size={28} /></td>
                      <td data-label="בקשה">
                        {r.type_name}
                        <div className="small muted">{dayName(r.constraint_date)} {fmtDate(r.constraint_date)} · {requestHours(r.start_time, r.end_time)}</div>
                      </td>
                      <td data-label="פירוט" className="small">{r.note ?? '—'}</td>
                      <td data-label="סטטוס"><Tag tone={statusTone(r.status)}>{STATUS_NAMES[r.status] ?? r.status}</Tag></td>
                      <td data-label="הוכרע" className="small">
                        {cancelled ? r.cancelled_by_name ?? '—' : r.auto_approved ? 'אוטומטית' : r.approver_name ?? '—'}
                        {at && <div className="muted">{fmtDateTime(at)}</div>}
                        {r.decision_note && <div className="muted">{r.decision_note}</div>}
                      </td>
                      <td><button type="button" className="btn btn-sm" onClick={() => setSelected(r)}>פרטים</button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </StateView>
      </Panel>
      {selected && (
        <RequestManageDialog request={selected} onClose={() => setSelected(null)}
          onChanged={() => { query.reload(); onChanged?.(); }} />
      )}
    </>
  );
}
