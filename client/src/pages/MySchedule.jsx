import { useState } from 'react';
import { NotebookPen } from 'lucide-react';
import { useApi } from '../lib/useApi.js';
import { ViewHead } from '../components/layout/AppLayout.jsx';
import { Panel, StateView, Segmented, WeekNav, Empty, Notice } from '../components/ui/index.jsx';
import { fmtDate, fmtWeekRange, dayName, today, addDays, weekStartOf, weekDays } from '../lib/format.js';
import { usePermissions } from '../context/PermissionsContext.jsx';
import { ScheduleRow } from '../components/ScheduleRow.jsx';
import { ActivityDetailDialog } from '../components/ActivityDetail.jsx';
import { PersonReport } from '../components/PersonReport.jsx';

/** הלו״ז האישי. חפיפות מסומנות, כפי ש-§7 דורש. */
export default function MySchedule() {
  const { profile } = usePermissions();
  const [view, setView] = useState('schedule');
  const [openActivity, setOpenActivity] = useState(null);
  const [mode, setMode] = useState('week');
  const [anchor, setAnchor] = useState(today());

  const from = mode === 'week' ? weekStartOf(anchor) : anchor;
  const to = mode === 'week' ? addDays(from, 6) : anchor;

  const schedule = useApi('/api/schedule/me', { from, to });
  const items = schedule.data?.items ?? [];
  const overlaps = items.filter((i) => i.overlap);

  const days = mode === 'week' ? weekDays(from) : [anchor];

  return (
    <>
      <ViewHead
        title="הלו״ז שלי"
        actions={
          <>
            <Segmented
              label="מסך"
              value={view}
              onChange={setView}
              options={[{ value: 'schedule', label: 'לו״ז' }, { value: 'hours', label: 'דוח שעות' }]}
            />
            {view === 'schedule' && (<>
            <Segmented
              label="תצוגה"
              value={mode}
              onChange={setMode}
              options={[{ value: 'day', label: 'יומי' }, { value: 'week', label: 'שבועי' }]}
            />
            <WeekNav
              label={mode === 'week' ? fmtWeekRange(from) : `${dayName(anchor)} ${fmtDate(anchor)}`}
              onPrev={() => setAnchor(addDays(anchor, mode === 'week' ? -7 : -1))}
              onNext={() => setAnchor(addDays(anchor, mode === 'week' ? 7 : 1))}
              onToday={() => setAnchor(today())}
            />
            </>)}
          </>
        }
      />

      {view === 'hours' ? <PersonReport userId={profile?.id} self /> : (<>

      {overlaps.length > 0 && (
        <Notice tone="danger" icon="⚠" title="יש חפיפות בלו״ז שלך">
          כדאי לפנות למדריך או למנהל ההטמעה.
        </Notice>
      )}

      {(schedule.data?.weekNotes ?? []).map((n) => (
        <div key={`${n.site_id}-${n.week_start}`} className="note-strip">
          <NotebookPen size={17} aria-hidden="true" />
          <div>{(schedule.data.weekNotes.length > 1) && <strong>{n.site_name}, שבוע {fmtDate(n.week_start)}: </strong>}{n.note}</div>
        </div>
      ))}

      <StateView
        skeleton
        loading={schedule.first}
        error={schedule.error}
        onRetry={schedule.reload}
        empty={!schedule.loading && items.length === 0}
        emptyProps={{ icon: '🗓️', title: 'אין פעילויות או שיבוצים בטווח הזה' }}
      >
        {days.map((date) => {
          const dayItems = items.filter((i) => i.entry_date === date);
          if (mode === 'week' && dayItems.length === 0) return null;

          return (
            <Panel key={date} title={`${dayName(date)} ${fmtDate(date)}${date === today() ? ', היום' : ''}`} flush>
              {dayItems.length === 0 ? (
                <Empty icon="☕" title="אין פעילויות ביום הזה" />
              ) : (
                <ul className="sched-list">
                  {dayItems.map((item) => <ScheduleRow key={`${item.kind}-${item.id}`} item={item} onOpen={setOpenActivity} />)}
                </ul>
              )}
            </Panel>
          );
        })}
      </StateView>
      </>)}

      {openActivity && <ActivityDetailDialog activityId={openActivity} onClose={() => setOpenActivity(null)} />}
    </>
  );
}
