import { useMemo, useState } from 'react';
import { useAction } from '../../lib/useApi.js';
import { del } from '../../lib/api.js';
import { useToast } from '../../context/ToastContext.jsx';
import { Empty, Segmented, Tag } from '../../components/ui/index.jsx';
import { dayName, fmtClock, fmtDate } from '../../lib/format.js';

/** השיבוצים כטבלה, לפי תאריך או לפי מיקום */
export function RosterList({ board, editable, onChanged }) {
  const toast = useToast();
  const [groupBy, setGroupBy] = useState('date');

  const remove = useAction(
    async (id) => {
      await del(`/api/roster/assignments/${id}`);
      onChanged();
    },
    { onError: (err) => toast.error(err) },
  );

  const groups = useMemo(() => {
    const map = new Map();
    for (const a of board.assignments) {
      const key = groupBy === 'date'
        ? a.assignment_date
        : board.locations.find((l) => l.id === a.location_id)?.name ?? 'ללא מיקום';
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(a);
    }
    return [...map.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [board, groupBy]);

  if (board.assignments.length === 0) {
    return <Empty icon="🧩" title="אין שיבוצים בגרסה הזו" text="אפשר להוסיף שיבוצים בתצוגת המטריצה." />;
  }

  return (
    <div>
      <div className="row" style={{ padding: 'var(--space-3) var(--space-4)' }}>
        <Segmented
          label="קיבוץ"
          value={groupBy}
          onChange={setGroupBy}
          options={[
            { value: 'date', label: 'לפי תאריך' },
            { value: 'location', label: 'לפי מיקום' },
          ]}
        />
      </div>

      {groups.map(([key, rows]) => (
        <div key={key}>
          <div
            className="bold small"
            style={{ padding: '6px var(--space-4)', background: 'var(--surface-2)', borderBlock: '1px solid var(--line-soft)' }}
          >
            {groupBy === 'date' ? `${dayName(key)} · ${fmtDate(key)}` : key}
          </div>
          <div className="table-wrap">
            <table className="table table-cards">
              <thead>
                <tr>
                  <th>מטמיע</th>
                  {groupBy === 'date' && <th>מיקום</th>}
                  {groupBy === 'location' && <th>תאריך</th>}
                  <th>שעות</th>
                  <th>התראות</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.map((a) => (
                  <tr key={a.id}>
                    <td data-label="מטמיע" className="bold">{a.user_name}</td>
                    {groupBy === 'date' && (
                      <td data-label="מיקום">
                        {board.locations.find((l) => l.id === a.location_id)?.name ?? '—'}
                      </td>
                    )}
                    {groupBy === 'location' && (
                      <td data-label="תאריך" className="tnum">{fmtDate(a.assignment_date)}</td>
                    )}
                    <td data-label="שעות" className="tnum">
                      {fmtClock(a.start_time)}–{fmtClock(a.end_time)}
                    </td>
                    <td data-label="התראות">
                      {a.warning_text ? <Tag tone="warn">{a.warning_text}</Tag> : <Tag tone="ok">תקין</Tag>}
                      {a.note && <div className="small muted">הערה: {a.note}</div>}
                    </td>
                    <td>
                      {editable && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => remove.run(a.id)}
                          disabled={remove.busy}
                        >
                          הסרה
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ))}
    </div>
  );
}

