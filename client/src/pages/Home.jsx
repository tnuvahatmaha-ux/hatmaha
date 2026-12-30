import { useState } from 'react';
import { CalendarCheck, CheckCircle2, ClipboardCheck, Clock, NotebookPen, Scale } from 'lucide-react';
import { Link } from 'react-router-dom';
import { AttendanceCard } from '../components/AttendanceCard.jsx';
import { PushToggle } from '../components/PushToggle.jsx';
import { RequestManageDialog } from '../components/RequestManage.jsx';
import { ActivityDetailDialog } from '../components/ActivityDetail.jsx';
import { usePermissions } from '../context/PermissionsContext.jsx';
import { useApi } from '../lib/useApi.js';
import { ScheduleRow } from '../components/ScheduleRow.jsx';
import { ViewHead, Person } from '../components/layout/AppLayout.jsx';
import { Panel, StateView, Tag, Notice, Empty, Modal } from '../components/ui/index.jsx';
import { Facts, requestHours } from '../components/Facts.jsx';
import { fmtDate, dayName, today, addDays, ROLE_NAMES } from '../lib/format.js';

/**
 * מסך הבית.
 *
 * מציג לכל תפקיד את מה שרלוונטי לו: למטמיע — הלו״ז והזמינות, למדריך —
 * המטלות והצוות. שיוך חסר מוצג בבירור בראש המסך, כפי ש-§7 דורש.
 */
export default function Home() {
  const { profile, role, sites, domains, mentors, missingAssignments, can, submitsAvailability, missingMigrations } = usePermissions();
  const approver = can('requests', 'approve');

  const from = today();
  const to = addDays(from, 7);
  const schedule = useApi('/api/schedule/me', { from, to });
  const tasks = useApi(role === 'mentor' ? '/api/activities/my-tasks' : null);
  const team = useApi(role === 'mentor' ? '/api/settings/mentors/my-team' : null);
  const inbox = useApi('/api/updates/inbox');
  const pendingRequests = useApi(approver ? '/api/requests' : null, { status: 'submitted', limit: 100 });
  const pendingExceptions = useApi(approver ? '/api/exceptions' : null, { status: 'pending', limit: 100 });
  const pendingAvailability = useApi(can('availability', 'approve') ? '/api/availability/pending' : null);
  const pendingHours = useApi(can('attendance', 'approve') ? '/api/attendance/pending' : null);
  const approvedConstraints = useApi(approver ? '/api/requests' : null, {
    status: 'approved', from, to: addDays(from, 13), limit: 200,
  });
  const myRequests = useApi(submitsAvailability ? '/api/requests' : null, { status: 'draft', limit: 50 });
  const returned = (myRequests.data?.requests ?? []).filter((r) => r.returned_at && r.user_id === profile?.id);
  const [showApproved, setShowApproved] = useState(false);
  const [openActivity, setOpenActivity] = useState(null);
  const clocksIn = ['implementer', 'lead'].includes(role) && can('attendance', 'create'); // מדריך ומנהל לא מחתימים שעון

  const awaitingAck = (inbox.data?.updates ?? []).filter((u) => u.requires_ack && !u.acknowledged_at);
  const queues = [
    { tab: 'requests', label: 'בקשות', icon: ClipboardCheck, on: approver, n: (pendingRequests.data?.requests ?? []).filter((r) => !r.has_pending_exception).length },
    { tab: 'exceptions', label: 'חריגות', icon: Scale, on: approver, n: pendingExceptions.data?.exceptions?.length },
    { tab: 'availability', label: 'זמינות', icon: CalendarCheck, on: can('availability', 'approve'), n: pendingAvailability.data?.declarations?.length },
    { tab: 'hours', label: 'שעות בדיעבד', icon: Clock, on: can('attendance', 'approve'), n: pendingHours.data?.records?.length },
  ].filter((q) => q.on);

  const items = schedule.data?.items ?? [];
  const todayItems = items.filter((i) => i.entry_date === from);
  const upcoming = items.filter((i) => i.entry_date > from).slice(0, 6);

  return (
    <>
      <ViewHead
        title={`שלום, ${profile?.full_name?.split(' ')[0] ?? ''}`}
        subtitle={[ROLE_NAMES[role], sites.map((s) => s.name).join(', ')].filter(Boolean).join(' · ')}
      />

      {missingAssignments.length > 0 && (
        <Notice tone="warn" icon="⚠" title="חסרים שיוכים בפרופיל שלך">
          <div>{missingAssignments.join(' · ')}</div>
          <div className="small mt-3">
            בלי השיוכים האלה לא נוכל לשבץ אותך ולא תוכל/י להגיש זמינות.
              כדאי לפנות למנהל ההטמעה.
          </div>
        </Notice>
      )}

      {missingMigrations.length > 0 && (
        <Notice tone="danger" icon="⚠" title="המסד לא עודכן — חלק מהמסכים לא יעבדו">
          חסרות מיגרציות: {missingMigrations.join(', ')}. יש להריץ אותן ב-Supabase ← SQL Editor
          (לפי הסדר, מתוך התיקייה supabase/migrations). פירוט ב-DEPLOY.md, "תחזוקה שוטפת".
        </Notice>
      )}

      <PushToggle compact />

      {returned.length > 0 && (
        <Notice tone="warn" icon="⚠" title={`${returned.length} בקשות הוחזרו אליך לתיקון`}>
          <div className="row">
            <span className="small">{returned.slice(0, 2).map((r) => r.return_note).filter(Boolean).join(' · ')}</span>
            <Link to="/requests" className="btn btn-sm row-end">לתיקון</Link>
          </div>
        </Notice>
      )}

      {awaitingAck.length > 0 && (
        <Notice tone="warn" icon="💬" title={`${awaitingAck.length} הודעות ממתינות לאישור קריאה`}>
          <div className="row">
            <span>{awaitingAck.slice(0, 3).map((u) => u.title).join(' · ')}</span>
            <Link to="/messages" className="btn btn-sm row-end">לקריאה ואישור</Link>
          </div>
        </Notice>
      )}

      {(schedule.data?.weekNotes ?? []).map((n) => (
        <div key={`${n.site_id}-${n.week_start}`} className="note-strip"><NotebookPen size={17} aria-hidden="true" /><div>{n.note}</div></div>
      ))}

      <div className="home-grid">
        <div>
          <Panel title="היום" subtitle={`${dayName(from)} ${fmtDate(from)}`} flush>
            <StateView loading={schedule.first} skeleton error={schedule.error} onRetry={schedule.reload}
              empty={!schedule.loading && todayItems.length === 0} emptyProps={{ icon: '☕', title: 'אין פעילויות או שיבוצים להיום' }}>
              <ul className="sched-list">
                {todayItems.map((item) => <ScheduleRow key={`${item.kind}-${item.id}`} item={item} onOpen={setOpenActivity} />)}
              </ul>
            </StateView>
          </Panel>

          <Panel title="בקרוב" actions={<Link to="/schedule" className="btn btn-sm">הלו״ז המלא</Link>} flush>
            {upcoming.length === 0 ? <Empty icon="🗓️" title="אין פעילויות בשבוע הקרוב" /> : (
              <ul className="sched-list">
                {upcoming.map((item) => <ScheduleRow key={`${item.kind}-${item.id}`} item={item} showDate onOpen={setOpenActivity} />)}
              </ul>
            )}
          </Panel>
        </div>

        <aside>
          {clocksIn && <AttendanceCard />}

          {queues.length > 0 && (
            <Panel title="ממתין לאישורך" flush>
              {queues.map(({ tab, label, icon: Icon, n }) => (
                <Link key={tab} to={`/approvals?tab=${tab}`} className="stat-link"><Icon aria-hidden="true" /> {label} <strong>{n ?? '—'}</strong></Link>
              ))}
              {approver && (
                <button type="button" className="stat-link" onClick={() => setShowApproved(true)}>
                  <CheckCircle2 aria-hidden="true" /> אילוצים שאושרו לשבועיים הקרובים <strong>{approvedConstraints.data?.requests?.length ?? '—'}</strong>
                </button>
              )}
            </Panel>
          )}

          {submitsAvailability && can('availability', 'create') && (
            <Panel title="זמינות לשבוע הבא">
              <Link to="/requests" className="btn btn-primary">הגשת זמינות</Link>
            </Panel>
          )}

          {submitsAvailability && (
            <Panel title="הפרופיל שלי" actions={<Link to="/profile" className="btn btn-sm">עריכה</Link>}>
              <Facts rows={[
                ['אתר', sites.map((s) => s.name).join(', ') || '—'],
                ['תחום', domains.map((d) => d.name).join(', ') || '—'],
                ['מדריך ראשי', mentors.find((m) => m.is_primary)?.full_name ?? '—'],
                ['סטטוס הכשרה', profile?.training_status_name],
              ]} />
            </Panel>
          )}
        </aside>
      </div>

      {role === 'mentor' && (
        <>
          <Panel title="מטלות שדורשות טיפול" flush>
            <StateView
              loading={tasks.first}
              error={tasks.error}
              onRetry={tasks.reload}
              empty={!tasks.loading && (tasks.data?.tasks ?? []).length === 0}
              emptyProps={{ icon: '✓', title: 'אין מטלות פתוחות' }}
            >
              <div className="table-wrap">
                <table className="table table-cards">
                  <thead>
                    <tr>
                      <th>פעילות</th>
                      <th>מועד</th>
                      <th>נדרש</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {(tasks.data?.tasks ?? []).map((task) => (
                      <tr key={task.id}>
                        <td data-label="פעילות">{task.title ?? task.type_name}</td>
                        <td data-label="מועד" className="tnum">{fmtDate(task.activity_date)} {task.start_time?.slice(0, 5)}</td>
                        <td data-label="נדרש">
                          <Tag tone={new Date(task.ends_at) < new Date() ? 'warn' : 'accent'}>
                            {new Date(task.ends_at) < new Date() ? 'עדכון לאחר סיום' : 'הכנה'}
                          </Tag>
                        </td>
                        <td>
                          <Link to="/activities" className="btn btn-sm">פתיחה</Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </StateView>
          </Panel>

          <Panel
            title="הצוות שלי"
            actions={<Link to="/my-team" className="btn btn-sm">לכל הצוות</Link>}
            flush
          >
            <StateView
              loading={team.first}
              error={team.error}
              onRetry={team.reload}
              empty={!team.loading && (team.data?.team ?? []).length === 0}
              emptyProps={{ icon: '👥', title: 'עדיין לא שויכו אליך מטמיעים' }}
            >
              <div className="table-wrap">
                <table className="table table-cards">
                  <thead>
                    <tr>
                      <th>שם</th>
                      <th>אתר</th>
                      <th>תחום</th>
                      <th>סטטוס הכשרה</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(team.data?.team ?? []).slice(0, 8).map((person) => (
                      <tr key={person.id}>
                        <td data-label="שם"><Person name={person.full_name} size={28} /></td>
                        <td data-label="אתר">{person.sites.map((s) => s.name).join(', ') || '—'}</td>
                        <td data-label="תחום">{person.domains.map((d) => d.name).join(', ') || '—'}</td>
                        <td data-label="סטטוס הכשרה">
                          {person.training_status_name
                            ? <Tag>{person.training_status_name}</Tag>
                            : <span className="muted">—</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </StateView>
          </Panel>
        </>
      )}

      {openActivity && <ActivityDetailDialog activityId={openActivity} onClose={() => setOpenActivity(null)} />}
      {showApproved && <ApprovedConstraintsDialog query={approvedConstraints} onClose={() => setShowApproved(false)} />}
    </>
  );
}

/** האילוצים שאושרו לשבועיים הקרובים — ומכל שורה אפשר לנהל את הבקשה */
function ApprovedConstraintsDialog({ query, onClose }) {
  const [selected, setSelected] = useState(null);
  const rows = query.data?.requests ?? [];
  return (
    <>
      <Modal title="אילוצים שאושרו לשבועיים הקרובים" onClose={onClose} width={720}
        footer={<>
          <Link to="/approvals" className="btn btn-sm">להיסטוריה המלאה</Link>
          <button type="button" className="btn btn-ghost" onClick={onClose}>סגירה</button>
        </>}>
        <StateView loading={query.first} error={query.error} onRetry={query.reload}
          empty={!query.loading && rows.length === 0} emptyProps={{ icon: '✓', title: 'אין אילוצים מאושרים בשבועיים הקרובים' }}>
          <div className="table-wrap">
            <table className="table table-cards">
              <thead><tr><th>מטמיע</th><th>סוג</th><th>תאריך</th><th>שעות</th><th /></tr></thead>
              <tbody>
                {rows.slice().reverse().map((r) => (
                  <tr key={r.id}>
                    <td data-label="מטמיע" className="bold">{r.user_name}</td>
                    <td data-label="סוג">{r.type_name}</td>
                    <td data-label="תאריך" className="tnum">{dayName(r.constraint_date)} {fmtDate(r.constraint_date)}</td>
                    <td data-label="שעות">{requestHours(r.start_time, r.end_time)}</td>
                    <td><button type="button" className="btn btn-sm" onClick={() => setSelected(r)}>ניהול</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </StateView>
      </Modal>
      {selected && (
        <RequestManageDialog request={selected} onClose={() => setSelected(null)} onChanged={query.reload} />
      )}
    </>
  );
}
