import { useEffect, useState } from 'react';
import { Clock, LogIn, LogOut, Trash2 } from 'lucide-react';
import { useApi, useAction } from '../lib/useApi.js';
import { post, del, newIdempotencyKey } from '../lib/api.js';
import { useToast } from '../context/ToastContext.jsx';
import { Field, Modal, Panel, StateView, Tag } from './ui/index.jsx';
import { STATUS_NAMES, dayName, fmtDate, fmtTime, statusTone, today } from '../lib/format.js';

/** משך "3:25" מרגע מסוים ועד עכשיו (או עד רגע אחר) */
const duration = (from, to) => {
  const mins = Math.max(0, Math.round(((to ? new Date(to) : new Date()) - new Date(from)) / 60000));
  return `${Math.floor(mins / 60)}:${String(mins % 60).padStart(2, '0')}`;
};

/**
 * נוכחות במסך הבית: כפתור כניסה / יציאה, מה מתוכנן היום, מה כבר נרשם,
 * ודיווח שעות למי ששכח לסמן.
 */
export function AttendanceCard() {
  const toast = useToast();
  const data = useApi('/api/attendance/me/today');
  const [, tick] = useState(0);
  const [reporting, setReporting] = useState(false);
  const open = data.data?.open;

  // שעון רץ בזמן שהמשמרת פתוחה
  useEffect(() => {
    if (!open) return undefined;
    const id = setInterval(() => tick((n) => n + 1), 30_000);
    return () => clearInterval(id);
  }, [open]);

  const clock = useAction(
    async () => {
      if (open) {
        await post('/api/attendance/clock-out', {});
        toast.success('היציאה נרשמה. יום טוב!');
      } else {
        await post('/api/attendance/clock-in', {});
        toast.success('הכניסה נרשמה');
      }
      data.reload();
    },
    { onError: (err) => toast.error(err) },
  );

  const planned = data.data?.planned ?? [];
  const closed = (data.data?.records ?? []).filter((r) => r.clock_out_at && r.status === 'approved');

  return (
    <Panel title="נוכחות" subtitle={open ? `במשמרת מ־${fmtTime(open.clock_in_at)}` : undefined}>
      <StateView loading={data.first} error={data.error} onRetry={data.reload}>
        {planned.length > 0 && (
          <div className="small muted" style={{ marginBlockEnd: 'var(--space-3)' }}>
            {planned.map((p) => <div key={p.starts_at}><span className="tnum">{fmtTime(p.starts_at)}–{fmtTime(p.ends_at)}</span> {p.title}</div>)}
          </div>
        )}
        <button type="button" className={`btn ${open ? 'btn-danger' : 'btn-primary'} attendance-btn`} onClick={() => clock.run()} disabled={clock.busy}>
          {clock.busy ? '…' : open ? <><LogOut /> יציאה <span className="tnum">{duration(open.clock_in_at)}</span></> : <><LogIn /> כניסה</>}
        </button>
        {closed.length > 0 && (
          <div className="small muted mt-3">
            היום: <span className="tnum">{closed.map((r) => `${fmtTime(r.clock_in_at)}–${fmtTime(r.clock_out_at)}`).join(', ')}</span>
          </div>
        )}
        <RetroList rows={data.data?.retro ?? []} onChanged={data.reload} />
        <button type="button" className="btn btn-ghost btn-sm mt-3" onClick={() => setReporting(true)}>
          <Clock /> דיווח שעות שחסר
        </button>
      </StateView>
      {reporting && (
        <RetroDialog from={data.data?.retroFrom} onClose={() => setReporting(false)}
          onSaved={() => { setReporting(false); data.reload(); }} />
      )}
    </Panel>
  );
}

/** דיווחים בדיעבד שממתינים או נדחו לאחרונה */
function RetroList({ rows, onChanged }) {
  const toast = useToast();
  const cancel = useAction(
    async (id) => {
      await del(`/api/attendance/me/retro/${id}`);
      toast.success('הדיווח בוטל');
      onChanged();
    },
    { onError: (err) => toast.error(err) },
  );
  return rows.map((r) => (
    <div key={r.id} className="small mt-3" style={{ paddingBlockStart: 10, borderBlockStart: '1px solid var(--line-soft)' }}>
      <div className="row" style={{ gap: 6 }}>
        <span>{dayName(r.work_date)} {fmtDate(r.work_date)} <span className="tnum">{fmtTime(r.clock_in_at)}–{fmtTime(r.clock_out_at)}</span></span>
        <Tag tone={statusTone(r.status)}>{r.status === 'pending' ? 'ממתין לאישור' : STATUS_NAMES[r.status]}</Tag>
        {r.status === 'pending' && (
          <button type="button" className="icon-btn row-end" onClick={() => cancel.run(r.id)} disabled={cancel.busy} aria-label="ביטול הדיווח"><Trash2 /></button>
        )}
      </div>
      {r.decision_note && <div className="muted">{r.decision_note}</div>}
    </div>
  ));
}

/** שכחתי לסמן כניסה או יציאה: תאריך ושעות, והמדריך או המנהל מאשרים */
export function RetroDialog({ date, from, onClose, onSaved }) {
  const toast = useToast();
  const [form, setForm] = useState({ date: date ?? today(), startTime: '08:00', endTime: '16:00', note: '' });
  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value });
  const save = useAction(
    async () => {
      await post('/api/attendance/me/retro', { ...form, note: form.note.trim() || null }, { idempotencyKey: newIdempotencyKey() });
      toast.success('הדיווח נשלח לאישור');
      onSaved();
    },
    { onError: (err) => toast.error(err) },
  );
  return (
    <Modal title="דיווח שעות שחסר" onClose={onClose} width={460} footer={
      <>
        <button type="button" className="btn btn-primary" onClick={() => save.run()} disabled={save.busy || !form.date || !form.startTime || !form.endTime}>
          {save.busy ? 'שולח…' : 'שליחה לאישור'}
        </button>
        <button type="button" className="btn btn-ghost" onClick={onClose}>ביטול</button>
      </>
    }>
      <p className="small muted" style={{ marginBlockEnd: 14 }}>השעות ייספרו אחרי שהמדריך או המנהל יאשרו אותן.</p>
      <Field label="תאריך" required error={save.fieldErrors.date}>
        {(props) => <input {...props} type="date" value={form.date} min={from} max={today()} onChange={set('date')} />}
      </Field>
      <div className="grid grid-2">
        <Field label="הגעתי ב" required>{(props) => <input {...props} type="time" value={form.startTime} onChange={set('startTime')} />}</Field>
        <Field label="יצאתי ב" required error={save.fieldErrors.endTime}>{(props) => <input {...props} type="time" value={form.endTime} onChange={set('endTime')} />}</Field>
      </div>
      <Field label="הערה">
        {(props) => <textarea {...props} maxLength={500} value={form.note} onChange={set('note')} placeholder="למשל: שכחתי לסמן יציאה" />}
      </Field>
    </Modal>
  );
}
