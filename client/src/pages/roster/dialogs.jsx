import { useState } from 'react';
import { useAction } from '../../lib/useApi.js';
import { post, put, patch, del, newIdempotencyKey } from '../../lib/api.js';
import { useToast } from '../../context/ToastContext.jsx';
import { Field, Modal, Notice } from '../../components/ui/index.jsx';
import { addDays, dayName, fmtClock, fmtDate, fmtWeekRange } from '../../lib/format.js';

/** שינוי שעות של משמרת ביום אחד — חל על כל מי שמשובץ בה בשעות התא */
export function ShiftHoursDialog({ versionId, shift, location, date, override, onClose, onSaved }) {
  const toast = useToast();
  const [form, setForm] = useState({
    startTime: fmtClock(override?.start_time ?? shift.start_time),
    endTime: fmtClock(override?.end_time ?? shift.end_time),
    note: override?.note ?? '',
  });

  const report = (r, what) => {
    const moved = r.updated ? ` · ${r.updated} שיבוצים עודכנו` : '';
    toast.success(`${what}${moved}`);
    if (r.skipped?.length) toast.warn(`לא עודכנו בגלל חפיפה עם שיבוץ אחר: ${r.skipped.join(', ')}`);
  };

  const save = useAction(
    async () => {
      const r = await put(`/api/roster/versions/${versionId}/shift-overrides`, {
        shiftTypeId: shift.id, date, startTime: form.startTime, endTime: form.endTime, note: form.note.trim() || null,
      });
      report(r, 'השעות עודכנו ליום הזה');
      onSaved();
    },
    { onError: (err) => toast.error(err) },
  );

  const reset = useAction(
    async () => {
      const r = await del(`/api/roster/versions/${versionId}/shift-overrides/${override.id}`);
      report(r, 'המשמרת חזרה לשעות הרגילות');
      onSaved();
    },
    { onError: (err) => toast.error(err) },
  );

  return (
    <Modal
      title={`שעות ${shift.name} · ${location.name}`}
      onClose={onClose}
      width={460}
      footer={
        <>
          <button type="button" className="btn btn-primary" onClick={() => save.run()} disabled={save.busy || !form.startTime || !form.endTime}>
            {save.busy ? 'שומר…' : 'שמירה'}
          </button>
          {override && (
            <button type="button" className="btn" onClick={() => reset.run()} disabled={reset.busy}>
              חזרה לשעות הרגילות
            </button>
          )}
          <button type="button" className="btn btn-ghost" onClick={onClose}>ביטול</button>
        </>
      }
    >
      <p className="small muted" style={{ marginBlockEnd: 'var(--space-3)' }}>
        {dayName(date)} {fmtDate(date)} בלבד. השעות הרגילות: {fmtClock(shift.start_time)}–{fmtClock(shift.end_time)}.
        מי שמשובץ במשמרת יעבור לשעות החדשות; לשינוי של מטמיע אחד — לחצו על השם שלו.
      </p>
      <div className="grid grid-2">
        <Field label="התחלה" required>
          {(props) => <input {...props} type="time" value={form.startTime} onChange={(e) => setForm({ ...form, startTime: e.target.value })} />}
        </Field>
        <Field label="סיום" required error={save.fieldErrors.endTime}>
          {(props) => <input {...props} type="time" value={form.endTime} onChange={(e) => setForm({ ...form, endTime: e.target.value })} />}
        </Field>
      </div>
      <Field label="סיבה" hint="אופציונלי — מוצג בריחוף על השעות">
        {(props) => <input {...props} type="text" maxLength={300} value={form.note}
          placeholder="למשל: הדרכת בוקר לפני המשמרת" onChange={(e) => setForm({ ...form, note: e.target.value })} />}
      </Field>
    </Modal>
  );
}

/**
 * הערה לעובד על משמרת מסוימת — העובד רואה אותה בלו״ז שלו.
 * בטיוטה אפשר גם לשנות לו את השעות במשמרת הזו בלבד ("להגיע שעה מוקדם").
 */
export function AssignmentNote({ assignment, shift, date, cellHours, editableHours, onClose, onSaved }) {
  const toast = useToast();
  const [note, setNote] = useState(assignment.note ?? '');
  const [hours, setHours] = useState({ start: fmtClock(assignment.start_time), end: fmtClock(assignment.end_time) });
  const original = { start: fmtClock(assignment.start_time), end: fmtClock(assignment.end_time) };
  const isCustom = original.start !== fmtClock(cellHours.start) || original.end !== fmtClock(cellHours.end);
  const hoursChanged = hours.start !== original.start || hours.end !== original.end;

  const save = useAction(
    async () => {
      if (editableHours && hoursChanged) {
        await patch(`/api/roster/assignments/${assignment.id}/hours`, { startTime: hours.start, endTime: hours.end });
      }
      if (note !== (assignment.note ?? '')) {
        await patch(`/api/roster/assignments/${assignment.id}/note`, { note });
      }
      toast.success('נשמר');
      onSaved();
    },
    { onError: (err) => toast.error(err) },
  );

  const resetHours = useAction(
    async () => {
      await patch(`/api/roster/assignments/${assignment.id}/hours`, { startTime: null, endTime: null });
      toast.success('השעות חזרו לשעות המשמרת');
      onSaved();
    },
    { onError: (err) => toast.error(err) },
  );

  return (
    <Modal
      title={editableHours ? `${assignment.user_name} — שעות והערה` : `הערה ל${assignment.user_name}`}
      onClose={onClose}
      width={460}
      footer={
        <>
          <button type="button" className="btn btn-primary" onClick={() => save.run()} disabled={save.busy}>
            {save.busy ? 'שומר…' : 'שמירה'}
          </button>
          <button type="button" className="btn btn-ghost" onClick={onClose}>ביטול</button>
        </>
      }
    >
      <p className="small muted" style={{ marginBlockEnd: 'var(--space-3)' }}>
        {shift.name} · {dayName(date)} {fmtDate(date)} · {fmtClock(cellHours.start)}–{fmtClock(cellHours.end)}
      </p>
      {editableHours && (
        <div className="grid grid-2">
          <Field label="שעת התחלה אישית" hint={isCustom ? 'שונו אישית' : 'כמו המשמרת'}>
            {(props) => <input {...props} type="time" value={hours.start} onChange={(e) => setHours({ ...hours, start: e.target.value })} />}
          </Field>
          <Field label="שעת סיום אישית">
            {(props) => <input {...props} type="time" value={hours.end} onChange={(e) => setHours({ ...hours, end: e.target.value })} />}
          </Field>
        </div>
      )}
      {editableHours && isCustom && (
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => resetHours.run()} disabled={resetHours.busy}
          style={{ marginBlockEnd: 'var(--space-3)' }}>
          חזרה לשעות המשמרת
        </button>
      )}
      <Field label="הערה לעובד" hint="העובד יראה אותה בלו״ז שלו. אם הסידור כבר פורסם — הוא יקבל התראה">
        {(props) => (
          <textarea {...props} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)}
            placeholder="למשל: להגיע 10 דקות קודם לחפיפה עם נועה" />
        )}
      </Field>
    </Modal>
  );
}

export function DuplicateDialog({ versionId, weekStart, onClose, onDone }) {
  const toast = useToast();
  const [mode, setMode] = useState('copy');
  const [target, setTarget] = useState(addDays(weekStart, 7));

  const run = useAction(
    async () => {
      const result = await post(
        `/api/roster/versions/${versionId}/duplicate-week`,
        { targetWeekStart: target, mode },
        { idempotencyKey: newIdempotencyKey() },
      );
      onDone(result);
    },
    { onError: (err) => toast.error(err) },
  );

  return (
    <Modal
      title="שכפול הסידור לשבוע אחר"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn-primary" onClick={() => run.run()} disabled={run.busy}>
            {run.busy ? 'משכפל…' : 'שכפול'}
          </button>
          <button type="button" className="btn" onClick={onClose}>ביטול</button>
        </>
      }
    >
      <Field label="שבוע היעד" required hint="חייב להתחיל ביום ראשון">
        {(props) => (
          <select {...props} value={target} onChange={(e) => setTarget(e.target.value)}>
            {[1, 2, 3, 4].map((n) => {
              const value = addDays(weekStart, 7 * n);
              return (
                <option key={value} value={value}>{fmtWeekRange(value)}</option>
              );
            })}
          </select>
        )}
      </Field>

      <Field label="אופן השכפול">
        <div className="stack">
          <label className="check">
            <input type="radio" name="mode" checked={mode === 'copy'} onChange={() => setMode('copy')} />
            <span>
              <span className="bold">שכפול רגיל</span>
              <div className="small muted">כל מטמיע נשאר באותו מיקום, אותו יום בשבוע ואותה משמרת.</div>
            </span>
          </label>
          <label className="check">
            <input type="radio" name="mode" checked={mode === 'rotate'} onChange={() => setMode('rotate')} />
            <span>
              <span className="bold">שכפול עם רוטציית משמרות</span>
              <div className="small muted">
                כל שיבוץ עובר למשמרת הבאה של אותו מיקום (בוקר ← ערב ← לילה ← בוקר).
              </div>
            </span>
          </label>
        </div>
      </Field>

      <Notice icon="ℹ">
        <span className="small">
          שיבוץ שייצור חפיפה בשבוע היעד ידולג, והמספר שדולג יוצג בסיום.
        </span>
      </Notice>
    </Modal>
  );
}
