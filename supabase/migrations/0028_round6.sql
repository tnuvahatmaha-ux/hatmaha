-- =============================================================================
-- 0028 — סבב שיפורים 6
--
-- 1. שעות עבודה בדיעבד: דיווח של המטמיע שמחכה לאישור.
-- 2. פעילות: מיקום במלל חופשי, מרכזית / משלימה, וקישור למרכזית שהשלימו סביבה.
-- 3. הערה כללית לשבוע בסידור, משותפת לכל הגרסאות.
-- 4. פרסום בכל זאת: תיעוד ממה התעלמו.
-- 5. זמינות בלוח המשמרות רק בימי עלייה לאוויר (הגדרה לכל אתר).
-- 6. סיום עבודה של עובד.
-- 7. הרשאות לפי לשונית: צפייה / עריכה / ניהול, ומשאבים חדשים לדשבורד,
--    לנוכחות ולהכשרה.
--
-- המיגרציה מוסיפה בלבד. שום נתון קיים אינו נמחק.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. נוכחות בדיעבד
-- -----------------------------------------------------------------------------
alter table attendance_records add column if not exists status text not null default 'approved';
alter table attendance_records add column if not exists decided_by uuid references profiles(id);
alter table attendance_records add column if not exists decided_at timestamptz;
alter table attendance_records add column if not exists decision_note text;

alter table attendance_records drop constraint if exists attendance_status_valid;
alter table attendance_records add constraint attendance_status_valid
  check (status in ('approved', 'pending', 'rejected'));

alter table attendance_records drop constraint if exists attendance_records_source_check;
alter table attendance_records add constraint attendance_records_source_check
  check (source in ('self', 'manager', 'retro'));

create index if not exists attendance_pending_idx
  on attendance_records (work_date) where status = 'pending' and deleted_at is null;

comment on column attendance_records.status is
  'רק רשומה מאושרת נספרת בשעות. דיווח בדיעבד נכנס כ-pending.';

-- -----------------------------------------------------------------------------
-- 2. פעילויות
-- -----------------------------------------------------------------------------
alter table activities add column if not exists location_text text;
alter table activities add column if not exists day_role text not null default 'primary';
alter table activities add column if not exists parent_activity_id uuid references activities(id) on delete set null;

alter table activities drop constraint if exists activities_day_role_valid;
alter table activities add constraint activities_day_role_valid
  check (day_role in ('primary', 'complementary'));

create index if not exists activities_parent_idx
  on activities (parent_activity_id) where parent_activity_id is not null and deleted_at is null;

comment on column activities.location_text is
  'מיקום במלל חופשי, למשל "מרלוג נתיבות". גובר בתצוגה על המיקום מהרשימה.';

-- -----------------------------------------------------------------------------
-- 3. הערה כללית לשבוע
-- -----------------------------------------------------------------------------
create table if not exists roster_week_notes (
  id uuid primary key default gen_random_uuid(),
  site_id uuid not null references sites(id) on delete cascade,
  week_start date not null,
  note text not null,
  created_at timestamptz not null default now(), created_by uuid references profiles(id),
  updated_at timestamptz not null default now(), updated_by uuid references profiles(id),
  deleted_at timestamptz, deleted_by uuid references profiles(id),
  row_version integer not null default 1,
  constraint roster_week_notes_not_blank check (length(btrim(note)) > 0),
  constraint roster_week_notes_sunday check (extract(dow from week_start) = 0)
);
create unique index if not exists roster_week_notes_week_idx
  on roster_week_notes (site_id, week_start) where deleted_at is null;
alter table roster_week_notes enable row level security;
select app.attach_managed('roster_week_notes');
revoke all on roster_week_notes from anon, authenticated;

-- -----------------------------------------------------------------------------
-- 4. פרסום בכל זאת
-- -----------------------------------------------------------------------------
alter table roster_versions add column if not exists publish_overrides jsonb;
comment on column roster_versions.publish_overrides is
  'ההתראות והחריגות שמהן התעלמו בפרסום. NULL = פורסם בלי התעלמות.';

-- -----------------------------------------------------------------------------
-- 5. זמינות רק בימי עלייה לאוויר
-- -----------------------------------------------------------------------------
alter table sites add column if not exists availability_golive_only boolean not null default true;
comment on column sites.availability_golive_only is
  'ימי הכשרה נעולים בלוח הזמינות. בקשת חופשה או אילוץ עדיין אפשרית בהם.';

-- -----------------------------------------------------------------------------
-- 6. סיום עבודה
-- -----------------------------------------------------------------------------
alter table profiles add column if not exists left_on date;
alter table profiles add column if not exists left_reason text;
comment on column profiles.left_on is 'יום העבודה האחרון. אחריו העובד יורד מהרשימות ומהשיבוץ.';

-- -----------------------------------------------------------------------------
-- 7. הרשאות לפי לשונית
-- -----------------------------------------------------------------------------
create table if not exists user_tab_permissions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles(id) on delete cascade,
  tab text not null,
  level text not null check (level in ('none', 'view', 'edit', 'manage')),
  -- ריק = כל האתרים
  site_ids uuid[] not null default '{}',
  valid_to timestamptz,
  reason text,
  created_at timestamptz not null default now(), created_by uuid references profiles(id),
  updated_at timestamptz not null default now(), updated_by uuid references profiles(id),
  deleted_at timestamptz, deleted_by uuid references profiles(id),
  row_version integer not null default 1
);
create unique index if not exists user_tab_permissions_tab_idx
  on user_tab_permissions (user_id, tab) where deleted_at is null;
alter table user_tab_permissions enable row level security;
select app.attach_managed('user_tab_permissions');
revoke all on user_tab_permissions from anon, authenticated;

comment on table user_tab_permissions is
  'רמה אישית ללשונית. מחליפה את ברירת המחדל של התפקיד במשאבים של אותה לשונית.';

-- הסיבה הפכה לרשות
alter table permission_grants drop constraint if exists grant_reason_required;

insert into permissions (code, resource, action, name_he, display_order, is_active)
select r.code || '.' || a.code, r.code, a.code, r.name_he || ' / ' || a.name_he, r.ord * 10 + a.ord,
       not (r.code = 'dashboard' and a.code not in ('view', 'manage'))
  from (values ('dashboard', 'דשבורד', 200), ('attendance', 'נוכחות', 210), ('training', 'הכשרה', 220))
         as r(code, name_he, ord)
 cross join (values
        ('view'::perm_action, 'צפייה', 1), ('create'::perm_action, 'יצירה', 2),
        ('edit'::perm_action, 'עריכה', 3), ('delete'::perm_action, 'מחיקה', 4),
        ('approve'::perm_action, 'אישור', 5), ('publish'::perm_action, 'פרסום', 6),
        ('export'::perm_action, 'ייצוא', 7), ('manage'::perm_action, 'ניהול', 8)
       ) as a(code, name_he, ord)
on conflict (code) do nothing;

-- ברירות המחדל זהות למה שכל תפקיד ראה עד היום
insert into role_permissions (role, permission_id, effect, scope_type)
select rp.role, p.id, 'allow', rp.scope::scope_type
  from (values
        ('manager'::base_role, 'dashboard', 'manage', 'global'),
        ('manager', 'attendance', 'manage', 'global'),
        ('manager', 'training', 'manage', 'global'),

        ('mentor', 'attendance', 'view', 'own_data'),
        ('mentor', 'attendance', 'create', 'own_data'),
        ('mentor', 'attendance', 'view', 'assigned_users'),
        ('mentor', 'attendance', 'edit', 'assigned_users'),
        ('mentor', 'attendance', 'approve', 'assigned_users'),
        ('mentor', 'training', 'view', 'assigned_users'),
        ('mentor', 'training', 'create', 'assigned_users'),
        ('mentor', 'training', 'edit', 'assigned_users'),

        -- למוביל הייתה צפייה בסידור האתר בלבד, ולכן הלו״ז האישי שלו נחסם
        ('lead', 'roster', 'view', 'own_data'),
        ('lead', 'attendance', 'view', 'own_data'),
        ('lead', 'attendance', 'create', 'own_data'),
        ('lead', 'training', 'view', 'own_data'),
        ('lead', 'training', 'create', 'own_data'),

        ('implementer', 'attendance', 'view', 'own_data'),
        ('implementer', 'attendance', 'create', 'own_data'),
        ('implementer', 'training', 'view', 'own_data'),
        ('implementer', 'training', 'create', 'own_data')
       ) as rp(role, resource, action, scope)
  join permissions p on p.resource = rp.resource and p.action = rp.action::perm_action
on conflict do nothing;

-- -----------------------------------------------------------------------------
-- הלו״ז הצוותי: מיקום חופשי בפעילויות, וסוג המשמרת לתצוגת ימים × משמרות.
-- עמודות חדשות נוספות בסוף, כך שהשאילתות הקיימות אינן מושפעות.
-- -----------------------------------------------------------------------------
create or replace view v_team_schedule as
  select
    ra.site_id,
    ra.assignment_date              as entry_date,
    ra.user_id,
    p.full_name                     as person_name,
    'shift'                         as kind,
    coalesce(st.name, 'משמרת')      as activity_name,
    l.name                          as location_name,
    ra.starts_at,
    ra.ends_at,
    ra.domain_id,
    d.name                          as domain_name,
    'משובץ'                         as status_he,
    coalesce(st.category, app.shift_category_for((ra.starts_at at time zone 'Asia/Jerusalem')::time))::text
                                    as shift_category
  from roster_assignments ra
  join roster_versions rv on rv.id = ra.version_id
  join profiles p on p.id = ra.user_id
  join locations l on l.id = ra.location_id
  left join shift_types st on st.id = ra.shift_type_id
  left join domains d on d.id = ra.domain_id
  where rv.status = 'published'
    and rv.deleted_at is null
    and ra.deleted_at is null
    and p.deleted_at is null

  union all

  select
    a.site_id,
    a.activity_date,
    ap.user_id,
    p.full_name,
    'activity',
    coalesce(nullif(btrim(a.title), ''), at.name_he),
    coalesce(nullif(btrim(a.location_text), ''), l.name),
    a.starts_at,
    a.ends_at,
    a.domain_id,
    d.name,
    case a.status
      when 'completed' then 'הושלם'
      when 'scheduled' then 'מתוכנן'
      else 'מתוכנן'
    end,
    app.shift_category_for((a.starts_at at time zone 'Asia/Jerusalem')::time)::text
  from activities a
  join activity_participants ap on ap.activity_id = a.id
  join profiles p on p.id = ap.user_id
  join activity_types at on at.id = a.activity_type_id
  left join locations l on l.id = a.location_id
  left join domains d on d.id = a.domain_id
  where a.visibility = 'participants'
    and a.status in ('scheduled', 'completed')
    and a.deleted_at is null
    and p.deleted_at is null;

revoke all on v_team_schedule from anon, authenticated;

-- תצוגת "תחומים × ימים ומשמרות" צריכה את התחום של כל שיבוץ
update app_settings set value = value || '["domain"]'::jsonb
 where key = 'team_schedule_fields' and jsonb_typeof(value) = 'array' and not value ? 'domain';
