import { useState } from 'react';
import { Check, X } from 'lucide-react';
import { useAction } from '../lib/useApi.js';
import { post, newIdempotencyKey } from '../lib/api.js';
import { useToast } from '../context/ToastContext.jsx';
import { Field, Modal } from './ui/index.jsx';

/**
 * אישור ודחייה, אותו רכיב בכל מקום: בתורים, בלוח השיבוץ ובחלונות הפירוט.
 *
 * kind הוא שם התור בשרת: requests, exceptions, availability או attendance.
 * אישור בלחיצה אחת; דחייה מבקשת נימוק, והוא נשלח למי שהגיש.
 */
export function DecisionButtons({ kind, ids, onDone, name, small = true }) {
  const toast = useToast();
  const [rejecting, setRejecting] = useState(false);
  const [comment, setComment] = useState('');

  const decide = useAction(
    async (decision) => {
      const result = await post(
        `/api/${kind}/decisions`,
        { ids, decision, ...(decision === 'reject' ? { comment: comment.trim() } : {}) },
        { idempotencyKey: newIdempotencyKey() },
      );
      const verb = decision === 'approve' ? ['אושר', 'אושרו'] : ['נדחה', 'נדחו'];
      if (result.done) toast.success(result.done === 1 ? `${verb[0]}${name ? `: ${name}` : ''}` : `${result.done} פריטים ${verb[1]}`);
      const failed = result.results.filter((r) => !r.ok);
      if (failed.length) toast.warn(`${failed.length === 1 ? 'פריט אחד לא טופל' : `${failed.length} פריטים לא טופלו`}: ${[...new Set(failed.map((r) => r.message))].join(' · ')}`);
      setRejecting(false);
      setComment('');
      onDone?.(result);
    },
    { onError: (err) => toast.error(err) },
  );

  const size = small ? ' btn-sm' : '';
  return (
    <>
      <span className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
        <button type="button" className={`btn btn-primary${size}`} disabled={decide.busy || !ids.length}
          onClick={() => decide.run('approve')} aria-label={name ? `אישור: ${name}` : undefined}>
          <Check aria-hidden="true" /> אישור
        </button>
        <button type="button" className={`btn${size}`} disabled={decide.busy || !ids.length}
          onClick={() => setRejecting(true)} aria-label={name ? `דחייה: ${name}` : undefined}>
          <X aria-hidden="true" /> דחייה
        </button>
      </span>
      {rejecting && (
        <Modal
          title={ids.length > 1 ? `דחיית ${ids.length} פריטים` : `דחייה${name ? ` · ${name}` : ''}`}
          onClose={() => setRejecting(false)}
          width={440}
          footer={
            <>
              <button type="button" className="btn btn-danger" onClick={() => decide.run('reject')} disabled={decide.busy || comment.trim().length < 3}>
                {decide.busy ? 'שומר…' : 'דחייה'}
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => setRejecting(false)}>ביטול</button>
            </>
          }
        >
          <Field label="נימוק" required hint="נשלח למי שהגיש, לפחות 3 תווים">
            {(props) => <textarea {...props} value={comment} maxLength={1000} onChange={(e) => setComment(e.target.value)} />}
          </Field>
        </Modal>
      )}
    </>
  );
}
