import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, ChevronDown, ClipboardCheck, CopyPlus, Download, History, NotebookPen, Pencil, Send } from 'lucide-react';
import { useApi, useAction } from '../lib/useApi.js';
import { post, put, download, newIdempotencyKey } from '../lib/api.js';
import { useToast } from '../context/ToastContext.jsx';
import { usePermissions } from '../context/PermissionsContext.jsx';
import { ViewHead } from '../components/layout/AppLayout.jsx';
import {
  Panel, StateView, Tag, Notice, Field, Modal, Segmented, WeekNav, Empty, Menu, Skeleton,
} from '../components/ui/index.jsx';
import {
  addDays, fmtDate, fmtDateTime, fmtWeekRange, today, weekStartOf, STATUS_NAMES, statusTone, SEVERITY_TONE, SEVERITY_NAMES,
} from '../lib/format.js';
import { RosterBoard } from './roster/RosterBoard.jsx';
import { RosterList } from './roster/RosterList.jsx';
import { DayRequestsDrawer } from './roster/DayRequestsDrawer.jsx';
import { DuplicateDialog } from './roster/dialogs.jsx';
import { CATEGORY_NAMES, waitingFor } from './roster/board.js';

/**
 * בונה הסידור.
 *
 * הלוח עצמו ב-roster/RosterBoard. כאן: בחירת אתר ושבוע, הערה לשבוע,
 * בדיקה, פרסום וגרסאות. הלוח נשאר על המסך בזמן רענון, ולכן שיבוץ לא
 * מזיז את הגלילה.
 */
export default function Roster() {
  const toast = useToast();
  const { sites, can } = usePermissions();

  const [siteId, setSiteId] = useState('');
  const [weekStart, setWeekStart] = useState(weekStartOf(today()));
  const [layout, setLayout] = useState('matrix');
  const [viewVersionId, setViewVersionId] = useState(null);
  const [dialog, setDialog] = useState(null); // duplicate | publish | note | requests | versions
  const [check, setCheck] = useState(null);

  const allSites = useApi('/api/sites');
  const options = allSites.data?.sites ?? sites;

  useEffect(() => {
    if (!siteId && options.length) setSiteId(options[0].id);
  }, [options, siteId]);

  const draft = useApi(siteId ? '/api/roster/draft' : null, { siteId, weekStart });
  const versions = useApi(siteId ? '/api/roster/versions' : null, { siteId, weekStart });
  const activeVersionId = viewVersionId ?? draft.data?.version?.id;
  const boardQuery = useApi(activeVersionId ? `/api/roster/versions/${activeVersionId}/board` : null);
  const board = boardQuery.data;

  // שינוי שבוע או אתר מאפס את התצוגה ואת תוצאות הבדיקה
  useEffect(() => {
    setViewVersionId(null);
    setCheck(null);
  }, [siteId, weekStart]);

  const version = board?.version;
  const isDraft = version?.status === 'draft';
  const editable = isDraft && can('roster', 'edit');
  const started = !!board && board.today >= version.week_start;
  const over = started && board.today > addDays(version.week_start, 6);

  /* אזהרה שאינה עוצרת: פעם אחת לכל אתר ושבוע, לפני העריכה הראשונה */
  const warned = useRef(new Set());
  const [pendingEdit, setPendingEdit] = useState(null);
  const weekKey = `${siteId}-${weekStart}`;
  const guard = useCallback((action) => {
    if (!started || warned.current.has(weekKey)) action();
    else setPendingEdit(() => action);
  }, [started, weekKey]);

  const { reload: reloadBoard } = boardQuery;
  const refreshBoard = useCallback(() => {
    reloadBoard();
    setCheck(null);
  }, [reloadBoard]);

  const validate = useAction(
    async () => {
      const result = await post(`/api/roster/versions/${activeVersionId}/validate`);
      setCheck(result);
      return result;
    },
    { onError: (err) => toast.error(err) },
  );

  const publish = useAction(
    async ({ force, note }) => {
      const result = await post(
        `/api/roster/versions/${activeVersionId}/publish`,
        { force, ...(note.trim() ? { note: note.trim() } : {}) },
        { idempotencyKey: newIdempotencyKey(), ifMatch: version.row_version },
      );
      toast.success(`גרסה ${result.versionNumber} פורסמה. ${result.notified ?? 0} עובדים קיבלו התראה`);
      setDialog(null);
      setCheck(null);
      setViewVersionId(null);
      draft.reload();
      versions.reload();
    },
    {
      onError: (err) => {
        toast.error(err);
        validate.run();
      },
    },
  );

  const openPublish = async () => {
    setDialog('publish');
    await validate.run();
  };

  const exportAs = (type) =>
    download(`/api/roster/versions/${activeVersionId}/export.${type}`, {}, `סידור-עבודה-${weekStart}.${type}`).catch(toast.error);

  const waiting = board ? waitingFor(board) : null;
  const waitingCount = waiting ? waiting.constraints.length + waiting.declarations.length : 0;
  const publishedList = (versions.data?.versions ?? []).filter((v) => v.status !== 'draft');

  return (
    <>
      <ViewHead
        title="בונה סידור"
        actions={
          <>
            <select value={siteId} onChange={(e) => setSiteId(e.target.value)} aria-label="בחירת אתר" style={{ width: 'auto', minWidth: 160 }}>
              {options.map((site) => <option key={site.id} value={site.id}>{site.name}</option>)}
            </select>
            <WeekNav
              label={fmtWeekRange(weekStart)}
              onPrev={() => setWeekStart(addDays(weekStart, -7))}
              onNext={() => setWeekStart(addDays(weekStart, 7))}
              onToday={() => setWeekStart(weekStartOf(today()))}
            />
          </>
        }
      />

      <StateView loading={allSites.first} error={allSites.error} onRetry={allSites.reload} skeleton
        empty={options.length === 0} emptyProps={{ icon: '🏥', title: 'אין אתרים', text: 'יש להגדיר אתר לפני בניית סידור.' }}>
        <StateView
          loading={!board && (draft.loading || boardQuery.loading)}
          error={draft.error ?? boardQuery.error}
          onRetry={() => { draft.reload(); reloadBoard(); }}
          skeleton
        >
          {board && (
            <>
              {!isDraft && (
                <Notice icon="🔒" title={`גרסה ${version.version_number}, ${STATUS_NAMES[version.status]} ${fmtDateTime(version.published_at)}`}>
                  גרסה שפורסמה מוצגת לקריאה בלבד.
                  {viewVersionId && can('roster', 'edit') && (
                    <div className="mt-3"><button type="button" className="btn btn-sm" onClick={() => setViewVersionId(null)}>חזרה לטיוטה</button></div>
                  )}
                </Notice>
              )}
              {editable && started && (
                <Notice tone="warn" icon="⚠">
                  {over ? 'השבוע הזה כבר הסתיים.' : 'השבוע הזה כבר התחיל.'} אפשר לערוך, והעובדים יראו את השינוי רק אחרי פרסום.
                </Notice>
              )}

              {(board.weekNote || editable) && (
                board.weekNote ? (
                  <div className="note-strip">
                    <NotebookPen size={17} aria-hidden="true" />
                    <div style={{ flex: 1 }}>{board.weekNote.note}</div>
                    {can('roster', 'edit') && (
                      <button type="button" className="icon-btn" onClick={() => setDialog('note')} aria-label="עריכת ההערה לשבוע"><Pencil /></button>
                    )}
                  </div>
                ) : null
              )}

              <Panel
                title={isDraft ? `טיוטה · גרסה ${version.version_number}` : `גרסה ${version.version_number}`}
                actions={
                  <>
                    {waitingCount > 0 && (
                      <button type="button" className="btn btn-sm" onClick={() => setDialog('requests')}>
                        <ClipboardCheck /> {waitingCount} ממתינים לאישורך
                      </button>
                    )}
                    <Segmented label="תצוגה" value={layout} onChange={setLayout}
                      options={[{ value: 'matrix', label: 'לוח' }, { value: 'list', label: 'רשימה' }]} />
                    <Menu className="btn btn-sm" trigger={<>עוד <ChevronDown /></>} items={[
                      can('roster', 'edit') && { label: board.weekNote ? 'עריכת ההערה לשבוע' : 'הערה לשבוע', icon: NotebookPen, onClick: () => setDialog('note') },
                      editable && { label: 'שכפול לשבוע אחר', icon: CopyPlus, onClick: () => setDialog('duplicate') },
                      editable && { label: 'בדיקת תקינות', icon: CheckCircle2, onClick: () => validate.run() },
                      { label: 'אילוצים וזמינות לשבוע', icon: ClipboardCheck, onClick: () => setDialog('requests') },
                      { label: `גרסאות (${publishedList.length})`, icon: History, onClick: () => setDialog('versions') },
                      can('roster', 'export') && '-',
                      can('roster', 'export') && { label: 'ייצוא לאקסל', icon: Download, onClick: () => exportAs('xlsx') },
                      can('roster', 'export') && { label: 'ייצוא CSV', icon: Download, onClick: () => exportAs('csv') },
                    ]} />
                    {editable && can('roster', 'publish') && (
                      <button type="button" className="btn btn-primary btn-sm" onClick={openPublish} disabled={publish.busy || !board.assignments.length}>
                        <Send /> פרסום
                      </button>
                    )}
                  </>
                }
                flush
              >
                <div className={`refreshing${boardQuery.refreshing ? ' on' : ''}`} />
                {board.locations.length === 0 ? (
                  <Empty icon="📍" title="לא הוגדרו מיקומים לאתר הזה" text="המשמרות מוגדרות לכל מיקום, במסך האתרים."
                    action={<Link className="btn btn-sm" to="/sites">למסך האתרים</Link>} />
                ) : layout === 'matrix' ? (
                  <RosterBoard board={board} editable={editable} canNote={can('roster', 'edit')} guard={guard} onChanged={refreshBoard} />
                ) : (
                  <RosterList board={board} editable={editable} onChanged={refreshBoard} />
                )}
                <div className="row" style={{ padding: '10px 14px', gap: 16 }}>
                  {Object.entries(CATEGORY_NAMES).map(([id, label]) => <span key={id} className={`shift-key sh-${id}`}>{label}</span>)}
                  <span className="small muted">* משמרת חובה</span>
                </div>
              </Panel>

              {check && dialog !== 'publish' && (
                <Panel title="תוצאות הבדיקה" subtitle={`${check.assignmentCount} שיבוצים נבדקו`}>
                  <CheckResult check={check} />
                </Panel>
              )}
            </>
          )}
        </StateView>
      </StateView>

      {pendingEdit && (
        <Modal
          title={over ? 'השבוע הזה כבר הסתיים' : 'השבוע הזה כבר התחיל'}
          onClose={() => setPendingEdit(null)}
          width={440}
          footer={
            <>
              <button type="button" className="btn btn-primary" onClick={() => {
                warned.current.add(weekKey);
                const action = pendingEdit;
                setPendingEdit(null);
                action();
              }}>המשך לעריכה</button>
              <button type="button" className="btn btn-ghost" onClick={() => setPendingEdit(null)}>ביטול</button>
            </>
          }
        >
          <p>ייתכן שעובדים כבר עבדו לפי הסידור שפורסם. השינויים נשמרים בטיוטה, ויופיעו אצלם רק אחרי פרסום.</p>
        </Modal>
      )}

      {dialog === 'note' && board && (
        <WeekNoteDialog siteId={siteId} weekStart={weekStart} current={board.weekNote}
          onClose={() => setDialog(null)} onSaved={() => { setDialog(null); reloadBoard(); }} />
      )}
      {dialog === 'requests' && board && (
        <DayRequestsDrawer board={board} onClose={() => setDialog(null)} onChanged={refreshBoard} />
      )}
      {dialog === 'versions' && (
        <VersionsDialog versions={versions} activeId={activeVersionId} onClose={() => setDialog(null)}
          onOpen={(v) => { setViewVersionId(v.status === 'draft' ? null : v.id); setCheck(null); setDialog(null); }} />
      )}
      {dialog === 'publish' && version && (
        <PublishDialog version={version} check={check} checking={validate.busy} busy={publish.busy}
          onClose={() => setDialog(null)} onPublish={(force, note) => publish.run({ force, note })} />
      )}
      {dialog === 'duplicate' && (
        <DuplicateDialog
          versionId={activeVersionId}
          weekStart={weekStart}
          onClose={() => setDialog(null)}
          onDone={(result) => {
            setDialog(null);
            toast.success(`שוכפלו ${result.created} שיבוצים לשבוע ${fmtDate(result.targetWeekStart)}`
              + (result.skipped ? `. ${result.skipped} דולגו בגלל חפיפה` : ''));
            setWeekStart(result.targetWeekStart);
          }}
        />
      )}
    </>
  );
}

/** חוסם את הפרסום הרגיל: חריגה חוסמת, או חריגה שממתינה להחלטה */
const blocksPublish = (check) => check.issues.some((i) => i.severity === 'blocking') || check.openExceptions.length > 0;

/** השרת מחזיר תאריכים כ-2026-10-19 */
const heDates = (text) => String(text).replace(/\d{4}-(\d\d)-(\d\d)/g, '$2/$1');

function CheckResult({ check }) {
  if (!check.issues.length && !check.openExceptions.length) {
    return <Notice tone="ok" icon="✓" title="הסידור תקין">לא נמצאו חריגות.</Notice>;
  }
  const order = { blocking: 0, approval_required: 1, warning: 2 };
  return (
    <div style={{ maxHeight: 340, overflow: 'auto' }}>
      {check.openExceptions.map((ex) => (
        <div key={ex.id} className="small" style={{ paddingBlock: 7, borderBlockEnd: '1px solid var(--line-soft)' }}>
          <Tag tone="warn">ממתינה לאישור</Tag> {ex.summary}
        </div>
      ))}
      {[...check.issues].sort((a, b) => order[a.severity] - order[b.severity]).map((issue, i) => (
        <div key={i} className="small" style={{ paddingBlock: 7, borderBlockEnd: '1px solid var(--line-soft)' }}>
          <Tag tone={SEVERITY_TONE[issue.severity]}>{SEVERITY_NAMES[issue.severity]}</Tag> <strong>{heDates(issue.who)}</strong> {issue.message}
        </div>
      ))}
    </div>
  );
}

function PublishDialog({ version, check, checking, busy, onClose, onPublish }) {
  const [note, setNote] = useState('');
  const blocked = check && blocksPublish(check);
  return (
    <Modal
      title={`פרסום גרסה ${version.version_number}`}
      onClose={onClose}
      width={600}
      footer={
        <>
          <button type="button" className={`btn ${blocked ? 'btn-danger' : 'btn-primary'}`} disabled={busy || checking || !check}
            onClick={() => onPublish(!!blocked, note)}>
            {busy ? 'מפרסם…' : blocked ? 'פרסום בכל זאת' : 'פרסום'}
          </button>
          <button type="button" className="btn btn-ghost" onClick={onClose}>{blocked ? 'חזרה לתיקון' : 'ביטול'}</button>
        </>
      }
    >
      {checking || !check ? <Skeleton rows={4} /> : (
        <>
          {blocked && (
            <Notice tone="warn" icon="⚠" title="נמצאו חריגות">
              פרסום בכל זאת מתעלם מכל מה שמופיע כאן, והרשימה נשמרת עם הגרסה. חריגות שממתינות לאישור נשארות פתוחות.
            </Notice>
          )}
          <CheckResult check={check} />
          <p className="small muted mt-3">העובדים המשובצים יקבלו התראה, והגרסה תיסגר לעריכה. תיפתח טיוטה חדשה להמשך.</p>
          <Field label="הערה לגרסה" hint="לא חובה. מופיעה ברשימת הגרסאות">
            {(props) => <input {...props} type="text" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />}
          </Field>
        </>
      )}
    </Modal>
  );
}

function WeekNoteDialog({ siteId, weekStart, current, onClose, onSaved }) {
  const toast = useToast();
  const [note, setNote] = useState(current?.note ?? '');
  const save = useAction(
    async () => {
      await put('/api/roster/week-notes', { siteId, weekStart, note });
      toast.success(note.trim() ? 'ההערה נשמרה' : 'ההערה הוסרה');
      onSaved();
    },
    { onError: (err) => toast.error(err) },
  );
  return (
    <Modal title={`הערה לשבוע ${fmtWeekRange(weekStart)}`} onClose={onClose} width={500} footer={
      <>
        <button type="button" className="btn btn-primary" onClick={() => save.run()} disabled={save.busy}>{save.busy ? 'שומר…' : 'שמירה'}</button>
        <button type="button" className="btn btn-ghost" onClick={onClose}>ביטול</button>
      </>
    }>
      <Field label="הערה" hint="כל עובדי האתר רואים אותה בלו״ז שלהם, והיא מופיעה בקובץ האקסל. כדי להסיר, מחקו את הטקסט">
        {(props) => <textarea {...props} rows={5} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} />}
      </Field>
    </Modal>
  );
}

function VersionsDialog({ versions, activeId, onOpen, onClose }) {
  const rows = versions.data?.versions ?? [];
  return (
    <Modal title="גרסאות השבוע" onClose={onClose} width={720}>
      <StateView loading={versions.first} error={versions.error} onRetry={versions.reload}
        empty={rows.length === 0} emptyProps={{ icon: '📄', title: 'אין עדיין גרסאות לשבוע הזה' }}>
        <div className="table-wrap">
          <table className="table table-cards">
            <thead><tr><th>גרסה</th><th>סטטוס</th><th>שיבוצים</th><th>פורסם</th><th /></tr></thead>
            <tbody>
              {rows.map((v) => {
                const skipped = (v.publish_overrides?.issues?.length ?? 0) + (v.publish_overrides?.openExceptions?.length ?? 0);
                return (
                  <tr key={v.id} style={v.id === activeId ? { background: 'var(--primary-ink)' } : undefined}>
                    <td data-label="גרסה" className="bold">{v.version_number}</td>
                    <td data-label="סטטוס">
                      <Tag tone={statusTone(v.status)}>{STATUS_NAMES[v.status] ?? v.status}</Tag>{' '}
                      {skipped > 0 && <Tag tone="warn">פורסם עם {skipped} חריגות</Tag>}
                    </td>
                    <td data-label="שיבוצים" className="tnum">{v.assignment_count}</td>
                    <td data-label="פורסם">
                      {v.published_at ? <><span className="tnum">{fmtDateTime(v.published_at)}</span><div className="small muted">{v.published_by_name}</div></> : '—'}
                      {v.publish_note && <div className="small">{v.publish_note}</div>}
                    </td>
                    <td><button type="button" className="btn btn-sm" onClick={() => onOpen(v)}>פתיחה</button></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </StateView>
    </Modal>
  );
}
