import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useApi, useAction } from '../../lib/useApi.js';
import { post, put, del, newIdempotencyKey } from '../../lib/api.js';
import { useToast } from '../../context/ToastContext.jsx';
import { Panel, StateView, Tag, Notice, Field, Empty } from '../../components/ui/index.jsx';
import { fmtDateTime, fmtDateFull, ROLE_NAMES, SCOPE_NAMES } from '../../lib/format.js';

const ACTIONS = ['view', 'create', 'edit', 'delete', 'approve', 'publish', 'export', 'manage'];
const ACTION_LABELS = {
  view: 'צפייה', create: 'יצירה', edit: 'עריכה', delete: 'מחיקה',
  approve: 'אישור', publish: 'פרסום', export: 'ייצוא', manage: 'ניהול',
};

const LEVELS = { none: 'ללא גישה', view: 'צפייה', edit: 'עריכה', manage: 'ניהול' };

/**
 * מסך ההרשאות.
 *
 * טבלה אחת: שורה לכל לשונית במערכת, ורמה לכל שורה. מה שלא נבחר נשאר לפי
 * התפקיד. ההרשאות הנקודתיות (פעולה בודדת, שלילה, תחום) נשארו למטה, למקרים
 * שהרמות לא מכסות.
 */
export default function PermissionsTab() {
  const [params, setParams] = useSearchParams();
  const [advanced, setAdvanced] = useState(false);
  const userId = params.get('user') ?? '';
  const users = useApi('/api/users', { status: 'active', limit: 500 });
  const people = users.data?.users ?? [];
  const selectedUser = people.find((u) => u.id === userId);

  return (
    <>
      <div className="toolbar">
        <select value={userId} onChange={(e) => setParams({ tab: 'permissions', ...(e.target.value && { user: e.target.value }) })} aria-label="בחירת משתמש" style={{ minWidth: 260 }}>
          <option value="">בחירת אדם</option>
          {['mentor', 'lead', 'implementer', 'manager'].map((role) => (
            <optgroup key={role} label={ROLE_NAMES[role]}>
              {people.filter((u) => u.base_role === role).map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}
            </optgroup>
          ))}
        </select>
      </div>
      {userId ? (
        <>
          <TabLevels key={userId} userId={userId} />
          <details className="advanced" onToggle={(e) => setAdvanced(e.currentTarget.open)}>
            <summary>הרשאות נקודתיות ומה האדם יכול לעשות בפועל</summary>
            {advanced && <Grants key={userId} userId={userId} selectedUser={selectedUser} />}
          </details>
        </>
      ) : (
        <Panel><Empty icon="🔑" title="בחירת אדם תציג כאן את ההרשאות שלו" text="לכל לשונית אפשר לקבוע אם האדם רואה, עורך או מנהל אותה." /></Panel>
      )}
    </>
  );
}

function TabLevels({ userId }) {
  const toast = useToast();
  const query = useApi(`/api/permissions/users/${userId}/tabs`);
  const sites = useApi('/api/sites');
  const [draft, setDraft] = useState({});
  const [reason, setReason] = useState('');
  const { user, tabs = [], editable } = query.data ?? {};

  const valueOf = (t) => draft[t.id] ?? { level: t.expired ? null : t.level, siteIds: t.siteIds, validTo: t.validTo?.slice(0, 10) ?? '' };
  const change = (t, patch) => setDraft((d) => ({ ...d, [t.id]: { ...valueOf(t), ...d[t.id], ...patch } }));
  const changed = Object.keys(draft).length;

  const save = useAction(
    async () => {
      const levels = Object.entries(draft).map(([tab, d]) => ({
        tab,
        level: d.level,
        siteIds: d.level && d.level !== 'none' ? d.siteIds : [],
        validTo: d.level && d.validTo ? new Date(`${d.validTo}T23:59:59`).toISOString() : null,
      }));
      const data = await put(`/api/permissions/users/${userId}/tabs`, { levels, reason: reason.trim() || null });
      query.setData(data);
      setDraft({});
      setReason('');
      toast.success('ההרשאות נשמרו ונכנסו לתוקף');
    },
    { onError: (err) => toast.error(err) },
  );

  return (
    <StateView loading={query.first} skeleton error={query.error} onRetry={query.reload}>
      {user && !editable && <Notice icon="ℹ">למנהל הטמעה יש גישה מלאה לכל המערכת. כדי לצמצם אותה צריך לשנות לו תפקיד במסך ״אנשים״.</Notice>}
      {user && editable && (
        <Panel
          title={user.full_name}
          subtitle={`${ROLE_NAMES[user.base_role]}. רקע אפור מסמן את הרמה של התפקיד. גם כשהיא ״ללא גישה״, האדם רואה את הבקשות, הנוכחות וההכשרה של עצמו`}
          flush
        >
          <div className="table-wrap">
            <table className="table table-cards level-table">
              <thead><tr><th>לשונית</th><th>רמה</th><th>אתרים</th><th>בתוקף עד</th><th /></tr></thead>
              <tbody>
                {tabs.map((t) => {
                  const v = valueOf(t);
                  const active = v.level && v.level !== 'none';
                  return (
                    <tr key={t.id}>
                      <td data-label="לשונית" className="bold">{t.label}{draft[t.id] && <> <Tag tone="accent">לא נשמר</Tag></>}</td>
                      <td data-label="רמה">
                        <div className="levels" role="group" aria-label={`רמה: ${t.label}`}>
                          {Object.entries(LEVELS).map(([level, label]) => (
                            <button key={level} type="button" aria-pressed={v.level === level} disabled={!t.levels.includes(level)}
                              className={!v.level && t.roleLevel === level ? 'is-role' : undefined}
                              title={t.roleLevel === level ? 'ברירת המחדל של התפקיד' : undefined}
                              onClick={() => change(t, { level })}>{label}</button>
                          ))}
                        </div>
                      </td>
                      <td data-label="אתרים">
                        {t.bySite && active ? (
                          <SiteChoice sites={sites.data?.sites ?? []} value={v.siteIds} onChange={(siteIds) => change(t, { siteIds })} />
                        ) : <span className="muted">{v.level ? '—' : 'לפי התפקיד'}</span>}
                      </td>
                      <td data-label="בתוקף עד">
                        {v.level ? <input type="date" value={v.validTo} onChange={(e) => change(t, { validTo: e.target.value })} aria-label={`בתוקף עד: ${t.label}`} style={{ width: 'auto' }} />
                          : <span className="muted">{t.expired ? 'פג תוקף' : '—'}</span>}
                      </td>
                      <td>{v.level && <button type="button" className="btn btn-sm btn-ghost" onClick={() => change(t, { level: null, siteIds: [], validTo: '' })}>לפי התפקיד</button>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {changed > 0 && (
            <div className="select-bar">
              <strong>{changed === 1 ? 'שינוי אחד לא נשמר' : `${changed} שינויים לא נשמרו`}</strong>
              <input type="text" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="סיבה (לא חובה)" aria-label="סיבה" maxLength={500} style={{ maxWidth: 260 }} />
              <button type="button" className="btn btn-sm btn-primary" onClick={() => save.run()} disabled={save.busy}>{save.busy ? 'שומר…' : 'שמירה'}</button>
              <button type="button" className="btn btn-sm" onClick={() => setDraft({})}>ביטול</button>
            </div>
          )}
        </Panel>
      )}
    </StateView>
  );
}

/** כל האתרים, או אתרים מסוימים */
function SiteChoice({ sites, value, onChange }) {
  const names = value.map((id) => sites.find((s) => s.id === id)?.name).filter(Boolean);
  return (
    <details className="pick-list">
      <summary>{names.length ? names.join(', ') : 'כל האתרים'}</summary>
      <div>
        <label className="check small"><input type="checkbox" checked={!value.length} onChange={() => onChange([])} /> <span>כל האתרים</span></label>
        {sites.map((s) => (
          <label key={s.id} className="check small">
            <input type="checkbox" checked={value.includes(s.id)} onChange={() => onChange(value.includes(s.id) ? value.filter((x) => x !== s.id) : [...value, s.id])} />
            <span>{s.name}</span>
          </label>
        ))}
      </div>
    </details>
  );
}

function Grants({ userId, selectedUser }) {
  const toast = useToast();
  const catalog = useApi('/api/permissions/catalog');
  const sites = useApi('/api/sites');
  const domains = useApi('/api/settings/domains');

  const effective = useApi(userId ? `/api/permissions/effective/${userId}` : null);
  const grants = useApi(userId ? '/api/permissions/grants' : null, { userId });

  const [draft, setDraft] = useState({
    resource: 'roster',
    action: 'edit',
    effect: 'allow',
    scopeType: 'site',
    scopeId: '',
    validTo: '',
    reason: '',
  });
  const [preview, setPreview] = useState(null);

  const draftGrant = useMemo(
    () => ({
      permissionCode: `${draft.resource}.${draft.action}`,
      effect: draft.effect,
      scopeType: draft.scopeType,
      scopeId: ['site', 'domain', 'sub_category'].includes(draft.scopeType) ? draft.scopeId || null : null,
      validTo: draft.validTo ? new Date(`${draft.validTo}T23:59:59`).toISOString() : null,
    }),
    [draft],
  );

  const runPreview = useAction(
    async () => {
      const result = await post('/api/permissions/preview', { userId, draftGrants: [draftGrant] });
      setPreview(result);
      return result;
    },
    { onError: (err) => toast.error(err) },
  );

  const save = useAction(
    async () => {
      await post(
        '/api/permissions/grants',
        { userId, ...draftGrant, reason: draft.reason || null },
        { idempotencyKey: newIdempotencyKey() },
      );
      toast.success('ההרשאה נשמרה ונכנסה לתוקף מיד');
      setPreview(null);
      setDraft({ ...draft, reason: '' });
      effective.reload();
      grants.reload();
    },
    { onError: (err) => toast.error(err) },
  );

  const revoke = useAction(
    async (grantId) => {
      await del(`/api/permissions/grants/${grantId}`, { body: { reason: 'בוטל מהממשק' } });
      toast.success('ההרשאה בוטלה');
      effective.reload();
      grants.reload();
    },
    { onError: (err) => toast.error(err) },
  );

  // התצוגה המקדימה מתאפסת בכל שינוי בטיוטה — אחרת היא מציגה מצב ישן
  useEffect(() => setPreview(null), [draftGrant, userId]);

  const isExtension = preview?.isExtension ?? false;
  const matrix = preview?.matrix ?? effective.data?.matrix;

  const scopeOptions = () => {
    switch (draft.scopeType) {
      case 'site': return (sites.data?.sites ?? []).map((s) => ({ id: s.id, name: s.name }));
      case 'domain': return (domains.data?.domains ?? []).map((d) => ({ id: d.id, name: d.name }));
      case 'sub_category':
        return (domains.data?.domains ?? []).flatMap((d) =>
          d.subCategories.map((sc) => ({ id: sc.id, name: `${sc.name} (${d.name})` })),
        );
      default: return [];
    }
  };

  return (
    <>
          <Panel
            title="הרשאה נקודתית"
            subtitle={selectedUser && `${selectedUser.full_name}, ${ROLE_NAMES[selectedUser.base_role]}`}
          >
            <div className="grid grid-3">
              <Field label="פונקציה" required>
                {(props) => (
                  <select {...props} value={draft.resource} onChange={(e) => setDraft({ ...draft, resource: e.target.value })}>
                    {(catalog.data?.resources ?? []).map((r) => (
                      <option key={r.resource} value={r.resource}>{r.nameHe}</option>
                    ))}
                  </select>
                )}
              </Field>

              <Field label="פעולה" required>
                {(props) => (
                  <select {...props} value={draft.action} onChange={(e) => setDraft({ ...draft, action: e.target.value })}>
                    {ACTIONS.map((action) => (
                      <option key={action} value={action}>{ACTION_LABELS[action]}</option>
                    ))}
                  </select>
                )}
              </Field>

              <Field label="סוג" required>
                {(props) => (
                  <select {...props} value={draft.effect} onChange={(e) => setDraft({ ...draft, effect: e.target.value })}>
                    <option value="allow">הרחבה: מתן הרשאה</option>
                    <option value="deny">צמצום: שלילת הרשאה</option>
                  </select>
                )}
              </Field>

              <Field label="היקף" required>
                {(props) => (
                  <select {...props} value={draft.scopeType}
                    onChange={(e) => setDraft({ ...draft, scopeType: e.target.value, scopeId: '' })}>
                    {Object.entries(SCOPE_NAMES)
                      .filter(([key]) => key !== 'user')
                      .map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </select>
                )}
              </Field>

              {['site', 'domain', 'sub_category'].includes(draft.scopeType) && (
                <Field label="ישות" required error={save.fieldErrors.scopeId}>
                  {(props) => (
                    <select {...props} value={draft.scopeId} onChange={(e) => setDraft({ ...draft, scopeId: e.target.value })}>
                      <option value="">בחירה</option>
                      {scopeOptions().map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                    </select>
                  )}
                </Field>
              )}

              <Field label="בתוקף עד" hint="ריק = ללא הגבלת זמן. הפקיעה מיידית ואוטומטית.">
                {(props) => (
                  <input {...props} type="date" value={draft.validTo}
                    onChange={(e) => setDraft({ ...draft, validTo: e.target.value })} />
                )}
              </Field>
            </div>

            <Field
              label="סיבה"
              error={save.fieldErrors.reason}
              hint="לא חובה. נשמרת ביומן הביקורת"
            >
              {(props) => (
                <textarea {...props} value={draft.reason}
                  onChange={(e) => setDraft({ ...draft, reason: e.target.value })}
                  placeholder="למשל: החלפת רכזת שיצאה לחופשת לידה, עד 31/12" />
              )}
            </Field>

            <div className="row">
              <button type="button" className="btn" onClick={() => runPreview.run()} disabled={runPreview.busy}>
                {runPreview.busy ? 'מחשב…' : 'תצוגה מקדימה'}
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => save.run()}
                disabled={save.busy}
              >
                {save.busy ? 'שומר…' : 'שמירה'}
              </button>
              {preview && (
                <Tag tone={isExtension ? 'warn' : ''}>
                  {isExtension ? 'הרחבה חריגה מעבר לתפקיד הבסיס' : 'בתוך תפקיד הבסיס'}
                </Tag>
              )}
            </div>
          </Panel>

          <Panel
            title="מה מותר בפועל"
            subtitle={
              preview
                ? 'התאים המסומנים בכתום ישתנו אם תישמר ההרשאה שבטיוטה'
                : 'מה המשתמש יכול לעשות בפועל, כולל ההיקף של כל פעולה'
            }
            actions={preview && <Tag tone="accent">תצוגה מקדימה</Tag>}
            flush
          >
            <StateView loading={effective.first} error={effective.error} onRetry={effective.reload}>
              {matrix && <Matrix matrix={matrix} catalog={catalog.data?.resources ?? []} />}
            </StateView>
          </Panel>

          <Panel title="הרשאות פרטניות שהוענקו" flush>
            <StateView
              loading={grants.first}
              error={grants.error}
              onRetry={grants.reload}
              empty={!grants.loading && (grants.data?.grants ?? []).length === 0}
              emptyProps={{ icon: '🔑', title: 'למשתמש אין הרשאות פרטניות', text: 'הוא פועל לפי תפקיד הבסיס בלבד.' }}
            >
              <div className="table-wrap">
                <table className="table table-cards">
                  <thead>
                    <tr>
                      <th>הרשאה</th><th>סוג</th><th>היקף</th><th>תוקף</th>
                      <th>סיבה</th><th>מצב</th><th />
                    </tr>
                  </thead>
                  <tbody>
                    {(grants.data?.grants ?? []).map((grant) => (
                      <tr key={grant.id} style={grant.state === 'active' ? undefined : { opacity: 0.55 }}>
                        <td data-label="הרשאה" className="bold">{grant.name_he}</td>
                        <td data-label="סוג">
                          <Tag tone={grant.effect === 'allow' ? 'ok' : 'danger'}>
                            {grant.effect === 'allow' ? 'הרחבה' : 'צמצום'}
                          </Tag>
                        </td>
                        <td data-label="היקף">
                          {SCOPE_NAMES[grant.scope_type]}
                          {grant.scope_name && <div className="tiny muted">{grant.scope_name}</div>}
                        </td>
                        <td data-label="תוקף" className="tnum small">
                          {grant.valid_to ? `עד ${fmtDateFull(grant.valid_to.slice(0, 10))}` : 'ללא הגבלה'}
                        </td>
                        <td data-label="סיבה" className="small">{grant.reason ?? '—'}</td>
                        <td data-label="מצב">
                          <Tag tone={grant.state === 'active' ? 'ok' : grant.state === 'expired' ? 'warn' : ''}>
                            {{ active: 'בתוקף', expired: 'פג תוקף', revoked: 'בוטל', scheduled: 'עתידי' }[grant.state]}
                          </Tag>
                        </td>
                        <td>
                          {grant.state === 'active' && (
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => revoke.run(grant.id)}
                              disabled={revoke.busy}
                            >
                              ביטול
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </StateView>
          </Panel>
    </>
  );
}

function Matrix({ matrix, catalog }) {
  const resourceLabel = (resource) =>
    catalog.find((r) => r.resource === resource)?.nameHe ?? resource;

  return (
    <div className="table-wrap">
      <table className="perm-matrix">
        <thead>
          <tr>
            <th>פונקציה</th>
            {ACTIONS.map((action) => <th key={action}>{ACTION_LABELS[action]}</th>)}
          </tr>
        </thead>
        <tbody>
          {Object.entries(matrix).map(([resource, actions]) => (
            <tr key={resource}>
              <th scope="row">{resourceLabel(resource)}</th>
              {ACTIONS.map((action) => {
                const cell = actions[action];
                const className = [
                  cell.blocked ? 'perm-blocked' : cell.allowed ? 'perm-yes' : 'perm-no',
                  cell.changed ? 'perm-changed' : '',
                ].filter(Boolean).join(' ');

                return (
                  <td key={action} className={className} title={cell.summary || undefined}>
                    {cell.blocked ? 'חסום' : cell.allowed ? (cell.scopes[0] ?? '✓') : '—'}
                    {cell.fromGrant && cell.allowed && <span title="מהרשאה פרטנית"> •</span>}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>

      <div className="legend" style={{ padding: 'var(--space-3)' }}>
        <span className="legend-item"><span className="legend-swatch" style={{ background: 'var(--success-bg)' }} />מותר, עם ההיקף</span>
        <span className="legend-item"><span className="legend-swatch" style={{ background: 'var(--danger-bg)' }} />נשלל במפורש</span>
        <span className="legend-item"><span className="legend-swatch" style={{ outline: '2px solid var(--primary)' }} />ישתנה אם תישמר הטיוטה</span>
        <span className="legend-item">• = מגיע מהרשאה פרטנית ולא מתפקיד הבסיס</span>
      </div>
    </div>
  );
}
