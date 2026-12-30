/**
 * המסכים, לפי קבוצות. show מקבל את ההרשאות האפקטיביות, ולכן מי שקיבל
 * גישה ללשונית רואה אותה גם אם זה לא ברירת המחדל של התפקיד שלו.
 *
 * זו נוחות: השרת בודק כל בקשה, והנתיב מוגן גם אם מקלידים אותו ישירות.
 */
export const NAV = [
  { group: 'שלי', to: '/', label: 'בית', end: true, tab: 1 },
  { group: 'שלי', to: '/schedule', label: 'הלו״ז שלי', icon: '/my-schedule', tab: 2, show: (p) => p.submitsAvailability },
  { group: 'שלי', to: '/requests', label: 'בקשות וזמינות', tab: 3, show: (p) => p.submitsAvailability && p.can('requests', 'create') },
  { group: 'שלי', to: '/messages', label: 'הודעות', badge: 'messages', tab: 4 },

  { group: 'תכנון', to: '/roster', label: 'בונה סידור', keywords: 'שיבוץ משמרות פרסום', tab: 2, wide: true, show: (p) => p.can('roster', 'edit') || p.isWide('roster', 'view') },
  { group: 'תכנון', to: '/team-schedule', label: 'לו״ז צוות', wide: true, show: (p) => p.can('teamSchedule', 'view') },
  { group: 'תכנון', to: '/activities', label: 'פעילויות והדרכות', wide: true, show: (p) => p.can('activities', 'view') },
  { group: 'תכנון', to: '/approvals', label: 'אישורים', keywords: 'בקשות חריגות זמינות', tab: 3, show: (p) => p.can('requests', 'approve') },
  { group: 'תכנון', to: '/attendance', label: 'נוכחות', keywords: 'שעות כניסה יציאה', show: (p) => p.can('attendance', 'view') },

  { group: 'אנשים וידע', to: '/implementers', label: 'אנשים', keywords: 'מטמיעים מדריכים', show: (p) => p.can('users', 'create') || p.isWide('users', 'view') },
  { group: 'אנשים וידע', to: '/my-team', label: 'הצוות שלי', show: (p) => p.role === 'mentor' && p.can('implementers', 'view') },
  { group: 'אנשים וידע', to: '/training', label: 'הכשרה', wide: true, show: (p) => p.reachesOthers('training', 'view') },
  { group: 'אנשים וידע', to: '/skills', label: 'סקילומטר', wide: true, show: (p) => p.can('skills', 'view') },

  { group: 'ניהול', to: '/dashboard', label: 'דשבורד', show: (p) => p.can('dashboard', 'view') },
  { group: 'ניהול', to: '/reports', label: 'דוחות', keywords: 'גרפים ייצוא', show: (p) => p.isWide('reports', 'view') },
  { group: 'ניהול', to: '/sites', label: 'אתרים', keywords: 'מיקומים משמרות', show: (p) => p.can('sites', 'edit') || p.isWide('sites', 'view') },
  { group: 'ניהול', to: '/settings', label: 'הגדרות', keywords: 'הרשאות חוקים', show: (p) => p.can('settings', 'view') },
];

/** מסכים שמגיעים אליהם מהסרגל העליון ומהחיפוש, ולא מהתפריט */
export const EXTRA = [
  { to: '/notifications', label: 'התראות' },
  { to: '/profile', label: 'פרופיל' },
];

export const visibleNav = (permissions) => NAV.filter((item) => !item.show || item.show(permissions));
export const navOf = (pathname) =>
  [...NAV, ...EXTRA].find((i) => (i.to === '/' ? pathname === '/' : pathname.startsWith(i.to)));
