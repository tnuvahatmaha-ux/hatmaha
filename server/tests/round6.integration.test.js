import { describe, it, expect, beforeAll, vi } from 'vitest';
import ExcelJS from 'exceljs';
import { dbAvailable, resetSchema, createUser, dbUrlFor } from './helpers/db.js';
import { today, addDays, nextWeekStart } from '../src/lib/time.js';

/** סבב 6: כל הנקודות במסמך "נקודות לשיפור" שיש להן צד שרת */

const DB = 'hatmaha_round6';
const hasDb = await dbAvailable();
const describeDb = hasDb ? describe : describe.skip;

if (hasDb) {
  process.env.DATABASE_URL = dbUrlFor(DB);
  process.env.DB_SSL = 'false';
}

vi.mock('../src/middleware/requireAuth.js', () => ({
  requireAuth: async (req, _res, next) => {
    const { loadPrincipal } = await import('../src/permissions/repository.js');
    const principal = await loadPrincipal(req.get('x-test-user'), { fresh: true });
    if (!principal) return next(new Error('no principal'));
    req.user = principal;
    next();
  },
  forgetToken: () => {},
}));

// אחרי הגדרת הסביבה: הייבוא הזה פותח את החיבור למסד
const { freeGaps } = await import('../src/services/activities.service.js');

describe('השלמה ליום מלא — חישוב השעות הפנויות', () => {
  const min = (h) => h * 60;
  it('הדרכה 10–14 ביום 8–16 משאירה בוקר וצהריים', () => {
    expect(freeGaps('08:00', '16:00', [{ start: min(10), end: min(14) }]))
      .toEqual([{ start: '08:00', end: '10:00' }, { start: '14:00', end: '16:00' }]);
  });
  it('פעילות שמכסה את כל היום לא משאירה כלום, ופער קצר מדי מדולג', () => {
    expect(freeGaps('08:00', '16:00', [{ start: min(7), end: min(17) }])).toEqual([]);
    expect(freeGaps('08:00', '16:00', [{ start: min(8) + 10, end: min(16) }])).toEqual([]);
  });
  it('פעילויות חופפות נספרות פעם אחת', () => {
    expect(freeGaps('08:00', '16:00', [{ start: min(9), end: min(12) }, { start: min(10), end: min(11) }]))
      .toEqual([{ start: '08:00', end: '09:00' }, { start: '12:00', end: '16:00' }]);
  });
});

describeDb('סבב 6 — מקצה לקצה', () => {
  let base, manager, manager2, mentor, noa, avi, gil, siteId, site2, domainId, locId, morningId, eveningId, typeId, typeId2, vacationId;
  const week = nextWeekStart();
  const day = (i) => addDays(week, i);

  beforeAll(async () => {
    resetSchema({ db: DB });
    const { withTransaction } = await import('../src/lib/db.js');
    await withTransaction({}, async (tx) => {
      manager = await createUser(tx, { email: 'm@t.local', fullName: 'מנהלת', role: 'manager' });
      manager2 = await createUser(tx, { email: 'm2@t.local', fullName: 'מנהל שני', role: 'manager' });
      mentor = await createUser(tx, { email: 'y@t.local', fullName: 'יוסי מדריך', role: 'mentor' });
      noa = await createUser(tx, { email: 'n@t.local', fullName: 'נועה' });
      avi = await createUser(tx, { email: 'a@t.local', fullName: 'אבי' });
      gil = await createUser(tx, { email: 'g@t.local', fullName: 'גיל' });
      const site = async (name, live) => (await tx.query(
        `insert into sites (name, status_id, open_time, close_time, go_live_date)
         select $1, id, '00:00', '23:59', $2::date from site_statuses where code = 'golive' returning id`,
        [name, live],
      ))[0].id;
      siteId = await site('מרכז', day(-30));
      site2 = await site('צפון', day(-30));
      domainId = (await tx.query(`insert into domains (name) values ('סיעוד') returning id`))[0].id;
      for (const u of [noa, avi]) await tx.query('insert into site_assignments (site_id, user_id) values ($1, $2)', [siteId, u.id]);
      await tx.query('insert into site_assignments (site_id, user_id) values ($1, $2)', [site2, gil.id]);
      await tx.query('insert into user_domains (user_id, domain_id, is_primary) values ($1, $2, true)', [noa.id, domainId]);
      await tx.query(
        `insert into mentor_assignments (mentor_user_id, implementer_user_id, is_primary) values ($1, $2, true)`,
        [mentor.id, noa.id],
      );
      locId = (await tx.query(`insert into locations (site_id, name) values ($1, 'מיון') returning id`, [siteId]))[0].id;
      const shift = async (name, from, to) => (await tx.query(
        `insert into shift_types (location_id, name, start_time, end_time) values ($1, $2, $3, $4) returning id`,
        [locId, name, from, to],
      ))[0].id;
      morningId = await shift('בוקר', '07:00', '15:00');
      eveningId = await shift('ערב', '15:00', '23:00');
      [typeId, typeId2] = (await tx.query('select id from activity_types order by display_order limit 2')).map((r) => r.id);
      vacationId = (await tx.query(`select id from constraint_types where code = 'vacation'`))[0].id;
    });
    const server = (await import('../src/app.js')).createApp().listen(0);
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${server.address().port}`;
  }, 60_000);

  const call = async (path, { as, method = 'GET', body, raw } = {}) => {
    const res = await fetch(base + path, {
      method,
      headers: {
        'x-test-user': as,
        ...(body ? { 'content-type': 'application/json' } : {}),
        ...(method === 'POST' ? { 'idempotency-key': crypto.randomUUID() } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (raw) return { status: res.status, buffer: Buffer.from(await res.arrayBuffer()) };
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  const q = async (sql, params) => (await import('../src/lib/db.js')).query(sql, params);
  const setTabs = (userId, levels) =>
    call(`/api/permissions/users/${userId}/tabs`, { as: manager.id, method: 'PUT', body: { levels } });

  /* ── סידור ── */

  let versionId;
  const assign = (body) => call(`/api/roster/versions/${versionId}/assignments/bulk`, { as: manager.id, method: 'POST', body });

  it('שיבוץ לכל השבוע: יום שכבר תפוס מדולג עם סיבה, והשאר נשמרים', async () => {
    const created = await call(`/api/roster/draft?siteId=${siteId}&weekStart=${week}`, { as: manager.id });
    expect(created.status).toBe(200);
    versionId = created.body.version.id;

    const one = await assign({ userId: noa.id, locationId: locId, shiftTypeId: morningId, startTime: '07:00', endTime: '15:00', dates: [day(2)] });
    expect(one.body).toMatchObject({ assigned: 1, skipped: 0 });

    const all = await assign({
      userId: noa.id, locationId: locId, shiftTypeId: morningId, startTime: '07:00', endTime: '15:00',
      dates: [0, 1, 2, 3, 4].map(day),
    });
    expect(all.status).toBe(200);
    expect(all.body).toMatchObject({ assigned: 4, skipped: 1 });
    expect(all.body.results.find((r) => r.date === day(2))).toMatchObject({ status: 'skipped' });
    expect(all.body.results.find((r) => r.date === day(2)).message).toBeTruthy();
  });

  it('תאריך מחוץ לשבוע נדחה', async () => {
    const res = await assign({ userId: noa.id, locationId: locId, startTime: '07:00', endTime: '15:00', dates: [day(8)] });
    expect(res.status).toBe(400);
  });

  it('הערה לשבוע נשמרת, מוצגת למטמיע, ונמחקת כשהיא ריקה', async () => {
    const put = (note) => call('/api/roster/week-notes', { as: manager.id, method: 'PUT', body: { siteId, weekStart: week, note } });
    expect((await put('מביאים תגים')).status).toBe(200);
    expect((await put('מביאים תגים חדשים')).body.weekNote.note).toBe('מביאים תגים חדשים');
    const mine = await call(`/api/schedule/me?from=${week}&to=${day(6)}`, { as: noa.id });
    expect(mine.body.weekNotes[0].note).toBe('מביאים תגים חדשים');
    expect((await call('/api/roster/week-notes', { as: noa.id, method: 'PUT', body: { siteId, weekStart: week, note: 'x' } })).status).toBe(403);
    const board = await call(`/api/roster/versions/${versionId}/board`, { as: manager.id });
    expect(board.body.weekNote.note).toBe('מביאים תגים חדשים');
  });

  it('אילוצים מוצגים בלוח השיבוץ עם מזהה, וההכרעה המרוכזת עובדת מהלוח', async () => {
    const ids = [];
    for (const d of [day(20), day(21)]) {
      const r = await call('/api/requests', {
        as: noa.id, method: 'POST',
        body: { constraintTypeId: vacationId, siteId, constraintDate: d, startTime: '00:00', endTime: '23:59', note: 'חתונה של אחותי' },
      });
      expect([201, 202]).toContain(r.status);
      ids.push(r.body.request.id);
    }
    await q(`update constraint_requests set constraint_date = $2, starts_at = starts_at - interval '15 days',
               ends_at = ends_at - interval '15 days' where id = $1`, [ids[0], day(5)]);
    await q(`update constraint_requests set status = 'submitted', submitted_at = now() where id = any($1::uuid[])`, [ids]);
    const board = await call(`/api/roster/versions/${versionId}/board`, { as: manager.id });
    const shown = board.body.constraints.find((c) => c.id === ids[0]);
    expect(shown).toMatchObject({ canDecide: true, note: 'חתונה של אחותי' });

    await q('delete from exception_requests where subject_id = any($1::uuid[])', [ids]);
    const bogus = crypto.randomUUID();
    const res = await call('/api/requests/decisions', {
      as: manager.id, method: 'POST', body: { ids: [...ids, bogus], decision: 'approve' },
    });
    expect(res.body).toMatchObject({ done: 2, failed: 1 });
    expect(res.body.results.find((r) => r.id === bogus).ok).toBe(false);

    const noReason = await call('/api/requests/decisions', { as: manager.id, method: 'POST', body: { ids, decision: 'reject' } });
    expect(noReason.status).toBe(400);
  });

  it('פרסום חסום נעצר, ובכל זאת — עובר, מתועד, ולא מתריע למי שפרסם', async () => {
    await q(`with ev as (insert into rule_evaluations (trigger, subject_type, subject_id, target_user_id, site_id, context, rules_snapshot, results, outcome)
               values ('assign', 'roster', $1, $3, $2, '{}', '[]', '[]', 'approval_required') returning id)
             insert into exception_requests (rule_evaluation_id, subject_type, subject_id, site_id, target_user_id, requested_by, summary)
             select id, 'roster', $1, $2, $3, $3, 'חריגה לבדיקה' from ev`, [versionId, siteId, noa.id]);
    const blocked = await call(`/api/roster/versions/${versionId}/publish`, { as: manager.id, method: 'POST', body: {} });
    expect(blocked.status).toBeGreaterThanOrEqual(400);

    const forced = await call(`/api/roster/versions/${versionId}/publish`, { as: manager.id, method: 'POST', body: { force: true } });
    expect(forced.status).toBe(200);
    expect(forced.body.overridden).toBeGreaterThan(0);

    const [v] = await q('select publish_overrides, status::text from roster_versions where id = $1', [versionId]);
    expect(v.status).toBe('published');
    expect(v.publish_overrides.openExceptions).toHaveLength(1);
    const [ex] = await q(`select status::text from exception_requests where subject_id = $1`, [versionId]);
    expect(ex.status).toBe('pending');

    const got = await q(`select recipient_user_id from notifications where type_code = 'roster_published'`);
    expect(got.map((n) => n.recipient_user_id)).not.toContain(manager.id);
    expect(got.map((n) => n.recipient_user_id)).toContain(noa.id);
  });

  it('ייצוא הסידור: תחומים בצד, ימים ומשמרות בכותרת', async () => {
    const { status, buffer } = await call(`/api/roster/versions/${versionId}/export.xlsx`, { as: manager.id, raw: true });
    expect(status).toBe(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer);
    const ws = wb.worksheets[0];
    const texts = [];
    ws.eachRow((r) => r.eachCell((c) => texts.push(String(c.value ?? ''))));
    expect(ws.views[0].rightToLeft).toBe(true);
    expect(texts.some((t) => t.startsWith('ראשון '))).toBe(true);
    expect(texts).toContain('בוקר');
    expect(texts.some((t) => t.includes('נועה'))).toBe(true);
    expect(texts.some((t) => t.includes('מביאים תגים חדשים'))).toBe(true);

    const team = await call(`/api/schedule/team/export.xlsx?siteId=${siteId}&from=${week}&to=${day(6)}`, { as: manager.id, raw: true });
    expect(team.status).toBe(200);
    await new ExcelJS.Workbook().xlsx.load(team.buffer);
  });

  /* ── פעילויות ── */

  it('מיקום חופשי והשלמה ליום מלא, בלי חפיפה', async () => {
    const res = await call('/api/activities', {
      as: manager.id, method: 'POST',
      body: {
        siteId, activityTypeId: typeId, title: 'הדרכה', locationText: 'מרלוג נתיבות',
        activityDate: day(9), startTime: '10:00', endTime: '14:00', audience: 'users', targetIds: [avi.id],
        fillDay: { from: '08:00', to: '16:00', activityTypeId: typeId2, title: 'תרגול' },
      },
    });
    expect(res.status).toBe(201);
    expect(res.body.filled.map((f) => [f.startTime, f.endTime])).toEqual([['08:00', '10:00'], ['14:00', '16:00']]);

    const mine = await call(`/api/schedule/me?from=${day(9)}&to=${day(9)}`, { as: avi.id });
    expect(mine.body.items).toHaveLength(3);
    expect(mine.body.items.find((i) => i.title === 'הדרכה').location_name).toBe('מרלוג נתיבות');

    const removed = await call(`/api/activities/${res.body.data.id}`, { as: manager.id, method: 'DELETE' });
    expect(removed.body.extras).toBe(2);
  });

  it('חפיפה נבדקת אצל כל משתתף, לא רק אצל הראשון', async () => {
    const make = (targetIds, startTime, endTime) => call('/api/activities', {
      as: manager.id, method: 'POST',
      body: { siteId, activityTypeId: typeId, title: 'א', activityDate: day(10), startTime, endTime, audience: 'users', targetIds },
    });
    await make([noa.id], '09:00', '12:00');
    const first = await make([avi.id, noa.id], '10:00', '11:00');
    const second = await make([noa.id, avi.id], '10:00', '11:00');
    expect(first.status).toBe(second.status);
    expect(first.body.status ?? first.body.error?.code).toBe(second.body.status ?? second.body.error?.code);
  });

  /* ── נוכחות בדיעבד ── */

  it('דיווח בדיעבד ממתין, לא נספר, ונספר אחרי אישור', async () => {
    const date = addDays(today(), -3);
    const retro = (body, as = noa.id) => call('/api/attendance/me/retro', { as, method: 'POST', body });
    expect((await retro({ date: addDays(today(), -40), startTime: '08:00', endTime: '16:00' })).status).toBe(400);
    expect((await retro({ date: addDays(today(), 1), startTime: '08:00', endTime: '16:00' })).status).toBe(400);

    const ok = await retro({ date, startTime: '08:00', endTime: '16:00', note: 'שכחתי לסמן' });
    expect(ok.status).toBe(201);
    expect(ok.body.record.status).toBe('pending');

    const report = async () => (await call(`/api/reports/person?userId=${noa.id}&from=${date}&to=${date}`, { as: manager.id })).body.totals.actual_hours;
    expect(await report()).toBe(0);

    expect((await call('/api/attendance/decisions', { as: noa.id, method: 'POST', body: { ids: [ok.body.record.id], decision: 'approve' } })).status).toBe(403);
    const queue = await call('/api/attendance/pending', { as: mentor.id });
    expect(queue.body.records.map((r) => r.id)).toContain(ok.body.record.id);

    const done = await call('/api/attendance/decisions', { as: mentor.id, method: 'POST', body: { ids: [ok.body.record.id], decision: 'approve' } });
    expect(done.body).toMatchObject({ done: 1, failed: 0 });
    expect(await report()).toBe(8);

    expect((await retro({ date, startTime: '09:00', endTime: '10:00' })).status).toBe(409);
  });

  it('מדריך אינו מאשר שעות של מי שאינו באחריותו', async () => {
    const r = await call('/api/attendance/me/retro', {
      as: avi.id, method: 'POST', body: { date: addDays(today(), -2), startTime: '08:00', endTime: '12:00' },
    });
    const out = await call('/api/attendance/decisions', { as: mentor.id, method: 'POST', body: { ids: [r.body.record.id], decision: 'approve' } });
    expect(out.body).toMatchObject({ done: 0, failed: 1 });
  });

  /* ── זמינות ── */

  it('ימי הכשרה נעולים: סימון בהם אינו נשמר, וזמינות תקינה ניתנת לאישור', async () => {
    const live = day(3);
    await q('update sites set go_live_date = $2 where id = $1', [site2, live]);
    const weekStart = week;
    const phases = (await q('select app.site_period_on($1, $2::date)::text as p, app.site_period_on($1, $3::date)::text as l', [site2, day(0), day(4)]))[0];
    expect(phases).toEqual({ p: 'training', l: 'golive' });

    const w = await call(`/api/availability/window?siteId=${site2}`, { as: gil.id });
    expect(w.body.lockedDays).toEqual([day(0), day(1), day(2)]);

    const draft = await call('/api/availability/declarations', {
      as: gil.id, method: 'PUT',
      body: {
        siteId: site2, weekStart,
        cells: [day(0), day(4)].map((date) => ({ date, startTime: '07:00', endTime: '15:00', value: 'cannot' })),
      },
    });
    const id = draft.body.declarationId;
    const cells = await q('select cell_date::text as d from availability_cells where declaration_id = $1', [id]);
    expect(cells.map((c) => c.d)).toEqual([day(4)]);

    expect((await call('/api/availability/decisions', { as: manager.id, method: 'POST', body: { ids: [id], decision: 'approve' } })).body.failed).toBe(1);
    await call(`/api/availability/declarations/${id}/submit`, { as: gil.id, method: 'POST', body: {} });
    const ok = await call('/api/availability/decisions', { as: manager.id, method: 'POST', body: { ids: [id], decision: 'approve' } });
    expect(ok.body.done).toBe(1);
    const [row] = await q('select status::text from availability_declarations where id = $1', [id]);
    expect(row.status).toBe('approved');
  });

  /* ── הרשאות לפי לשונית ── */

  it('צפייה בבונה הסידור: רואה ולא עורך, ורק באתר שנבחר', async () => {
    expect((await setTabs(avi.id, [{ tab: 'roster', level: 'view', siteIds: [siteId] }])).status).toBe(200);
    expect((await call(`/api/roster/versions/${versionId}/board`, { as: avi.id })).status).toBe(200);
    // צופה לא יוצר טיוטה: הוא מקבל את הגרסה שיש, או "אין סידור"
    const seen = await call(`/api/roster/draft?siteId=${siteId}&weekStart=${week}`, { as: avi.id });
    expect(seen.body.version.week_start).toBe(week);
    expect((await call(`/api/roster/draft?siteId=${siteId}&weekStart=${day(14)}`, { as: avi.id })).status).toBe(404);
    expect((await call(`/api/roster/versions/${versionId}/duplicate-week`, { as: avi.id, method: 'POST', body: {} })).status).toBe(403);
    expect((await call('/api/roster/week-notes', { as: avi.id, method: 'PUT', body: { siteId, weekStart: week, note: 'x' } })).status).toBe(403);
  });

  it('עריכה בלי ניהול: יוצר טיוטה ולא מפרסם; ניהול — מפרסם. אתר אחר חסום', async () => {
    await setTabs(avi.id, [{ tab: 'roster', level: 'edit', siteIds: [siteId] }]);
    const created = await call(`/api/roster/draft?siteId=${siteId}&weekStart=${day(14)}`, { as: avi.id });
    expect(created.status).toBe(200);
    const id = created.body.version.id;
    expect((await call(`/api/roster/versions/${id}/assignments`, {
      as: avi.id, method: 'POST',
      body: { userId: noa.id, locationId: locId, shiftTypeId: eveningId, startTime: '15:00', endTime: '23:00', date: day(15) },
    })).status).toBe(201);
    expect((await call(`/api/roster/draft?siteId=${site2}&weekStart=${day(14)}`, { as: avi.id })).status).toBe(403);
    expect((await call(`/api/roster/versions/${id}/publish`, { as: avi.id, method: 'POST', body: { force: true } })).status).toBe(403);
    await setTabs(avi.id, [{ tab: 'roster', level: 'manage', siteIds: [siteId] }]);
    expect((await call(`/api/roster/versions/${id}/publish`, { as: avi.id, method: 'POST', body: { force: true } })).status).toBe(200);
  });

  it('ניהול בקשות באתר: רואה את התור ומאשר, אבל לא לעצמו', async () => {
    await setTabs(avi.id, [{ tab: 'requests', level: 'manage', siteIds: [siteId] }]);
    const make = (as) => call('/api/requests', {
      as, method: 'POST',
      body: { constraintTypeId: vacationId, siteId, constraintDate: day(25), startTime: '08:00', endTime: '12:00' },
    });
    const his = (await make(avi.id)).body.request.id;
    const hers = (await make(noa.id)).body.request.id;
    await q('delete from exception_requests where subject_id = any($1::uuid[])', [[his, hers]]);
    await q(`update constraint_requests set status = 'submitted' where id = any($1::uuid[])`, [[his, hers]]);
    const list = await call('/api/requests?status=submitted', { as: avi.id });
    expect(list.body.requests.map((r) => r.id)).toContain(hers);
    const out = await call('/api/requests/decisions', { as: avi.id, method: 'POST', body: { ids: [his, hers], decision: 'approve' } });
    expect(out.body.results.find((r) => r.id === hers).ok).toBe(true);
    expect(out.body.results.find((r) => r.id === his).ok).toBe(false);
  });

  it('ללא גישה מסיר את הגישה ללשונית, והמידע האישי נשאר', async () => {
    const own = `/api/schedule/me?from=${week}&to=${day(6)}`;
    const none = [{ tab: 'attendance', level: 'none' }, { tab: 'roster', level: 'none' }, { tab: 'people', level: 'none' }];
    // למדריכה יש גישה לנוכחות של המטמיעים שלה מתוקף התפקיד
    expect((await call('/api/attendance/pending', { as: mentor.id })).status).toBe(200);
    await setTabs(mentor.id, none);
    expect((await call('/api/attendance/pending', { as: mentor.id })).status).toBe(403);
    expect((await call(own, { as: mentor.id })).status).toBe(200);
    await setTabs(gil.id, none);
    expect((await call('/api/attendance/me/today', { as: gil.id })).status).toBe(200);
    expect((await call(own, { as: gil.id })).status).toBe(200);
    const reset = none.map((n) => ({ ...n, level: null }));
    await setTabs(mentor.id, reset);
    await setTabs(gil.id, reset);
    expect((await call('/api/attendance/pending', { as: mentor.id })).status).toBe(200);
  });

  it('דוחות באתר אחד לא מציגים אנשים מאתר אחר', async () => {
    await setTabs(avi.id, [{ tab: 'reports', level: 'view', siteIds: [siteId] }]);
    const res = await call(`/api/reports/training`, { as: avi.id });
    const names = res.body?.rows?.map((r) => r.full_name) ?? [];
    expect(names).not.toContain('גיל');
    const x = await call(`/api/reports/workload/export.xlsx?siteId=${siteId}&from=${week}&to=${day(6)}`, { as: avi.id, raw: true });
    expect(x.status).toBe(200);
  });

  it('אי אפשר לשנות לעצמך, ורק מנהל נכנס למסך', async () => {
    expect((await setTabs(manager.id, [{ tab: 'roster', level: 'view' }])).status).toBe(403);
    expect((await setTabs(manager2.id, [{ tab: 'roster', level: 'view' }])).status).toBe(400);
    expect((await call(`/api/permissions/users/${noa.id}/tabs`, { as: avi.id })).status).toBe(403);
  });

  it('שינוי תפקיד מאפס הרשאות אישיות', async () => {
    await setTabs(gil.id, [{ tab: 'reports', level: 'manage' }]);
    const res = await call(`/api/users/${gil.id}`, { as: manager.id, method: 'PATCH', body: { baseRole: 'lead' } });
    expect(res.status).toBe(200);
    expect(res.body.user.warnings.join()).toContain('אופסו');
    // מטמיע מוביל רואה את הלו״ז של עצמו
    expect((await call(`/api/schedule/me?from=${week}&to=${day(6)}`, { as: gil.id })).status).toBe(200);
    const tabs = await call(`/api/permissions/users/${gil.id}/tabs`, { as: manager.id });
    expect(tabs.body.tabs.every((t) => t.level === null)).toBe(true);
  });

  /* ── סיום עבודה ── */

  it('סיום עבודה: יורד מהרשימות, המשמרות שפורסמו מדווחות, ואפשר להחזיר', async () => {
    const res = await call(`/api/users/${noa.id}/leave`, { as: manager.id, method: 'POST', body: { date: today(), reason: 'סיימה חוזה' } });
    expect(res.status).toBe(200);
    expect(res.body.closed).toBe(true);
    expect(res.body.futureShifts.length).toBeGreaterThan(0);
    const active = await call('/api/users?status=active', { as: manager.id });
    expect(active.body.users.map((u) => u.id)).not.toContain(noa.id);
    const back = await call(`/api/users/${noa.id}/restore`, { as: manager.id, method: 'POST' });
    expect(back.status).toBe(200);
    const [row] = await q('select status::text, left_on from profiles where id = $1', [noa.id]);
    expect(row).toEqual({ status: 'active', left_on: null });
  });

  it('תאריך עתידי: ממשיך עד אז, ונסגר לבד', async () => {
    const { closeLeavers } = await import('../src/services/users.service.js');
    const res = await call(`/api/users/${gil.id}/leave`, { as: manager.id, method: 'POST', body: { date: addDays(today(), 5) } });
    expect(res.body.closed).toBe(false);
    expect(await closeLeavers()).toBe(0);
    await q(`update profiles set left_on = current_date - 1 where id = $1`, [gil.id]);
    expect(await closeLeavers()).toBe(1);
  });
});
