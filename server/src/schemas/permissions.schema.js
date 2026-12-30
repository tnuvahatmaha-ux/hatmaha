import { z } from 'zod';
import { TABS } from '../permissions/tabs.js';

export const uuid = z.string().uuid('מזהה אינו תקין');
export const scopeType = z.enum([
  'global', 'site', 'domain', 'sub_category', 'assigned_users', 'own_data',
]);
export const effect = z.enum(['allow', 'deny']);

export const grantBody = z
  .object({
    userId: uuid,
    permissionCode: z.string().min(3, 'יש לבחור הרשאה'),
    effect,
    scopeType,
    scopeId: uuid.nullish(),
    validFrom: z.string().datetime().nullish(),
    validTo: z.string().datetime().nullish(),
    reason: z.string().trim().max(500).nullish(),
  })
  // אותה בדיקה שקיימת כ-CHECK במסד. כאן היא מחזירה שם שדה, ולכן הלקוח
  // יכול לסמן את השדה הנכון במקום להציג הודעה כללית.
  .refine((v) => !['site', 'domain', 'sub_category'].includes(v.scopeType) || !!v.scopeId, {
    message: 'ה-Scope שנבחר מחייב בחירת ישות',
    path: ['scopeId'],
  });

/** רמה אישית לכל לשונית. level: null = חזרה לברירת המחדל של התפקיד */
export const tabLevelsBody = z.object({
  levels: z.array(z.object({
    tab: z.enum(TABS.map((t) => t.id)),
    level: z.enum(['none', 'view', 'edit', 'manage']).nullable(),
    siteIds: z.array(uuid).max(50).default([]),
    validTo: z.string().datetime().nullish(),
  }).refine((v) => v.level === null || TABS.find((t) => t.id === v.tab)?.levels.includes(v.level), {
    message: 'הרמה אינה קיימת בלשונית הזו', path: ['level'],
  })).max(TABS.length),
  reason: z.string().trim().max(500).nullish(),
});

export const previewBody = z.object({
  userId: uuid,
  draftGrants: z
    .array(
      z.object({
        permissionCode: z.string().min(3),
        effect,
        scopeType,
        scopeId: uuid.nullish(),
        validTo: z.string().datetime().nullish(),
      }),
    )
    .max(20)
    .default([]),
});

export const revokeBody = z.object({
  reason: z.string().trim().max(500).optional(),
});
