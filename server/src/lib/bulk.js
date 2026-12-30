import { z } from 'zod';
import { AppError } from './errors.js';
import { decideFor } from '../permissions/scope.js';
import { uuid } from '../schemas/common.schema.js';

/** גוף של החלטה מרוכזת. נימוק חובה רק בדחייה. */
export const decisionsBody = z
  .object({
    ids: z.array(uuid).min(1, 'יש לבחור לפחות פריט אחד').max(200),
    decision: z.enum(['approve', 'reject']),
    comment: z.string().trim().max(1000).optional(),
  })
  .refine((v) => v.decision === 'approve' || (v.comment ?? '').length >= 3, {
    message: 'דחייה מחייבת נימוק של 3 תווים לפחות',
    path: ['comment'],
  });

/** החלטה על פריט אחד — אותו כלל נימוק */
export const decisionBody = z
  .object({
    decision: z.enum(['approve', 'reject']),
    comment: z.string().trim().max(1000).optional(),
  })
  .refine((v) => v.decision === 'approve' || (v.comment ?? '').length >= 3, {
    message: 'דחייה מחייבת נימוק של 3 תווים לפחות',
    path: ['comment'],
  });

/**
 * מריץ פעולה על כל פריט בנפרד, כל אחד בטרנזקציה שלו: פריט שנכשל מדווח
 * עם הסיבה, והשאר נשמרים.
 */
export async function eachItem(ids, run) {
  const results = [];
  for (const id of new Set(ids)) {
    try {
      const out = await run(id);
      results.push({ id, ok: true, ...(out?.alreadyDecided ? { alreadyDecided: true } : {}) });
    } catch (err) {
      if (!(err instanceof AppError)) throw err;
      results.push({ id, ok: false, code: err.code, message: err.message });
    }
  }
  return {
    results,
    done: results.filter((r) => r.ok).length,
    failed: results.filter((r) => !r.ok).length,
  };
}

/** בדיקת הרשאה לפריט בתוך פעולה מרוכזת: שומר הסף של הנתיב לא מכיר את הפריטים */
export async function assertAllowed(principal, resource, action, ctx) {
  if (!ctx) throw new AppError('E_NOT_FOUND', 'הפריט המבוקש לא נמצא');
  const { allowed } = await decideFor(principal, resource, action, ctx);
  if (!allowed) throw new AppError('E_FORBIDDEN', 'הפריט נמצא מחוץ לתחום האחריות שלך');
  assertNotSelf(principal, ctx.targetUserId);
}

/** אדם אינו מאשר לעצמו, אלא אם הוא מנהל ההטמעה */
export function assertNotSelf(principal, targetUserId) {
  if (targetUserId === principal.userId && principal.baseRole !== 'manager') {
    throw new AppError('E_FORBIDDEN', 'אי אפשר לאשר לעצמך');
  }
}
