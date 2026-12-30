import { dayName, fmtClock } from '../../lib/format.js';

/** חישובי הלוח: מי פנוי, מי חסום, ואילו משמרות פעילות ביום. בלי תצוגה. */

export const PHASE_NAMES = { training: 'הכשרה', golive: 'עלייה לאוויר', support: 'ליווי' };
export const CATEGORY_NAMES = { morning: 'בוקר', afternoon: 'ערב', night: 'לילה' };
const AVAIL_RANK = { can: 0, prefer_not: 1, cannot: 2 };

/**
 * טווח שעות מקומי ליום מסוים; סיום שאינו אחרי ההתחלה נמשך ליום שלמחרת.
 * חישוב גס לצורך הסימון בלבד — השרת, עם אזור הזמן של האתר, הוא הקובע.
 */
export function localRange(date, startTime, endTime) {
  const start = new Date(`${date}T${fmtClock(startTime)}`);
  let end = new Date(`${date}T${fmtClock(endTime)}`);
  if (end <= start) end = new Date(end.getTime() + 86_400_000);
  return { start, end };
}

/** חפיפה בטווח חצי פתוח: משמרות צמודות אינן חופפות */
export const overlaps = (a, b) => a.start < b.end && b.start < a.end;

export const hoursText = (start, end) => {
  const [from, to] = [fmtClock(start), fmtClock(end)];
  return from === '00:00' && (to >= '23:59' || to === '00:00') ? 'כל היום' : `${from}–${to}`;
};

/** צבע המשמרת: הקטגוריה שהוגדרה, ובלעדיה לפי שעת ההתחלה */
export function shiftTone(shift) {
  if (shift.category) return shift.category;
  const hour = Number(fmtClock(shift.start_time).slice(0, 2));
  return hour >= 20 || hour < 5 ? 'night' : hour >= 13 ? 'afternoon' : 'morning';
}

/**
 * המשמרות של מיקום ביום נתון, לפי שלב האתר. משמרת שכבר שובצו בה נשארת
 * גלויה גם אם השלב השתנה, כדי ששיבוץ לא "ייעלם".
 */
export function shiftsOn(board, location, date) {
  const phase = board.phases?.[date];
  const locationOn = !phase || !location.periods || location.periods.includes(phase);
  return board.shiftTypes.filter((s) => s.location_id === location.id && (
    (locationOn && (!phase || !s.period || s.period === phase))
    || board.assignments.some((a) => a.shift_type_id === s.id && a.assignment_date === date)));
}

/** השעות של המשמרת ביום הזה, כולל שינוי נקודתי */
export function cellHours(board, shift, date) {
  const override = (board.overrides ?? []).find((o) => o.shift_type_id === shift.id && o.override_date === date);
  return { override, start: override?.start_time ?? shift.start_time, end: override?.end_time ?? shift.end_time };
}

/**
 * הסימונים של אדם למשמרת ביום — מה שהמשבץ צריך לראות לפני שהוא משבץ.
 * severity: blocking / warning / info / ok
 */
export function flagsFor(board, userId, { location, shift, date }) {
  const { start, end } = cellHours(board, shift, date);
  const range = localRange(date, start, end);
  const flags = [];

  const busy = board.assignments.find((a) => a.user_id === userId
    && !(a.shift_type_id === shift.id && a.assignment_date === date)
    && overlaps(localRange(a.assignment_date, a.start_time, a.end_time), range));
  if (busy) {
    const where = board.locations.find((l) => l.id === busy.location_id)?.name;
    flags.push({ severity: 'blocking', label: `כבר משובץ${where ? ` ב${where}` : ''}` });
  }

  const person = board.people.find((p) => p.id === userId);
  if (person?.left_on && date > person.left_on) flags.push({ severity: 'blocking', label: 'סיים לעבוד' });

  // סבב שבועי: במיקום שעובד שבוע־שבוע, המטמיע משובץ רק בסוג המשמרת שלו השבוע
  const rotation = board.rotations?.[userId]?.locations.find((l) => l.locationId === location.id);
  if (rotation && shift.category && rotation.category !== shift.category) {
    flags.push({ severity: 'warning', label: `השבוע בסבב ${CATEGORY_NAMES[rotation.category]}` });
  }

  for (const c of board.constraints) {
    if (c.user_id !== userId || !overlaps({ start: new Date(c.starts_at), end: new Date(c.ends_at) }, range)) continue;
    flags.push(c.status === 'approved'
      ? { severity: 'blocking', label: c.type_name }
      : { severity: 'warning', label: `${c.type_name} (ממתין)` });
  }

  // הערך המחמיר מבין חלונות הזמינות שחופפים למשמרת
  let worst = null;
  for (const cell of board.availability) {
    if (cell.user_id !== userId || !overlaps(localRange(cell.cell_date, cell.start_time, cell.end_time), range)) continue;
    if (!worst || AVAIL_RANK[cell.value] > AVAIL_RANK[worst.value]) worst = cell;
  }
  if (worst?.value === 'cannot') {
    const waiting = worst.status === 'pending_approval';
    flags.push({ severity: waiting ? 'warning' : 'blocking', label: waiting ? 'לא יכול (ממתין)' : 'לא יכול' });
  } else if (worst?.value === 'prefer_not') {
    flags.push({ severity: 'warning', label: 'מעדיף שלא' });
  } else if (!flags.length) {
    // הוגשה הצהרה ואין חלון חופף: "יכול" הוא ברירת המחדל ואינו נשמר
    flags.push(board.declarations?.some((d) => d.user_id === userId)
      ? { severity: 'ok', label: 'זמין' }
      : { severity: 'info', label: 'לא הגיש זמינות' });
  }
  return flags;
}

export const isIssue = (f) => f.severity === 'blocking' || f.severity === 'warning';
export const worstOf = (flags) =>
  ['blocking', 'warning', 'info', 'ok'].find((s) => flags.some((f) => f.severity === s)) ?? 'ok';

/** מה מונע עבודה ביום: אילוצים, וחלונות זמינות שסומנו "לא יכול" או "מעדיף שלא" */
export function absencesOn(board, date) {
  const names = new Map(board.people.map((p) => [p.id, p.full_name]));
  const out = board.constraints
    .filter((c) => c.constraint_date === date && names.has(c.user_id))
    .map((c) => ({
      key: `c-${c.id}`, userId: c.user_id, name: names.get(c.user_id), label: c.type_name,
      hours: hoursText(c.start_time, c.end_time), pending: c.status !== 'approved', soft: false,
    }));

  const byUser = new Map();
  for (const cell of board.availability) {
    if (cell.cell_date !== date || cell.value === 'can' || !names.has(cell.user_id)) continue;
    const key = `${cell.user_id}-${cell.value}`;
    if (!byUser.has(key)) byUser.set(key, []);
    byUser.get(key).push(cell);
  }
  for (const [key, cells] of byUser) {
    const [first] = cells;
    out.push({
      key: `a-${key}`, userId: first.user_id, name: names.get(first.user_id),
      label: first.value === 'cannot' ? 'לא יכול' : 'מעדיף שלא',
      hours: cells.map((c) => hoursText(c.start_time, c.end_time)).join(', '),
      pending: first.status === 'pending_approval', soft: first.value === 'prefer_not',
    });
  }
  return out.sort((a, b) => a.soft - b.soft || a.name.localeCompare(b.name, 'he'));
}

export const undecided = (d) => ['ok', 'pending_approval'].includes(d.status);

/** כל מה שהמשתמש הזה יכול להכריע בו השבוע */
export function waitingFor(board) {
  const names = new Set(board.people.map((p) => p.id));
  return {
    constraints: board.constraints.filter((c) => names.has(c.user_id) && c.status === 'submitted' && c.canDecide),
    declarations: (board.declarations ?? []).filter((d) => names.has(d.user_id) && undecided(d) && d.canDecide),
  };
}

export const cellLabel = (location, shift, date) => `${location.name}, ${dayName(date)}, ${shift.name}`;
