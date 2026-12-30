import { query } from '../lib/db.js';
import { decide } from './engine.js';

/**
 * תרגום ההרשאות לטווח של שאילתה.
 *
 * עד עכשיו השירותים שאלו "האם זה מנהל?" כדי להחליט מה לסנן, ולכן הרשאה
 * שהוענקה למישהו אחר עברה את שומר הסף ואז נתקעה בסינון. כאן השאלה היא
 * על ההרשאה עצמה, וכל שירות מסנן לפי אותה תשובה.
 */

const entriesFor = (principal, resource, action) =>
  (principal?.entries ?? []).filter(
    (e) => e.resource === resource && (e.action === action || e.action === 'manage'),
  );

const isGrantedSite = (e) => e.scope_type === 'site' && !!e.scope_id && e.source !== 'role';

/** האם ההרשאה פרוסה על כל המערכת */
export function isGlobal(principal, resource, action = 'view') {
  const entries = entriesFor(principal, resource, action);
  if (entries.some((e) => e.effect === 'deny' && e.scope_type === 'global')) return false;
  return entries.some((e) => e.effect === 'allow' && e.scope_type === 'global');
}

/** האתרים שההרשאה הוענקה בהם במפורש (רמה אישית או הענקה), בלי שיוכים */
export function grantedSites(principal, resource, action = 'view') {
  return [...new Set(
    entriesFor(principal, resource, action)
      .filter((e) => e.effect === 'allow' && isGrantedSite(e))
      .map((e) => e.scope_id),
  )];
}

/**
 * האתרים שבהם ההרשאה חלה. null = כל האתרים.
 * כשהוגדרה רמה אישית ללשונית היא קובעת לבדה; אחרת — האתרים של המשתמש,
 * בתוספת אתרים שהוענקו לו במפורש.
 */
export function siteReach(principal, resource, action = 'view') {
  if (isGlobal(principal, resource, action)) return null;
  const explicit = grantedSites(principal, resource, action);
  if (principal.entries.some((e) => e.resource === resource && e.source === 'tab')) return explicit;
  return [...new Set([...(principal.scopes?.siteIds ?? []), ...explicit])];
}

/**
 * הרשאה "רחבה": מעבר לאנשים שמשויכים אליי — כל המערכת, או אתרים שהוענקו
 * במפורש. זה מה שמבדיל בין מי שמנהל תחום לבין מי שרואה את עצמו או את הצוות שלו.
 */
export function isWide(principal, resource, action = 'view') {
  return isGlobal(principal, resource, action) || grantedSites(principal, resource, action).length > 0;
}

/**
 * רוב הנתיבים שואלים על אדם ולא על אתר, והרשאה לאתר לא הייתה תופסת בהם.
 * כאן ההקשר מקבל גם את האתרים של האדם — רק כשיש הרשאת אתר שצריכה אותם.
 */
export async function withTargetSites(principal, resource, action, ctx = {}) {
  const target = ctx.targetUserId ?? ctx.userId ?? ctx.ownerId;
  if (!target || ctx.siteId || ctx.siteIds) return ctx;
  if (!entriesFor(principal, resource, action).some(isGrantedSite)) return ctx;
  const [row] = await query('select app.user_site_ids($1) as ids', [target]);
  return { ...ctx, siteIds: row?.ids ?? [] };
}

/** decide עם האתרים של האדם — לבדיקות שנעשות בתוך handler */
export async function decideFor(principal, resource, action, ctx) {
  return decide(principal, resource, action, await withTargetSites(principal, resource, action, ctx));
}

/** כמו decide, אבל רק מכוח הרשאה רחבה ולא מכוח שיוך אישי */
export async function allowsWide(principal, resource, action, ctx) {
  if (!isWide(principal, resource, action)) return false;
  const wide = {
    ...principal,
    entries: principal.entries.filter((e) => e.effect === 'deny' || e.scope_type === 'global' || isGrantedSite(e)),
  };
  return (await decideFor(wide, resource, action, ctx)).allowed;
}

/** האנשים שבטווח: null = כולם; siteIds — אתרים שכל אנשיהם בטווח */
export function peopleReach(principal, resource, action = 'view') {
  if (isGlobal(principal, resource, action)) return null;
  const team = entriesFor(principal, resource, action)
    .some((e) => e.effect === 'allow' && e.scope_type === 'assigned_users');
  return {
    userIds: [principal.userId, ...(team ? principal.scopes?.assignedUserIds ?? [] : [])],
    siteIds: grantedSites(principal, resource, action),
  };
}

/** תנאי SQL על עמודת אדם, לפי peopleReach. מוסיף את הפרמטרים ל-params */
export function peopleFilter(reach, column, params) {
  if (reach === null) return 'true';
  params.push(reach.userIds, reach.siteIds);
  const s = params.length;
  return `(${column} = any($${s - 1}::uuid[]) or exists (
            select 1 from site_assignments reach_sa
             where reach_sa.user_id = ${column} and reach_sa.site_id = any($${s}::uuid[])
               and reach_sa.deleted_at is null and reach_sa.span @> current_date))`;
}

/** האנשים שבטווח כרשימת מזהים. null = כולם */
export async function reachIds(principal, resource, action = 'view') {
  const reach = peopleReach(principal, resource, action);
  if (reach === null) return null;
  if (!reach.siteIds.length) return reach.userIds;
  const rows = await query(
    `select distinct user_id from site_assignments
      where site_id = any($1::uuid[]) and deleted_at is null and span @> current_date`,
    [reach.siteIds],
  );
  return [...new Set([...reach.userIds, ...rows.map((r) => r.user_id)])];
}

const OPERATIONAL = new Set([
  'roster', 'teamSchedule', 'activities', 'requests', 'availability', 'attendance',
  'training', 'users', 'implementers', 'mentors', 'sites', 'skills', 'reports',
]);

/**
 * האתרים שבהם ניתנה לאדם גישה אישית למסך כלשהו. null = כל האתרים.
 * מי שקיבל את "בונה סידור" באתר חייב לראות את האתר ואת אנשיו בבוררים,
 * גם בלי הרשאה למסכי האתרים והאנשים עצמם.
 */
export function operationalSites(principal) {
  const extra = principal.entries.filter((e) => e.source !== 'role' && e.effect === 'allow' && OPERATIONAL.has(e.resource));
  if (extra.some((e) => e.scope_type === 'global')) return null;
  return [...new Set(extra.filter(isGrantedSite).map((e) => e.scope_id))];
}
