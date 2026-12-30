import { memo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, Clock, Hourglass, MessageSquareText, Plus, X } from 'lucide-react';
import { useAction } from '../../lib/useApi.js';
import { del } from '../../lib/api.js';
import { useToast } from '../../context/ToastContext.jsx';
import { dayName, fmtClock, fmtDate } from '../../lib/format.js';
import { AssignmentNote, ShiftHoursDialog } from './dialogs.jsx';
import { AssignDrawer } from './AssignDrawer.jsx';
import { DayRequestsDrawer } from './DayRequestsDrawer.jsx';
import {
  PHASE_NAMES, absencesOn, cellHours, cellLabel, flagsFor, isIssue, shiftTone, shiftsOn,
} from './board.js';

/**
 * לוח השיבוץ: מיקומים בצד, ימים למעלה. הלוח גולל בתוך עצמו, ולכן שורת
 * הימים והמיקומים נשארות במקום, והמסך לא זז בזמן שיבוץ.
 *
 * guard עוטף כל פעולת עריכה — כך האזהרה על שבוע שכבר התחיל מופיעה פעם אחת.
 */
export function RosterBoard({ board, editable, canNote, guard, onChanged }) {
  const [assigning, setAssigning] = useState(null);
  const [requestsFor, setRequestsFor] = useState(null);
  const [noteFor, setNoteFor] = useState(null);
  const [hoursFor, setHoursFor] = useState(null);
  const { days, locations } = board;
  const absences = Object.fromEntries(days.map((d) => [d, absencesOn(board, d)]));
  const todayClass = (d) => (d === board.today ? 'is-today' : undefined);

  return (
    <>
      <div className="board-scroll">
        <table className="board">
          <thead>
            <tr>
              <th className="corner" scope="col">מיקום</th>
              {days.map((d) => (
                <th key={d} scope="col" className={todayClass(d)}>
                  {dayName(d)} <span className="tnum" style={{ fontWeight: 400 }}>{fmtDate(d)}</span>
                  {board.phases?.[d] && <small>{PHASE_NAMES[board.phases[d]]}</small>}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row">אילוצים וזמינות</th>
              {days.map((d) => (
                <td key={d} className={todayClass(d)}>
                  {absences[d].map((a) => (
                    <button key={a.key} type="button" className={`absence${a.pending || a.soft ? ' pending' : ''}`}
                      onClick={() => setRequestsFor(d)} title={`${a.name}: ${a.label}, ${a.hours}${a.pending ? ', ממתין לאישור' : ''}`}>
                      {a.pending && <Hourglass aria-label="ממתין לאישור" />}
                      <span><strong>{a.name}</strong> {a.label}{a.hours !== 'כל היום' && <span className="tnum"> {a.hours}</span>}</span>
                    </button>
                  ))}
                </td>
              ))}
            </tr>
            {locations.map((location) => {
              const none = !board.shiftTypes.some((s) => s.location_id === location.id);
              return (
                <tr key={location.id}>
                  <th scope="row">{location.name}</th>
                  {none ? (
                    <td colSpan={days.length} className="small muted">
                      לא הוגדרו משמרות למיקום הזה. <Link to="/sites">הגדרת משמרות</Link>
                    </td>
                  ) : days.map((d) => {
                    const shifts = shiftsOn(board, location, d);
                    return (
                      <td key={d} className={todayClass(d)}>
                        {!shifts.length && <span className="tiny muted">לא פעיל</span>}
                        {shifts.map((shift) => (
                          <Slot key={shift.id} {...{ board, location, shift, editable, canNote, onChanged, guard }} date={d}
                            onAssign={() => guard(() => setAssigning({ location, shift, date: d }))}
                            onHours={() => guard(() => setHoursFor({ location, shift, date: d }))}
                            onNote={(assignment) => setNoteFor({ assignment, shift, date: d })} />
                        ))}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {assigning && (
        <AssignDrawer board={board} {...assigning} onClose={() => setAssigning(null)} onChanged={onChanged} />
      )}
      {requestsFor && (
        <DayRequestsDrawer board={board} date={requestsFor} onClose={() => setRequestsFor(null)} onChanged={onChanged} />
      )}
      {noteFor && (
        <AssignmentNote
          {...noteFor}
          cellHours={cellHours(board, noteFor.shift, noteFor.date)}
          editableHours={editable}
          onClose={() => setNoteFor(null)}
          onSaved={() => { setNoteFor(null); onChanged(); }}
        />
      )}
      {hoursFor && (
        <ShiftHoursDialog
          versionId={board.version.id}
          {...hoursFor}
          override={cellHours(board, hoursFor.shift, hoursFor.date).override}
          onClose={() => setHoursFor(null)}
          onSaved={() => { setHoursFor(null); onChanged(); }}
        />
      )}
    </>
  );
}

const Slot = memo(function Slot({ board, location, shift, date, editable, canNote, guard, onChanged, onAssign, onHours, onNote }) {
  const toast = useToast();
  const { override, start, end } = cellHours(board, shift, date);
  const people = board.assignments.filter(
    (a) => a.location_id === location.id && a.assignment_date === date && a.shift_type_id === shift.id,
  );
  const need = shift.required_staff ?? 0;
  const hours = `${fmtClock(start)}–${fmtClock(end)}`;

  const remove = useAction(
    async (assignment) => {
      await del(`/api/roster/assignments/${assignment.id}`);
      onChanged();
    },
    { onError: (err) => toast.error(err) },
  );

  return (
    <div className={`slot sh-${shiftTone(shift)}`}>
      <div className="slot-head">
        <span>{shift.name}{shift.is_mandatory && <span title="משמרת חובה"> *</span>}</span>
        {need > 0 && (
          <span className={`slot-count ${people.length >= need ? 'full' : 'short'}`} title={`${people.length} משובצים מתוך ${need}`}>
            {people.length}/{need}
          </span>
        )}
      </div>
      <div style={{ marginBlockEnd: 3 }}>
        {editable ? (
          <button type="button" className={`roster-hours tnum${override ? ' changed' : ''}`} onClick={onHours}
            title={override ? `השעות שונו ליום הזה${override.note ? `: ${override.note}` : ''}` : 'שינוי שעות ליום הזה'}
            aria-label={`שעות ${cellLabel(location, shift, date)}: ${hours}. לשינוי`}>
            {override && <Clock size={11} aria-hidden="true" />} {hours}
          </button>
        ) : <span className={`roster-hours tnum${override ? ' changed' : ''}`}>{hours}</span>}
      </div>

      {people.map((a) => {
        const flags = flagsFor(board, a.user_id, { location, shift, date }).filter(isIssue);
        const why = [...flags.map((f) => f.label), a.warning_text].filter(Boolean).join(' · ');
        const own = fmtClock(a.start_time) !== fmtClock(start) || fmtClock(a.end_time) !== fmtClock(end);
        return (
          <div key={a.id} className={`slot-person${flags.length ? ' issue' : ''}`}
            title={[a.user_name, why, a.note && `הערה: ${a.note}`].filter(Boolean).join(' · ')}>
            {canNote ? (
              <button type="button" className="name" onClick={() => (editable ? guard(() => onNote(a)) : onNote(a))}>
                {a.user_name}
              </button>
            ) : <span className="name">{a.user_name}</span>}
            {own && <span className="tiny tnum own-hours" title="שעות אישיות">{fmtClock(a.start_time)}–{fmtClock(a.end_time)}</span>}
            {a.note && <MessageSquareText size={12} aria-label="יש הערה" style={{ color: 'var(--primary)' }} />}
            {flags.length > 0 && <AlertTriangle size={13} aria-label={why} style={{ color: 'var(--danger)', flexShrink: 0 }} />}
            {editable && (
              <button type="button" className="x" disabled={remove.busy} onClick={() => guard(() => remove.run(a))}
                aria-label={`הסרת ${a.user_name} מ${cellLabel(location, shift, date)}`}>
                <X size={13} />
              </button>
            )}
          </div>
        );
      })}

      {editable && (
        <button type="button" className="slot-add" onClick={onAssign} aria-label={`שיבוץ ל${cellLabel(location, shift, date)}`}>
          <Plus size={13} aria-hidden="true" /> שיבוץ
        </button>
      )}
    </div>
  );
});
