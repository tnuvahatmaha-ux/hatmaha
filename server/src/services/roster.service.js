import { query, withTransaction } from '../lib/db.js';
import { toInstants, weekStartOf, weekDays, addDays, today } from '../lib/time.js';
import { AppError } from '../lib/errors.js';
import { evaluate } from '../rules/engine.js';
import { evaluateAndExecute } from '../rules/exceptions.js';
import { registerAction } from '../rules/actions.js';
import { notify } from '../notifications/service.js';
import { assertIfMatch } from '../lib/etag.js';
import { siteRotations, CATEGORY_NAMES } from './rotation.js';
import { reachIds } from '../permissions/scope.js';

/**
 * סידור עבודה.
 *
 * גרסה שפורסמה היא לקריאה בלבד — נאכף בטריגר ב-DB ולא כאן, ולכן אי אפשר
 * לעקוף את זה מאף נתיב. פרסום מקפיא את הגרסה עם Snapshot ופותח עותק
 * כטיוטה הבאה (AC-12).
 */

/* ───────────────────────── גרסאות ───────────────────────── */

export async function versions(siteId, weekStart) {
  return query(
    `select v.id, v.site_id, v.week_start, v.version_number, v.status::text as status,
            v.published_at, v.published_by, v.publish_note, v.row_version, v.publish_overrides,
            publisher.full_name as published_by_name,
            (select count(*)::int from roster_assignments ra
              where ra.version_id = v.id and ra.deleted_at is null) as assignment_count
       from roster_versions v
       left join profiles publisher on publisher.id = v.published_by
      where v.site_id = $1 and v.deleted_at is null
        and ($2::date is null or v.week_start = $2)
      order by v.week_start desc, v.version_number desc`,
    [siteId, weekStart ?? null],
  );
}

/** מחזיר את הטיוטה הפתוחה, ויוצר אותה אם אין. */
export async function getOrCreateDraft(actor, siteId, weekStartInput) {
  const weekStart = weekStartOf(weekStartInput);

  return withTransaction({ actorId: actor.userId }, async (tx) => {
    const [existing] = await tx.query(
      `select * from roster_versions
        where site_id = $1 and week_start = $2 and status = 'draft' and deleted_at is null`,
      [siteId, weekStart],
    );
    if (existing) return existing;

    // טיוטה חדשה יורשת את השיבוצים של הגרסה האחרונה שפורסמה לאותו שבוע,
    // כך שתיקון אחרי פרסום אינו מתחיל מדף ריק.
    const [published] = await tx.query(
      `select * from roster_versions
        where site_id = $1 and week_start = $2 and status = 'published' and deleted_at is null
        order by version_number desc limit 1`,
      [siteId, weekStart],
    );

    const nextNumber = await nextVersionNumber(tx, siteId, weekStart);

    const [draft] = await tx.query(
      `insert into roster_versions (site_id, week_start, version_number, status, source_version_id)
       values ($1, $2, $3, 'draft', $4) returning *`,
      [siteId, weekStart, nextNumber, published?.id ?? null],
    );

    if (published) await copyAssignments(tx, published.id, draft.id);
    return draft;
  });
}

async function nextVersionNumber(tx, siteId, weekStart) {
  const [row] = await tx.query(
    `select coalesce(max(version_number), 0) + 1 as n from roster_versions
      where site_id = $1 and week_start = $2`,
    [siteId, weekStart],
  );
  return row.n;
}

async function copyAssignments(tx, fromVersionId, toVersionId) {
  await tx.query(
    `insert into roster_assignments
       (version_id, site_id, assignment_date, location_id, user_id, shift_type_id,
        start_time, end_time, starts_at, ends_at, domain_id, sub_category_id, note)
     select $2, site_id, assignment_date, location_id, user_id, shift_type_id,
            start_time, end_time, starts_at, ends_at, domain_id, sub_category_id, note
       from roster_assignments
      where version_id = $1 and deleted_at is null`,
    [fromVersionId, toVersionId],
  );
}

/* ───────────────────────── המטריצה ───────────────────────── */

/**
 * כל מה שמסך בונה הסידור צריך: מיקומים, משמרות, שיבוצים, והמועמדים
 * לכל תא — כל אחד עם סימון הזמינות שלו.
 */
export async function board(versionId, principal) {
  const [version] = await query(
    `select v.*, s.name as site_name, s.timezone
       from roster_versions v join sites s on s.id = v.site_id
      where v.id = $1 and v.deleted_at is null`,
    [versionId],
  );
  if (!version) throw new AppError('E_NOT_FOUND', 'גרסת הסידור המבוקשת לא נמצאה');

  const days = weekDays(version.week_start);

  const [locations, shiftTypes, assignments, people, availability, constraints, declarations, phaseRows,
    overrides, rotations, weekNotes] = await Promise.all([
    query(
      `select id, name, capacity, periods::text[] as periods, rotation_cycle::text[] as rotation_cycle from locations
        where site_id = $1 and deleted_at is null and is_active order by name`,
      [version.site_id],
    ),
    query(
      `select id, location_id, name, start_time, end_time, is_mandatory, crosses_midnight,
              required_staff, domain_id, sub_category_id, display_order,
              category::text as category, period::text as period
         from shift_types
        where site_id = $1 and deleted_at is null and is_active
        order by display_order, start_time`,
      [version.site_id],
    ),
    query(
      `select ra.id, ra.assignment_date, ra.location_id, ra.user_id, ra.shift_type_id,
              ra.start_time, ra.end_time, ra.starts_at, ra.ends_at,
              ra.domain_id, ra.sub_category_id, ra.note, ra.warning_text, ra.row_version,
              p.full_name as user_name
         from roster_assignments ra join profiles p on p.id = ra.user_id
        where ra.version_id = $1 and ra.deleted_at is null
        order by ra.assignment_date, ra.start_time`,
      [versionId],
    ),
    query(
      `select p.id, p.full_name, p.base_role::text as base_role,
              array(select domain_id from user_domains ud
                     where ud.user_id = p.id and ud.deleted_at is null) as domain_ids,
              p.left_on::text as left_on,
              array(select sub_category_id from user_sub_categories usc
                     where usc.user_id = p.id and usc.deleted_at is null) as sub_category_ids
         from profiles p
         join site_assignments sa on sa.user_id = p.id
        where sa.site_id = $1 and sa.deleted_at is null and sa.span @> current_date
          and p.status = 'active' and p.deleted_at is null
          and p.base_role in ('implementer', 'lead')
          and (p.left_on is null or p.left_on >= $2::date)
        order by p.full_name`,
      [version.site_id, version.week_start],
    ),
    query(
      `select c.cell_date, c.start_time, c.end_time, c.value::text as value,
              d.id as declaration_id, d.user_id, d.status::text as status
         from availability_cells c
         join availability_declarations d on d.id = c.declaration_id
        where d.site_id = $1 and d.week_start = $2
          and d.superseded_at is null and d.deleted_at is null`,
      [version.site_id, version.week_start],
    ),
    query(
      `select cr.id, cr.user_id, cr.starts_at, cr.ends_at, cr.status::text as status, cr.note,
              cr.submitted_at, cr.decision_note,
              exists (select 1 from exception_requests er
                       where er.subject_type = 'constraint' and er.subject_id = cr.id
                         and er.status = 'pending') as has_pending_exception,
              (select er.id from exception_requests er
                where er.subject_type = 'constraint' and er.subject_id = cr.id
                  and er.status = 'pending' and er.deleted_at is null limit 1) as pending_exception_id,
              cr.constraint_date::text as constraint_date, cr.start_time, cr.end_time,
              ct.name_he as type_name
         from constraint_requests cr
         join constraint_types ct on ct.id = cr.constraint_type_id
        where cr.deleted_at is null
          and cr.status in ('submitted', 'approved')
          and cr.constraint_date between $1::date and $1::date + 6
          and exists (select 1 from site_assignments sa
                       where sa.user_id = cr.user_id and sa.site_id = $2
                         and sa.deleted_at is null and sa.span @> current_date)`,
      [version.week_start, version.site_id],
    ),
    // מי הגיש הצהרה לשבוע. הצהרה בלי תא חופף פירושה "יכול" — תאי "יכול"
    // אינם נשמרים, כי זו ברירת המחדל.
    query(
      `select id, user_id, status::text as status, note, submitted_at, decision_note
         from availability_declarations
        where site_id = $1 and week_start = $2 and status <> 'draft'
          and superseded_at is null and deleted_at is null`,
      [version.site_id, version.week_start],
    ),
    // שלב האתר בכל יום: המיקומים והמשמרות שמוצגים ביום תלויים בו
    query(
      `select d::date::text as day, app.site_period_on($1, d::date)::text as period
         from generate_series($2::date, $2::date + 6, interval '1 day') d`,
      [version.site_id, version.week_start],
    ),
    // שעות שונות למשמרת ביום מסוים
    query(
      `select o.id, o.location_id, o.shift_type_id, o.override_date, o.start_time, o.end_time, o.note,
              p.full_name as updated_by_name
         from shift_overrides o left join profiles p on p.id = coalesce(o.updated_by, o.created_by)
        where o.site_id = $1 and o.deleted_at is null
          and o.override_date between $2::date and $2::date + 6`,
      [version.site_id, version.week_start],
    ),
    // מי בסבב שבועי, ובאיזה סוג משמרת השבוע
    siteRotations(query, version.site_id, version.week_start),
    query(
      `select n.note, n.updated_at, p.full_name as updated_by_name
         from roster_week_notes n left join profiles p on p.id = coalesce(n.updated_by, n.created_by)
        where n.site_id = $1 and n.week_start = $2 and n.deleted_at is null`,
      [version.site_id, version.week_start],
    ),
  ]);

  // הסיבה לאילוץ היא מידע אישי: רק מי שמוסמך להכריע באילוץ רואה אותה
  const [decideRequests, decideAvailability] = await Promise.all([
    reachIds(principal, 'requests', 'approve'),
    reachIds(principal, 'availability', 'approve'),
  ]);
  const within = (ids, userId) =>
    (userId !== principal.userId || principal.baseRole === 'manager') && (ids === null || ids.includes(userId));

  return {
    weekNote: weekNotes[0] ?? null,
    today: today(version.timezone),
    overrides,
    rotations: Object.fromEntries(rotations),
    version,
    days,
    phases: Object.fromEntries(phaseRows.map((r) => [r.day, r.period])),
    locations,
    shiftTypes,
    assignments,
    people,
    availability,
    constraints: constraints.map((c) => {
      const canDecide = within(decideRequests, c.user_id);
      return { ...c, canDecide, note: canDecide ? c.note : null, decision_note: canDecide ? c.decision_note : null };
    }),
    declarations: declarations.map((d) => {
      const canDecide = within(decideAvailability, d.user_id);
      return { ...d, canDecide, note: canDecide ? d.note : null };
    }),
  };
}

/** הערה כללית לשבוע — אחת לכל אתר ושבוע, משותפת לכל הגרסאות. ריק = מחיקה */
export async function setWeekNote(actor, { siteId, weekStart, note }) {
  const text = (note ?? '').trim();
  return withTransaction({ actorId: actor.userId }, async (tx) => {
    if (!text) {
      await tx.query(
        `update roster_week_notes set deleted_at = now(), deleted_by = $3
          where site_id = $1 and week_start = $2 and deleted_at is null`,
        [siteId, weekStart, actor.userId],
      );
      return { note: null };
    }
    const [row] = await tx.query(
      `insert into roster_week_notes (site_id, week_start, note) values ($1, $2, $3)
       on conflict (site_id, week_start) where deleted_at is null
       do update set note = excluded.note
       returning note, updated_at`,
      [siteId, weekStart, text],
    );
    return { ...row, updated_by_name: actor.fullName };
  });
}

/** ההערות של השבועות שבטווח, לאתרים נתונים — ללו״ז האישי ולו״ז הצוות */
export async function weekNotes(siteIds, from, to) {
  if (!siteIds.length) return [];
  return query(
    `select n.site_id, s.name as site_name, n.week_start::text as week_start, n.note
       from roster_week_notes n join sites s on s.id = n.site_id
      where n.site_id = any($1::uuid[]) and n.deleted_at is null
        and n.week_start between $2::date - 6 and $3::date
      order by n.week_start, s.name`,
    [siteIds, from, to],
  );
}

/* ───────────────────────── שיבוץ ───────────────────────── */

async function assignmentContext(tx, { versionId, userId, date, shiftTypeId, startTime, endTime, locationId, excludeId }) {
  const version = await tx.required(
    `select v.*, s.timezone from roster_versions v join sites s on s.id = v.site_id where v.id = $1`,
    [versionId],
    'גרסת הסידור המבוקשת לא נמצאה',
  );

  const shift = shiftTypeId
    ? await tx.required(
        'select * from shift_types where id = $1 and site_id = $2',
        [shiftTypeId, version.site_id],
        'המשמרת המבוקשת לא נמצאה באתר הזה',
      )
    : null;

  // לכל מיקום המשמרות שלו: משמרת של חדר המיון אינה ניתנת לשיבוץ במחלקה
  if (shift && locationId && shift.location_id !== locationId) {
    throw new AppError('E_VALIDATION', 'המשמרת שנבחרה אינה שייכת למיקום הזה');
  }

  // שינוי נקודתי של שעות המשמרת באותו יום גובר על השעות הרגילות שלה
  const [override] = shift && !startTime && !endTime
    ? await tx.query(
        `select start_time, end_time from shift_overrides
          where shift_type_id = $1 and override_date = $2 and deleted_at is null`,
        [shift.id, date],
      )
    : [];

  const from = startTime ?? override?.start_time ?? shift?.start_time;
  const to = endTime ?? override?.end_time ?? shift?.end_time;
  if (!from || !to) {
    throw new AppError('E_VALIDATION', 'יש לבחור משמרת או לציין שעות התחלה וסיום');
  }

  const { startsAt, endsAt } = toInstants(date, from, to, version.timezone);

  const [user] = await tx.query(
    `select array(select domain_id from user_domains
                   where user_id = $1 and deleted_at is null) as domain_ids,
            array(select sub_category_id from user_sub_categories
                   where user_id = $1 and deleted_at is null) as sub_ids`,
    [userId],
  );

  const domainId = shift?.domain_id ?? user?.domain_ids?.[0] ?? null;
  const subCategoryIds = shift?.sub_category_id ? [shift.sub_category_id] : (user?.sub_ids ?? []);

  return {
    version,
    shift,
    startTime: from,
    endTime: to,
    domainId,
    ctx: {
      trigger: 'assign',
      subjectType: 'roster',
      targetUserId: userId,
      siteId: version.site_id,
      domainId,
      subCategoryIds,
      startsAt,
      endsAt,
      localDate: date,
      shiftTypeId: shiftTypeId ?? null,
      rosterVersionId: versionId,
      excludeId: excludeId ?? null,
      timeZone: version.timezone,
      locationId,
    },
  };
}

export async function assign(actor, versionId, input, meta) {
  return withTransaction({ actorId: actor.userId, traceId: meta?.traceId }, async (tx) => {
    const built = await assignmentContext(tx, { versionId, ...input });

    if (built.version.status !== 'draft') {
      throw new AppError('E_READ_ONLY', 'גרסת הסידור פורסמה ואינה ניתנת לשינוי');
    }

    const [person] = await tx.query(
      `select full_name, status::text as status, left_on::text as left_on from profiles where id = $1`,
      [input.userId],
    );
    if (!person || person.status !== 'active' || (person.left_on && person.left_on < input.date)) {
      throw new AppError('E_VALIDATION', `${person?.full_name ?? 'העובד'} אינו פעיל בתאריך הזה`);
    }

    return evaluateAndExecute(tx, built.ctx, {
      meta: { actorId: actor.userId, traceId: meta?.traceId },
      summary: `שיבוץ ${person?.full_name ?? ''} ב-${input.date}`,
      action: {
        type: 'roster.assign',
        payload: {
          versionId,
          userId: input.userId,
          date: input.date,
          locationId: input.locationId,
          shiftTypeId: input.shiftTypeId ?? null,
          startTime: built.startTime,
          endTime: built.endTime,
          note: input.note ?? null,
        },
      },
    });
  });
}

/**
 * שיבוץ של עובד לכמה ימים בבת אחת. כל יום נבדק ונשמר בנפרד: יום שנחסם
 * (חפיפה, אילוץ, המיקום לא פעיל בשלב הזה) מדולג עם הסיבה, והשאר נשמרים.
 */
export async function assignMany(actor, versionId, { dates, ...input }, meta) {
  const [version] = await query(
    `select v.site_id, v.week_start::text as week_start, v.status::text as status
       from roster_versions v where v.id = $1 and v.deleted_at is null`,
    [versionId],
  );
  if (!version) throw new AppError('E_NOT_FOUND', 'גרסת הסידור המבוקשת לא נמצאה');
  if (version.status !== 'draft') throw new AppError('E_READ_ONLY', 'גרסת הסידור פורסמה ואינה ניתנת לשינוי');

  const days = [...new Set(dates)].sort();
  if (days.some((d) => d < version.week_start || d > addDays(version.week_start, 6))) {
    throw new AppError('E_VALIDATION', 'אחד התאריכים אינו בשבוע של הסידור');
  }

  // המשמרת והמיקום קיימים רק בשלבים שהוגדרו להם
  const active = new Set((await query(
    `select d.day from (select x::date as day0, x as day from unnest($1::text[]) x) d
       join locations l on l.id = $2
       left join shift_types st on st.id = $3
      where app.site_period_on($4, d.day0) = any(l.periods)
        and (st.id is null or st.period is null or st.period = app.site_period_on($4, d.day0))`,
    [days, input.locationId, input.shiftTypeId ?? null, version.site_id],
  )).map((r) => r.day));

  const results = [];
  for (const date of days) {
    if (!active.has(date)) {
      results.push({ date, status: 'skipped', message: 'המשמרת אינה קיימת במיקום ביום הזה' });
      continue;
    }
    try {
      const out = await assign(actor, versionId, { ...input, date }, meta);
      results.push({
        date,
        status: out.status === 'approval_required' ? 'pending' : 'assigned',
        message: out.warnings?.[0]?.message ?? out.exceptions?.[0]?.message ?? null,
      });
    } catch (err) {
      if (!(err instanceof AppError)) throw err;
      results.push({ date, status: 'skipped', message: err.message });
    }
  }
  const count = (status) => results.filter((r) => r.status === status).length;
  return { results, assigned: count('assigned'), pending: count('pending'), skipped: count('skipped') };
}

/** הפעולה עצמה — רצה בשיבוץ רגיל, וגם כשחריגה אושרה */
registerAction('roster.assign', async (tx, input, meta) => {
  // חריגה שאושרה אחרי שהגרסה פורסמה בכל זאת נכנסת לטיוטה הפתוחה של אותו שבוע
  const payload = { ...input, versionId: await openDraftFor(tx, input.versionId) };
  const built = await assignmentContext(tx, { versionId: payload.versionId, ...payload });

  if (built.version.status !== 'draft') {
    throw new AppError('E_READ_ONLY', 'גרסת הסידור פורסמה ואינה ניתנת לשינוי');
  }

  const [row] = await tx.query(
    `insert into roster_assignments
       (version_id, site_id, assignment_date, location_id, user_id, shift_type_id,
        start_time, end_time, starts_at, ends_at, domain_id, sub_category_id, note,
        rule_evaluation_id)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
     returning *`,
    [
      payload.versionId,
      built.version.site_id,
      payload.date,
      payload.locationId,
      payload.userId,
      payload.shiftTypeId ?? null,
      built.startTime,
      built.endTime,
      built.ctx.startsAt,
      built.ctx.endsAt,
      built.domainId,
      built.shift?.sub_category_id ?? null,
      payload.note ?? null,
      meta?.evaluationId ?? null,
    ],
  );
  return row;
});

async function openDraftFor(tx, versionId) {
  const [row] = await tx.query(
    `select coalesce(
       (select d.id from roster_versions d
         where v.status <> 'draft' and d.site_id = v.site_id and d.week_start = v.week_start
           and d.status = 'draft' and d.deleted_at is null), v.id) as id
       from roster_versions v where v.id = $1`,
    [versionId],
  );
  return row?.id ?? versionId;
}

export async function unassign(actor, assignmentId, req) {
  return withTransaction({ actorId: actor.userId }, async (tx) => {
    const row = await tx.lock('roster_assignments', assignmentId);
    if (!row || row.deleted_at) throw new AppError('E_NOT_FOUND', 'השיבוץ המבוקש לא נמצא');
    if (req) assertIfMatch(req, row);

    // הטריגר ב-DB חוסם מחיקה מגרסה שפורסמה; כאן רק מחזירים הודעה ברורה
    await tx.query('delete from roster_assignments where id = $1', [assignmentId]);
    return { removed: assignmentId };
  });
}

/**
 * הערה לעובד על שיבוץ. מותרת גם בסידור שפורסם — הטריגר במסד מאפשר שינוי
 * של שדות ההערה בלבד. העובד רואה אותה בלו״ז שלו, ומקבל התראה אם הסידור פורסם.
 */
export async function setNote(actor, assignmentId, note) {
  return withTransaction({ actorId: actor.userId }, async (tx) => {
    const [row] = await tx.query(
      `update roster_assignments ra
          set note = nullif(btrim($2), ''), note_updated_at = now(), note_updated_by = $3
        where ra.id = $1 and ra.deleted_at is null
        returning ra.id, ra.note, ra.note_updated_at, ra.user_id,
                  (select status::text from roster_versions v where v.id = ra.version_id) as version_status`,
      [assignmentId, note ?? '', actor.userId],
    );
    if (!row) throw new AppError('E_NOT_FOUND', 'השיבוץ המבוקש לא נמצא');

    if (row.version_status === 'published' && row.note) {
      await notify(tx, {
        typeCode: 'roster_changed',
        recipientIds: [row.user_id],
        title: 'נוספה הערה למשמרת שלך',
        body: row.note,
        entityType: 'roster_assignments',
        entityId: row.id,
      });
    }
    return { id: row.id, note: row.note, noteUpdatedAt: row.note_updated_at };
  });
}

/* ───────────────────────── שעות נקודתיות ───────────────────────── */

/** מעדכן את השעות של שיבוצים בטיוטה. חפיפה עם שיבוץ אחר של אותו אדם — מדולג ומדווח */
async function retime(tx, rows, timezone, startTime, endTime) {
  const skipped = [];
  let updated = 0;
  for (const a of rows) {
    const { startsAt, endsAt } = toInstants(a.assignment_date, startTime, endTime, timezone);
    await tx.query('savepoint retime');
    try {
      await tx.query(
        `update roster_assignments set start_time = $2, end_time = $3, starts_at = $4, ends_at = $5
          where id = $1`,
        [a.id, startTime, endTime, startsAt, endsAt],
      );
      await tx.query('release savepoint retime');
      updated += 1;
    } catch (err) {
      await tx.query('rollback to savepoint retime');
      if (!['E_CONFLICT', 'E_RULE_BLOCKED'].includes(err.code)) throw err;
      skipped.push(a.full_name);
    }
  }
  return { updated, skipped };
}

/**
 * שינוי שעות של משמרת במיקום ביום מסוים. נשמר לתאריך (ולא לגרסה), ולכן חל
 * גם על גרסאות הבאות של אותו שבוע. השיבוצים שכבר בתא, בטיוטה, מקבלים את
 * השעות החדשות — חוץ ממי ששעותיו שונו אישית.
 */
export async function setShiftOverride(actor, versionId, input) {
  return withTransaction({ actorId: actor.userId }, async (tx) => {
    const version = await tx.required(
      `select v.*, s.timezone from roster_versions v join sites s on s.id = v.site_id where v.id = $1`,
      [versionId],
      'גרסת הסידור המבוקשת לא נמצאה',
    );
    if (version.status !== 'draft') throw new AppError('E_READ_ONLY', 'גרסת הסידור פורסמה ואינה ניתנת לשינוי');

    const shift = await tx.required(
      'select * from shift_types where id = $1 and site_id = $2 and deleted_at is null',
      [input.shiftTypeId, version.site_id],
      'המשמרת המבוקשת לא נמצאה באתר הזה',
    );
    if (input.date < version.week_start || input.date > addDays(version.week_start, 6)) {
      throw new AppError('E_VALIDATION', 'התאריך אינו בשבוע של הסידור');
    }

    const [previous] = await tx.query(
      `select start_time, end_time from shift_overrides
        where shift_type_id = $1 and override_date = $2 and deleted_at is null`,
      [shift.id, input.date],
    );
    const before = previous ?? shift;

    const [override] = await tx.query(
      `insert into shift_overrides (site_id, location_id, shift_type_id, override_date, start_time, end_time, note)
       values ($1, $2, $3, $4, $5, $6, $7)
       on conflict (shift_type_id, override_date) where deleted_at is null
       do update set start_time = excluded.start_time, end_time = excluded.end_time, note = excluded.note
       returning *`,
      [version.site_id, shift.location_id, shift.id, input.date, input.startTime, input.endTime, input.note ?? null],
    );

    // רק מי שעובד בשעות של התא (ולא בשעות אישיות) עובר לשעות החדשות
    const rows = await tx.query(
      `select ra.id, ra.assignment_date, p.full_name from roster_assignments ra join profiles p on p.id = ra.user_id
        where ra.version_id = $1 and ra.shift_type_id = $2 and ra.assignment_date = $3 and ra.deleted_at is null
          and ra.start_time = $4 and ra.end_time = $5`,
      [versionId, shift.id, input.date, before.start_time, before.end_time],
    );
    const result = await retime(tx, rows, version.timezone, input.startTime, input.endTime);
    return { override, ...result };
  });
}

export async function removeShiftOverride(actor, versionId, overrideId) {
  return withTransaction({ actorId: actor.userId }, async (tx) => {
    const version = await tx.required(
      `select v.*, s.timezone from roster_versions v join sites s on s.id = v.site_id where v.id = $1`,
      [versionId],
      'גרסת הסידור המבוקשת לא נמצאה',
    );
    if (version.status !== 'draft') throw new AppError('E_READ_ONLY', 'גרסת הסידור פורסמה ואינה ניתנת לשינוי');

    const [override] = await tx.query(
      `update shift_overrides set deleted_at = now(), deleted_by = $3
        where id = $1 and site_id = $2 and deleted_at is null returning *`,
      [overrideId, version.site_id, actor.userId],
    );
    if (!override) throw new AppError('E_NOT_FOUND', 'השינוי המבוקש לא נמצא');

    const shift = await tx.required('select * from shift_types where id = $1', [override.shift_type_id], 'המשמרת לא נמצאה');
    const rows = await tx.query(
      `select ra.id, ra.assignment_date, p.full_name from roster_assignments ra join profiles p on p.id = ra.user_id
        where ra.version_id = $1 and ra.shift_type_id = $2 and ra.assignment_date = $3 and ra.deleted_at is null
          and ra.start_time = $4 and ra.end_time = $5`,
      [versionId, shift.id, override.override_date, override.start_time, override.end_time],
    );
    const result = await retime(tx, rows, version.timezone, shift.start_time, shift.end_time);
    return { removed: overrideId, ...result };
  });
}

/**
 * שעות אישיות לשיבוץ אחד ("להגיע שעה מוקדם"). בלי שעות — חוזר לשעות התא:
 * השינוי הנקודתי של אותו יום אם יש, ואחרת השעות של המשמרת.
 */
export async function setAssignmentHours(actor, assignmentId, { startTime, endTime }, req) {
  return withTransaction({ actorId: actor.userId }, async (tx) => {
    const row = await tx.lock('roster_assignments', assignmentId);
    if (!row || row.deleted_at) throw new AppError('E_NOT_FOUND', 'השיבוץ המבוקש לא נמצא');
    if (req) assertIfMatch(req, row);

    const version = await tx.required(
      `select v.status, s.timezone from roster_versions v join sites s on s.id = v.site_id where v.id = $1`,
      [row.version_id],
      'גרסת הסידור לא נמצאה',
    );
    if (version.status !== 'draft') throw new AppError('E_READ_ONLY', 'גרסת הסידור פורסמה ואינה ניתנת לשינוי');

    let from = startTime;
    let to = endTime;
    if (!from || !to) {
      if (!row.shift_type_id) throw new AppError('E_VALIDATION', 'לשיבוץ בלי משמרת יש לציין שעות');
      const [cell] = await tx.query(
        `select coalesce(o.start_time, st.start_time) as start_time, coalesce(o.end_time, st.end_time) as end_time
           from shift_types st
           left join shift_overrides o on o.shift_type_id = st.id and o.override_date = $2 and o.deleted_at is null
          where st.id = $1`,
        [row.shift_type_id, row.assignment_date],
      );
      from = cell.start_time;
      to = cell.end_time;
    }

    const { startsAt, endsAt } = toInstants(row.assignment_date, from, to, version.timezone);
    const [updated] = await tx.query(
      `update roster_assignments set start_time = $2, end_time = $3, starts_at = $4, ends_at = $5
        where id = $1 returning id, start_time, end_time, starts_at, ends_at, row_version`,
      [assignmentId, from, to, startsAt, endsAt],
    );
    return updated;
  });
}

/* ───────────────────────── שכפול שבוע ───────────────────────── */

/**
 * שכפול השבוע קדימה.
 *
 * ההזזה היא על התאריך המקומי ואז גזירה מחדש של הרגעים — הוספת 7×24 שעות
 * לרגע UTC נשברת במעבר שעון קיץ, שבישראל נופל בסוף מרץ ובסוף אוקטובר,
 * שניהם בתוך חלון Go-Live טיפוסי.
 *
 * mode='rotate' מעביר כל שיבוץ למשמרת הבאה בתור שהוגדר באתר.
 */
export async function duplicateWeek(actor, versionId, { targetWeekStart, mode = 'copy' }) {
  return withTransaction({ actorId: actor.userId }, async (tx) => {
    const source = await tx.required(
      `select v.*, s.timezone from roster_versions v join sites s on s.id = v.site_id where v.id = $1`,
      [versionId],
      'גרסת הסידור המבוקשת לא נמצאה',
    );

    const target = weekStartOf(targetWeekStart ?? addDays(source.week_start, 7));
    if (target === source.week_start) {
      throw new AppError('E_VALIDATION', 'שבוע היעד זהה לשבוע המקור');
    }

    const assignments = await tx.query(
      `select * from roster_assignments where version_id = $1 and deleted_at is null`,
      [versionId],
    );
    if (assignments.length === 0) {
      throw new AppError('E_VALIDATION', 'אין שיבוצים בשבוע הנוכחי לשכפול');
    }

    const shiftTypes = await tx.query(
      `select id, location_id, name, start_time, end_time, display_order from shift_types
        where site_id = $1 and deleted_at is null and is_active
        order by display_order, start_time`,
      [source.site_id],
    );
    // הרוטציה מסתובבת בין המשמרות של אותו מיקום — למיקום אחר יש שעות אחרות
    const shiftsByLocation = new Map();
    for (const shift of shiftTypes) {
      if (!shiftsByLocation.has(shift.location_id)) shiftsByLocation.set(shift.location_id, []);
      shiftsByLocation.get(shift.location_id).push(shift);
    }

    // טיוטת היעד
    const [existing] = await tx.query(
      `select * from roster_versions
        where site_id = $1 and week_start = $2 and status = 'draft' and deleted_at is null`,
      [source.site_id, target],
    );
    let draft = existing;
    if (!draft) {
      const n = await nextVersionNumber(tx, source.site_id, target);
      [draft] = await tx.query(
        `insert into roster_versions (site_id, week_start, version_number, status, source_version_id)
         values ($1, $2, $3, 'draft', $4) returning *`,
        [source.site_id, target, n, versionId],
      );
    }

    const offset = daysBetween(source.week_start, target);
    let created = 0;
    let skipped = 0;

    for (const a of assignments) {
      const date = addDays(a.assignment_date, offset);

      let shiftTypeId = a.shift_type_id;
      let startTime = a.start_time;
      let endTime = a.end_time;

      const cycle = shiftsByLocation.get(a.location_id) ?? [];
      if (mode === 'rotate' && a.shift_type_id && cycle.length > 1) {
        const idx = cycle.findIndex((s) => s.id === a.shift_type_id);
        const next = cycle[(idx + 1) % cycle.length];
        shiftTypeId = next.id;
        startTime = next.start_time;
        endTime = next.end_time;
      }

      const { startsAt, endsAt } = toInstants(date, startTime, endTime, source.timezone);

      // בלי savepoint שגיאה אחת מבטלת את כל הטרנזקציה, וגם השיבוצים הבאים נכשלים
      await tx.query('savepoint dup');
      try {
        await tx.query(
          `insert into roster_assignments
             (version_id, site_id, assignment_date, location_id, user_id, shift_type_id,
              start_time, end_time, starts_at, ends_at, domain_id, sub_category_id, note)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
          [
            draft.id, a.site_id, date, a.location_id, a.user_id, shiftTypeId,
            startTime, endTime, startsAt, endsAt, a.domain_id, a.sub_category_id, a.note,
          ],
        );
        await tx.query('release savepoint dup');
        created += 1;
      } catch (err) {
        await tx.query('rollback to savepoint dup');
        // חפיפה שנוצרה בעקבות הרוטציה, או שורה שכבר הועתקה — מדלגים
        // ומדווחים, במקום להפיל את כל השכפול
        if (['E_CONFLICT', 'E_DUPLICATE', 'E_RULE_BLOCKED'].includes(err.code)) {
          skipped += 1;
          continue;
        }
        throw err;
      }
    }

    return { targetVersionId: draft.id, targetWeekStart: target, created, skipped, mode };
  });
}

const daysBetween = (from, to) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/* ───────────────────────── בדיקת תקינות ───────────────────────── */

/**
 * סריקה מלאה של הגרסה מול כל החוקים, כולל חוקי הפרסום.
 * זה מה שמסך בונה הסידור מציג ב"בדיקת תקינות" לפני שמנסים לפרסם.
 */
export async function validateVersion(actor, versionId) {
  return withTransaction({ actorId: actor.userId }, async (tx) => {
    const version = await tx.required(
      `select v.*, s.timezone from roster_versions v join sites s on s.id = v.site_id where v.id = $1`,
      [versionId],
      'גרסת הסידור המבוקשת לא נמצאה',
    );

    const assignments = await tx.query(
      `select ra.*, p.full_name, st.name as shift_name
         from roster_assignments ra
         join profiles p on p.id = ra.user_id
         left join shift_types st on st.id = ra.shift_type_id
        where ra.version_id = $1 and ra.deleted_at is null
        order by ra.assignment_date, ra.start_time`,
      [versionId],
    );

    const issues = [];

    for (const a of assignments) {
      const { ctx } = await assignmentContext(tx, {
        versionId,
        userId: a.user_id,
        date: a.assignment_date,
        shiftTypeId: a.shift_type_id,
        startTime: a.start_time,
        endTime: a.end_time,
        locationId: a.location_id,
        excludeId: a.id,
      });

      const result = await evaluate(tx, ctx);
      for (const f of result.failed) {
        issues.push({
          severity: f.severity,
          assignmentId: a.id,
          userId: a.user_id,
          who: `${a.full_name} · ${a.assignment_date}${a.shift_name ? ` ${a.shift_name}` : ''}`,
          ruleName: f.name,
          message: f.message,
        });
      }
    }

    // סבב שבועי: מטמיע בסבב שמשובץ במיקום הסבב בסוג משמרת שאינו שלו השבוע
    const rotations = await siteRotations(tx.query, version.site_id, version.week_start);
    if (rotations.size > 0) {
      const categories = new Map(
        (await tx.query('select id, category::text as category from shift_types where site_id = $1', [version.site_id]))
          .map((r) => [r.id, r.category]),
      );
      for (const a of assignments) {
        const rot = rotations.get(a.user_id)?.locations.find((l) => l.locationId === a.location_id);
        const category = categories.get(a.shift_type_id);
        if (!rot || !category || category === rot.category) continue;
        issues.push({
          severity: 'warning',
          assignmentId: a.id,
          userId: a.user_id,
          who: `${a.full_name} · ${a.assignment_date}${a.shift_name ? ` ${a.shift_name}` : ''}`,
          ruleName: 'סבב שבועי',
          message: `${rot.locationName} עובד שבוע־שבוע, ו${a.full_name} בסבב ${CATEGORY_NAMES[rot.category]} השבוע`,
        });
      }
    }

    // חוקי הפרסום — כיסוי משמרות וכל חוק אחר על trigger='publish'
    const publishResult = await evaluate(tx, {
      trigger: 'publish',
      subjectType: 'roster',
      subjectId: versionId,
      siteId: version.site_id,
      rosterVersionId: versionId,
      timeZone: version.timezone,
    });

    for (const f of publishResult.failed) {
      issues.push({
        severity: f.severity,
        scope: 'publish',
        who: 'פרסום',
        ruleName: f.name,
        message: f.message,
      });
    }

    // חריגות פתוחות על הגרסה חוסמות פרסום עד שיוכרעו
    const openExceptions = await tx.query(
      `select e.id, e.summary, e.status::text as status, target.full_name as target_name
         from exception_requests e
         left join profiles target on target.id = e.target_user_id
        where e.subject_type = 'roster' and e.status = 'pending' and e.deleted_at is null
          and e.site_id = $1`,
      [version.site_id],
    );

    const rank = { warning: 1, approval_required: 2, blocking: 3 };
    issues.sort((a, b) => (rank[b.severity] ?? 0) - (rank[a.severity] ?? 0));

    return {
      versionId,
      assignmentCount: assignments.length,
      issues,
      openExceptions,
      canPublish:
        assignments.length > 0 &&
        !issues.some((i) => i.severity === 'blocking') &&
        openExceptions.length === 0,
    };
  });
}

/* ───────────────────────── פרסום ───────────────────────── */

/**
 * פרסום גרסה (AC-12).
 *
 * אידמפוטנטי: פרסום חוזר של גרסה שכבר פורסמה מחזיר את אותה התוצאה.
 * הגרסה מוקפאת עם Snapshot, ונפתח עותק שלה כטיוטה הבאה.
 */
export async function publish(actor, versionId, { note, force = false, req, traceId } = {}) {
  return withTransaction({ actorId: actor.userId, traceId }, async (tx) => {
    const version = await tx.lock('roster_versions', versionId);
    if (!version || version.deleted_at) {
      throw new AppError('E_NOT_FOUND', 'גרסת הסידור המבוקשת לא נמצאה');
    }

    if (version.status === 'published') {
      const [nextDraft] = await tx.query(
        `select id from roster_versions
          where site_id = $1 and week_start = $2 and status = 'draft' and deleted_at is null`,
        [version.site_id, version.week_start],
      );
      return {
        versionId: version.id,
        versionNumber: version.version_number,
        publishedAt: version.published_at,
        nextDraftId: nextDraft?.id ?? null,
        idempotentReplay: true,
      };
    }

    if (version.status !== 'draft') {
      throw new AppError('E_STATE', 'רק טיוטה ניתנת לפרסום');
    }
    if (req) assertIfMatch(req, version);

    const check = await validateVersionIn(tx, versionId, version);

    if (check.assignmentCount === 0) {
      throw new AppError('E_VALIDATION', 'אין שיבוצים בטיוטה לפרסום');
    }
    if (!force && check.issues.some((i) => i.severity === 'blocking')) {
      throw new AppError('E_RULE_BLOCKED', 'לא ניתן לפרסם — קיימות חריגות חוסמות', {
        details: { issues: check.issues.filter((i) => i.severity === 'blocking') },
      });
    }
    if (!force && check.openExceptions.length > 0) {
      throw new AppError('E_PENDING_APPROVAL', 'לא ניתן לפרסם — קיימות חריגות הממתינות לאישור', {
        status: 409,
        details: { openExceptions: check.openExceptions },
      });
    }

    // פרסום בכל זאת: ממה התעלמו נשמר על הגרסה. חריגות ממתינות נשארות פתוחות.
    const ignored = check.issues.filter((i) => i.severity !== 'warning');
    const overrides = force && (ignored.length || check.openExceptions.length)
      ? {
          by: actor.userId,
          byName: actor.fullName,
          issues: ignored.map(({ severity, who, ruleName, message }) => ({ severity, who, ruleName, message })),
          openExceptions: check.openExceptions.map((e) => ({ id: e.id, summary: e.summary })),
        }
      : null;

    const snapshot = await buildSnapshot(tx, version);

    await tx.query(
      `update roster_versions
          set status = 'published', published_at = now(), published_by = $2,
              published_snapshot = $3, publish_note = $4, publish_overrides = $5
        where id = $1`,
      [versionId, actor.userId, JSON.stringify(snapshot), note ?? null, overrides && JSON.stringify(overrides)],
    );

    // הגרסה הקודמת שפורסמה לאותו שבוע יורדת לארכיון
    await tx.query(
      `update roster_versions set status = 'archived'
        where site_id = $1 and week_start = $2 and status = 'published' and id <> $3`,
      [version.site_id, version.week_start, versionId],
    );

    // עותק כטיוטה הבאה — כך תיקון קטן אינו מתחיל מאפס
    const nextNumber = await nextVersionNumber(tx, version.site_id, version.week_start);
    const [nextDraft] = await tx.query(
      `insert into roster_versions (site_id, week_start, version_number, status, source_version_id)
       values ($1, $2, $3, 'draft', $4) returning id`,
      [version.site_id, version.week_start, nextNumber, versionId],
    );
    await copyAssignments(tx, versionId, nextDraft.id);

    // §11: מטמיעים שהושפעו ובעלי הרשאה
    const affected = await tx.query(
      `select distinct user_id from roster_assignments
        where version_id = $1 and deleted_at is null`,
      [versionId],
    );
    const viewers = await tx.query(
      `select id from profiles
        where status = 'active' and deleted_at is null
          and (base_role = 'manager'
               or id in (select user_id from site_assignments
                          where site_id = $1 and deleted_at is null and span @> current_date
                            and assignment_role = 'lead'))`,
      [version.site_id],
    );

    await notify(tx, {
      typeCode: 'roster_published',
      recipientIds: [...affected.map((a) => a.user_id), ...viewers.map((v) => v.id)],
      title: 'פורסם סידור עבודה',
      body: `${snapshot.site.name} · שבוע ${version.week_start} · גרסה ${version.version_number}`,
      entityType: 'roster_versions',
      entityId: versionId,
      dedupeKey: `roster_published:${versionId}`,
    });

    return {
      versionId,
      versionNumber: version.version_number,
      publishedAt: new Date().toISOString(),
      nextDraftId: nextDraft.id,
      notified: affected.length,
      overridden: overrides ? overrides.issues.length + overrides.openExceptions.length : 0,
      warnings: check.issues.filter((i) => i.severity !== 'blocking'),
    };
  });
}

/** אותה בדיקה, בתוך טרנזקציה קיימת */
async function validateVersionIn(tx, versionId, version) {
  const assignments = await tx.query(
    `select ra.*, p.full_name, st.name as shift_name
       from roster_assignments ra
       join profiles p on p.id = ra.user_id
       left join shift_types st on st.id = ra.shift_type_id
      where ra.version_id = $1 and ra.deleted_at is null`,
    [versionId],
  );

  const issues = [];
  for (const a of assignments) {
    const { ctx } = await assignmentContext(tx, {
      versionId,
      userId: a.user_id,
      date: a.assignment_date,
      shiftTypeId: a.shift_type_id,
      startTime: a.start_time,
      endTime: a.end_time,
      locationId: a.location_id,
      excludeId: a.id,
    });
    const result = await evaluate(tx, ctx);
    for (const f of result.failed) {
      issues.push({
        severity: f.severity,
        assignmentId: a.id,
        who: `${a.full_name} · ${a.assignment_date}`,
        ruleName: f.name,
        message: f.message,
      });
    }
  }

  const publishResult = await evaluate(tx, {
    trigger: 'publish',
    subjectType: 'roster',
    subjectId: versionId,
    siteId: version.site_id,
    rosterVersionId: versionId,
    timeZone: version.timezone,
  });
  for (const f of publishResult.failed) {
    issues.push({ severity: f.severity, scope: 'publish', who: 'פרסום', ruleName: f.name, message: f.message });
  }

  const openExceptions = await tx.query(
    `select id, summary from exception_requests
      where subject_type = 'roster' and status = 'pending' and deleted_at is null and site_id = $1`,
    [version.site_id],
  );

  return { assignmentCount: assignments.length, issues, openExceptions };
}

/** צילום הגרסה: שמות ומבנה כפי שהיו ברגע הפרסום (§12) */
async function buildSnapshot(tx, version) {
  const [site] = await tx.query('select id, name, timezone, open_time, close_time from sites where id = $1', [
    version.site_id,
  ]);
  const [shiftTypes, locations, assignments] = await Promise.all([
    tx.query(
      `select id, location_id, name, start_time, end_time, is_mandatory, required_staff
         from shift_types where site_id = $1 and deleted_at is null`,
      [version.site_id],
    ),
    tx.query('select id, name from locations where site_id = $1 and deleted_at is null', [version.site_id]),
    tx.query(
      `select ra.id, ra.assignment_date, ra.start_time, ra.end_time, ra.starts_at, ra.ends_at,
              ra.location_id, ra.shift_type_id, ra.user_id, ra.domain_id, ra.note,
              p.full_name as user_name
         from roster_assignments ra join profiles p on p.id = ra.user_id
        where ra.version_id = $1 and ra.deleted_at is null`,
      [version.id],
    ),
  ]);

  return {
    version: version.version_number,
    weekStart: version.week_start,
    publishedAt: new Date().toISOString(),
    site,
    shiftTypes,
    locations,
    assignments,
  };
}

/* ───────────────────────── תצוגות נגזרות ───────────────────────── */

/** הסידור שלי — מגרסאות שפורסמו בלבד */
export async function mine(userId, { from, to }) {
  return query(
    `select ra.id, ra.assignment_date, ra.start_time, ra.end_time, ra.starts_at, ra.ends_at,
            l.name as location_name, s.name as site_name, st.name as shift_name,
            d.name as domain_name, v.version_number, ra.note
       from roster_assignments ra
       join roster_versions v on v.id = ra.version_id
       join sites s on s.id = ra.site_id
       join locations l on l.id = ra.location_id
       left join shift_types st on st.id = ra.shift_type_id
       left join domains d on d.id = ra.domain_id
      where ra.user_id = $1 and ra.deleted_at is null
        and v.status = 'published' and v.deleted_at is null
        and ($2::date is null or ra.assignment_date >= $2)
        and ($3::date is null or ra.assignment_date <= $3)
      order by ra.assignment_date, ra.start_time`,
    [userId, from ?? null, to ?? null],
  );
}

/** הנתונים לייצוא האקסל: מטריצת ימים × משמרות, וההערה הכללית לשבוע */
export async function exportMatrix(versionId) {
  const [version] = await query(
    `select v.week_start::text as week_start, v.version_number, v.status::text as status, s.name as site_name,
            (select n.note from roster_week_notes n
              where n.site_id = v.site_id and n.week_start = v.week_start and n.deleted_at is null) as week_note
       from roster_versions v join sites s on s.id = v.site_id where v.id = $1`,
    [versionId],
  );
  const rows = await query(
    `select ra.assignment_date::text as date, l.name as location, coalesce(d.name, 'כללי') as domain,
            coalesce(st.category, app.shift_category_for(ra.start_time))::text as category,
            ra.start_time, ra.end_time, p.full_name as name, ra.note
       from roster_assignments ra
       join profiles p on p.id = ra.user_id
       join locations l on l.id = ra.location_id
       left join shift_types st on st.id = ra.shift_type_id
       left join domains d on d.id = ra.domain_id
      where ra.version_id = $1 and ra.deleted_at is null
      order by ra.start_time, l.name, p.full_name`,
    [versionId],
  );
  const time = (r) => `${r.start_time.slice(0, 5)}–${r.end_time.slice(0, 5)}`;
  return {
    version,
    days: weekDays(version.week_start),
    byDomain: rows.map((r) => ({ ...r, text: `${r.name} · ${r.location} ${time(r)}` })),
    byLocation: rows.map((r) => ({ ...r, text: `${r.name} ${time(r)}` })),
  };
}

/** שורות לייצוא CSV */
export async function exportRows(versionId) {
  const rows = await query(
    `select ra.assignment_date, l.name as location_name, st.name as shift_name,
            ra.start_time, ra.end_time, p.full_name, d.name as domain_name,
            sc.name as sub_category_name, ra.note
       from roster_assignments ra
       join profiles p on p.id = ra.user_id
       join locations l on l.id = ra.location_id
       left join shift_types st on st.id = ra.shift_type_id
       left join domains d on d.id = ra.domain_id
       left join sub_categories sc on sc.id = ra.sub_category_id
      where ra.version_id = $1 and ra.deleted_at is null
      order by ra.assignment_date, l.name, ra.start_time`,
    [versionId],
  );

  const DAYS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
  return rows.map((r) => ({
    תאריך: r.assignment_date,
    יום: DAYS[new Date(`${r.assignment_date}T12:00:00Z`).getUTCDay()],
    מיקום: r.location_name,
    משמרת: r.shift_name ?? 'שעות מותאמות',
    שעות: `${r.start_time.slice(0, 5)}–${r.end_time.slice(0, 5)}`,
    מטמיע: r.full_name,
    תחום: r.domain_name ?? '',
    'תת-קטגוריה': r.sub_category_name ?? '',
    הערה: r.note ?? '',
  }));
}
