import { useState } from 'react';
import { useAction } from '../lib/useApi.js';
import { post } from '../lib/api.js';
import { useToast } from '../context/ToastContext.jsx';
import { Field, Modal, Notice } from './ui/index.jsx';
import { Facts } from './Facts.jsx';
import { dayName, fmtDate, fmtDateFull, today } from '../lib/format.js';

/**
 * סיום עבודה: תאריך וסיבה. האדם יורד מהרשימות ומהטיוטות, וההיסטוריה נשארת.
 * משמרות שכבר פורסמו לא נמחקות לבד, ולכן מוצגות בסוף.
 */
export function LeaveDialog({ person, onClose, onDone }) {
  const toast = useToast();
  const [form, setForm] = useState({ date: today(), reason: '' });
  const [result, setResult] = useState(null);
  const save = useAction(
    async () => {
      setResult(await post(`/api/users/${person.id}/leave`, { date: form.date, reason: form.reason.trim() || null }));
      onDone();
    },
    { onError: (err) => toast.error(err) },
  );

  if (result) {
    const shifts = result.futureShifts ?? [];
    return (
      <Modal title={`סיום העבודה של ${person.full_name} נרשם`} onClose={onClose}
        footer={<button type="button" className="btn btn-primary" onClick={onClose}>סגירה</button>}>
        {!result.closed && <Notice icon="ℹ">העובד נשאר פעיל עד {fmtDateFull(result.leftOn)}, ואז עובר לרשימת מי שעזבו.</Notice>}
        <Facts rows={[
          ['תאריך סיום', fmtDateFull(result.leftOn)],
          ['הוסר מטיוטות סידור', `${result.removedFromDrafts ?? 0} שיבוצים`],
          ['הוסר מפעילויות', `${result.removedFromActivities ?? 0}`],
          ['מטמיעים שנשארו בלי מדריך', result.teamWithoutMentor || null],
        ]} />
        {shifts.length > 0 && (
          <Notice tone="warn" icon="⚠" title={`${shifts.length} משמרות עתידיות כבר פורסמו`}>
            <p className="small">הן נשארות בסידור עד שתפורסם גרסה מתוקנת בבונה הסידור.</p>
            <ul className="small" style={{ margin: 0, paddingInlineStart: 18 }}>
              {shifts.map((s, i) => (
                <li key={i}>{dayName(s.date)} {fmtDate(s.date)}{[s.site_name, s.location_name, s.shift_name].filter(Boolean).map((x) => `, ${x}`)}</li>
              ))}
            </ul>
          </Notice>
        )}
      </Modal>
    );
  }

  return (
    <Modal title={`סיום עבודה: ${person.full_name}`} onClose={onClose} width={480} footer={
      <>
        <button type="button" className="btn btn-danger" onClick={() => save.run()} disabled={save.busy || !form.date}>{save.busy ? 'שומר…' : 'סיום עבודה'}</button>
        <button type="button" className="btn btn-ghost" onClick={onClose}>ביטול</button>
      </>
    }>
      <p style={{ marginBlockEnd: 14 }}>
        אחרי היום הזה אי אפשר לשבץ את העובד ואין לו כניסה למערכת. אם נבחר היום, הגישה נסגרת מיד. השעות, הבקשות והדוחות נשמרים, ואפשר להחזיר אותו בכל שלב.
      </p>
      <Field label="יום העבודה האחרון" required error={save.fieldErrors.date}>
        {(props) => <input {...props} type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />}
      </Field>
      <Field label="סיבה">
        {(props) => <input {...props} type="text" maxLength={500} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} />}
      </Field>
    </Modal>
  );
}
