/**
 * הרשאות לפי לשונית.
 *
 * מנהל ההטמעה בוחר לכל אדם רמה לכל לשונית במערכת. רמה אישית מחליפה את
 * ברירת המחדל של התפקיד במשאבים של אותה לשונית — למעלה או למטה — ולכן
 * לא צריך לדעת אילו פעולות מסתתרות מאחוריה.
 *
 * המידע האישי נשמר בכל רמה, גם ב"ללא גישה": מי שאין לו גישה לבונה הסידור
 * עדיין רואה את הלו״ז שלו, ומגיש בקשות משלו.
 *
 * ניהול הרשאות, סיסמאות ותפקידים אינם לשונית: הם נשארים אצל מנהל ההטמעה.
 */

const ALL_LEVELS = ['none', 'view', 'edit', 'manage'];

export const TABS = [
  { id: 'dashboard', label: 'דשבורד', resources: ['dashboard'], levels: ['none', 'view'] },
  { id: 'roster', label: 'בונה סידור', resources: ['roster'], bySite: true },
  { id: 'teamSchedule', label: 'לו״ז צוות', resources: ['teamSchedule'], bySite: true, levels: ['none', 'view'] },
  { id: 'activities', label: 'פעילויות והדרכות', resources: ['activities', 'materials'], bySite: true },
  { id: 'requests', label: 'בקשות, זמינות ואישורים', resources: ['requests', 'availability'], bySite: true },
  { id: 'attendance', label: 'נוכחות', resources: ['attendance'], bySite: true },
  { id: 'training', label: 'הכשרה', resources: ['training'], bySite: true },
  // הודעות שנשלחו לאדם פתוחות לו תמיד, ולכן אין כאן "ללא גישה"
  { id: 'messages', label: 'הודעות וקבוצות', resources: ['updates', 'chat'], levels: ['view', 'edit', 'manage'] },
  { id: 'people', label: 'אנשים', resources: ['users', 'implementers', 'mentors'], bySite: true },
  { id: 'sites', label: 'אתרים', resources: ['sites', 'domains'], bySite: true },
  { id: 'skills', label: 'סקילומטר', resources: ['skills'], bySite: true },
  { id: 'reports', label: 'דוחות', resources: ['reports'], bySite: true },
  { id: 'settings', label: 'הגדרות וחוקים', resources: ['settings', 'rules', 'audit'] },
].map((t) => ({ bySite: false, levels: ALL_LEVELS, ...t }));

const LEVEL_ACTIONS = {
  none: [],
  view: ['view'],
  edit: ['view', 'create', 'edit', 'delete', 'export'],
  manage: ['manage'],
};

export const tabOf = (id) => TABS.find((t) => t.id === id);

/** הרמה שהתפקיד נותן ללשונית כברירת מחדל — לתצוגה בטבלת ההרשאות */
export function roleLevel(tab, entries) {
  const main = tab.resources[0];
  const actions = new Set(
    entries
      .filter((e) => e.source === 'role' && e.effect === 'allow' && e.resource === main && e.scope_type !== 'own_data')
      .map((e) => e.action),
  );
  if (actions.has('manage')) return tab.levels.includes('manage') ? 'manage' : tab.levels.at(-1);
  if (actions.has('edit') || actions.has('create')) return 'edit';
  if (actions.has('view')) return 'view';
  return tab.levels[0];
}

/**
 * מחיל את הרמות האישיות על זכויות התפקיד.
 * @param {Array} entries  זכויות התפקיד והענקות פרטניות
 * @param {Array} levels   שורות user_tab_permissions שבתוקף
 */
export function applyTabLevels(entries, levels) {
  if (!levels?.length) return entries;

  let out = [...entries];
  for (const row of levels) {
    const tab = tabOf(row.tab);
    if (!tab) continue;
    const mine = new Set(tab.resources);

    out = out.filter((e) => {
      if (!mine.has(e.resource) || e.source !== 'role') return true;
      return e.scope_type === 'own_data';
    });

    const scopes = tab.bySite && row.site_ids?.length
      ? row.site_ids.map((id) => ({ scope_type: 'site', scope_id: id }))
      : [{ scope_type: 'global', scope_id: null }];

    for (const resource of tab.resources) {
      for (const action of LEVEL_ACTIONS[row.level] ?? []) {
        for (const scope of scopes) {
          out.push({
            resource, action, effect: 'allow', ...scope,
            source: 'tab', tab: tab.id, valid_to: row.valid_to ?? null, grant_id: null,
          });
        }
      }
    }
  }
  return out;
}
