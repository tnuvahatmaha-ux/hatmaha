import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/requireAuth.js';
import { requirePermission } from '../middleware/requirePermission.js';
import { validate } from '../middleware/validate.js';
import { withIdempotency } from '../lib/idempotency.js';
import { setETag } from '../lib/etag.js';
import { AppError } from '../lib/errors.js';
import { decideFor } from '../permissions/scope.js';
import { sendCsv } from '../lib/csv.js';
import { addShiftMatrix, addTable, newWorkbook, sendXlsx } from '../lib/xlsx.js';
import { recordExport } from '../audit/service.js';
import { uuid, dateStr, timeStr, sundayDate, idParam } from '../schemas/common.schema.js';
import * as svc from '../services/roster.service.js';
import { query } from '../lib/db.js';

export const rosterRouter = Router();
rosterRouter.use(requireAuth);

/** ה-Scope נגזר מהאתר של הגרסה */
const versionScope = async (req) => {
  const id = req.params.versionId ?? req.params.id;
  if (!id) return { siteId: req.validQuery?.siteId ?? req.body?.siteId };
  const [row] = await query('select site_id from roster_versions where id = $1', [id]);
  return { siteId: row?.site_id };
};

const assignmentScope = async (req) => {
  const [row] = await query(
    'select site_id, user_id from roster_assignments where id = $1',
    [req.params.id],
  );
  return { siteId: row?.site_id, targetUserId: row?.user_id };
};

rosterRouter.get(
  '/versions',
  requirePermission('roster', 'view', (req) => ({ siteId: req.query.siteId })),
  validate({ query: z.object({ siteId: uuid, weekStart: dateStr.optional() }) }),
  async (req, res) =>
    res.json({ versions: await svc.versions(req.validQuery.siteId, req.validQuery.weekStart) }),
);

/** הטיוטה הפתוחה לשבוע. נוצרת עצלנית אם אין. צופה בלבד מקבל את הגרסה האחרונה. */
rosterRouter.get(
  '/draft',
  requirePermission('roster', 'view', (req) => ({ siteId: req.query.siteId })),
  validate({ query: z.object({ siteId: uuid, weekStart: dateStr }) }),
  async (req, res) => {
    const { siteId, weekStart } = req.validQuery;
    const { allowed } = await decideFor(req.user, 'roster', 'edit', { siteId });
    const draft = allowed
      ? await svc.getOrCreateDraft(req.user, siteId, weekStart)
      : (await svc.versions(siteId, weekStart))[0];
    if (!draft) throw new AppError('E_NOT_FOUND', 'עוד אין סידור לשבוע הזה');
    setETag(res, draft);
    res.json({ version: draft });
  },
);

/** כל מה שמסך המטריצה צריך, בקריאה אחת */
rosterRouter.get(
  '/versions/:versionId/board',
  requirePermission('roster', 'view', versionScope),
  validate({ params: z.object({ versionId: uuid }) }),
  async (req, res) => {
    const board = await svc.board(req.params.versionId, req.user);
    setETag(res, board.version);
    res.json(board);
  },
);

const assignBody = z.object({
  userId: uuid,
  date: dateStr,
  locationId: uuid,
  shiftTypeId: uuid.nullish(),
  startTime: timeStr.optional(),
  endTime: timeStr.optional(),
  note: z.string().trim().max(500).nullish(),
});

rosterRouter.post(
  '/versions/:versionId/assignments',
  requirePermission('roster', 'create', versionScope),
  validate({ params: z.object({ versionId: uuid }), body: assignBody }),
  async (req, res) => {
    const result = await withIdempotency(req, 'roster.assign', async () => {
      const out = await svc.assign(req.user, req.params.versionId, req.body, { traceId: req.traceId });
      return { status: out.status === 'approval_required' ? 202 : 201, body: out };
    });
    res.status(result.status).json(result.body);
  },
);

/** שיבוץ של עובד לכמה ימים: היום, ימים נבחרים או כל השבוע */
rosterRouter.post(
  '/versions/:versionId/assignments/bulk',
  requirePermission('roster', 'create', versionScope),
  validate({
    params: z.object({ versionId: uuid }),
    body: assignBody.omit({ date: true }).extend({
      dates: z.array(dateStr).min(1, 'יש לבחור לפחות יום אחד').max(7),
    }),
  }),
  async (req, res) => {
    const result = await withIdempotency(req, 'roster.assignMany', async () => ({
      status: 200,
      body: await svc.assignMany(req.user, req.params.versionId, req.body, { traceId: req.traceId }),
    }));
    res.status(result.status).json(result.body);
  },
);

/** הערה כללית לשבוע — מוצגת גם למטמיעים ובייצוא */
rosterRouter.put(
  '/week-notes',
  requirePermission('roster', 'edit', (req) => ({ siteId: req.body?.siteId })),
  validate({
    body: z.object({
      siteId: uuid,
      weekStart: sundayDate,
      note: z.string().trim().max(2000).nullish(),
    }),
  }),
  async (req, res) => res.json({ weekNote: await svc.setWeekNote(req.user, req.body) }),
);

rosterRouter.patch(
  '/assignments/:id/note',
  requirePermission('roster', 'edit', assignmentScope),
  validate({ params: idParam, body: z.object({ note: z.string().trim().max(500).nullish() }) }),
  async (req, res) => res.json(await svc.setNote(req.user, req.params.id, req.body.note)),
);

/** שעות אישיות לשיבוץ אחד. בלי שעות — חזרה לשעות של התא */
rosterRouter.patch(
  '/assignments/:id/hours',
  requirePermission('roster', 'edit', assignmentScope),
  validate({
    params: idParam,
    body: z.object({ startTime: timeStr.nullish(), endTime: timeStr.nullish() })
      .refine((v) => (v.startTime == null) === (v.endTime == null), 'יש לציין גם שעת התחלה וגם שעת סיום'),
  }),
  async (req, res) => res.json({ assignment: await svc.setAssignmentHours(req.user, req.params.id, req.body, req) }),
);

/** שינוי שעות של משמרת במיקום ביום מסוים — לכל המשובצים בה */
rosterRouter.put(
  '/versions/:versionId/shift-overrides',
  requirePermission('roster', 'edit', versionScope),
  validate({
    params: z.object({ versionId: uuid }),
    body: z.object({
      shiftTypeId: uuid,
      date: dateStr,
      startTime: timeStr,
      endTime: timeStr,
      note: z.string().trim().max(300).nullish(),
    }).refine((v) => v.startTime !== v.endTime, { message: 'שעת הסיום זהה לשעת ההתחלה', path: ['endTime'] }),
  }),
  async (req, res) => res.json(await svc.setShiftOverride(req.user, req.params.versionId, req.body)),
);

rosterRouter.delete(
  '/versions/:versionId/shift-overrides/:overrideId',
  requirePermission('roster', 'edit', versionScope),
  validate({ params: z.object({ versionId: uuid, overrideId: uuid }) }),
  async (req, res) => res.json(await svc.removeShiftOverride(req.user, req.params.versionId, req.params.overrideId)),
);

rosterRouter.delete(
  '/assignments/:id',
  requirePermission('roster', 'delete', assignmentScope),
  validate({ params: idParam }),
  async (req, res) => res.json(await svc.unassign(req.user, req.params.id, req)),
);

rosterRouter.post(
  '/versions/:versionId/duplicate-week',
  requirePermission('roster', 'create', versionScope),
  validate({
    params: z.object({ versionId: uuid }),
    body: z.object({
      targetWeekStart: sundayDate.optional(),
      mode: z.enum(['copy', 'rotate']).default('copy'),
    }),
  }),
  async (req, res) => {
    const result = await withIdempotency(req, 'roster.duplicate', async () => ({
      status: 200,
      body: await svc.duplicateWeek(req.user, req.params.versionId, req.body),
    }));
    res.status(result.status).json(result.body);
  },
);

/** בדיקת תקינות לפני פרסום */
rosterRouter.post(
  '/versions/:versionId/validate',
  requirePermission('roster', 'view', versionScope),
  validate({ params: z.object({ versionId: uuid }) }),
  async (req, res) => res.json(await svc.validateVersion(req.user, req.params.versionId)),
);

/** פרסום — יוצר גרסה חדשה לקריאה בלבד ושומר היסטוריה (AC-12) */
rosterRouter.post(
  '/versions/:versionId/publish',
  requirePermission('roster', 'publish', versionScope),
  validate({
    params: z.object({ versionId: uuid }),
    // force: פרסום בכל זאת, אחרי שהמנהל ראה ממה הוא מתעלם ואישר
    body: z.object({ note: z.string().trim().max(500).nullish(), force: z.boolean().default(false) }).default({}),
  }),
  async (req, res) => {
    const result = await withIdempotency(req, 'roster.publish', async () => ({
      status: 200,
      body: await svc.publish(req.user, req.params.versionId, {
        note: req.body?.note,
        force: req.body?.force ?? false,
        req,
        traceId: req.traceId,
      }),
    }));
    res.status(result.status).json(result.body);
  },
);

rosterRouter.get(
  '/versions/:versionId/export.csv',
  requirePermission('roster', 'export', versionScope),
  validate({ params: z.object({ versionId: uuid }) }),
  async (req, res) => {
    const rows = await svc.exportRows(req.params.versionId);
    await recordExport(req, {
      entityType: 'roster_versions',
      filters: { versionId: req.params.versionId },
      rowCount: rows.length,
    });
    sendCsv(res, `סידור-עבודה-${req.params.versionId.slice(0, 8)}.csv`, rows);
  },
);

/** אקסל מעוצב: תחומים × ימים ומשמרות, מיקומים × ימים ומשמרות, ורשימה */
rosterRouter.get(
  '/versions/:versionId/export.xlsx',
  requirePermission('roster', 'export', versionScope),
  validate({ params: z.object({ versionId: uuid }) }),
  async (req, res) => {
    const [matrix, rows] = await Promise.all([
      svc.exportMatrix(req.params.versionId), svc.exportRows(req.params.versionId),
    ]);
    const { version, days } = matrix;
    const title = `סידור עבודה · ${version.site_name} · שבוע ${version.week_start.split('-').reverse().join('.')}`
      + (version.status === 'draft' ? ' · טיוטה' : ` · גרסה ${version.version_number}`);
    const wb = newWorkbook();
    addShiftMatrix(wb, { name: 'לפי תחום', title, note: version.week_note, days, entries: matrix.byDomain });
    addShiftMatrix(wb, {
      name: 'לפי מיקום', title, note: version.week_note, days, entries: matrix.byLocation,
      key: 'location', keyLabel: 'מיקום',
    });
    addTable(wb, 'רשימה', rows);
    await recordExport(req, {
      entityType: 'roster_versions', filters: { versionId: req.params.versionId }, rowCount: rows.length,
    });
    await sendXlsx(res, `סידור-${version.site_name}-${version.week_start}.xlsx`, wb);
  },
);

/** הסידור שלי — מגרסאות שפורסמו בלבד */
rosterRouter.get(
  '/my',
  requirePermission('roster', 'view', (req) => ({ targetUserId: req.user.userId })),
  validate({ query: z.object({ from: dateStr.optional(), to: dateStr.optional() }) }),
  async (req, res) => res.json({ assignments: await svc.mine(req.user.userId, req.validQuery) }),
);
