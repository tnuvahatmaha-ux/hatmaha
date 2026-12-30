import { useEffect, useRef, useState, useId } from 'react';
import { Link } from 'react-router-dom';
import { Check, X, ChevronLeft, ChevronRight, ChevronDown } from 'lucide-react';
import { GlyphIcon } from './icons.jsx';

export { GlyphIcon };

/* ==========================================================================
   רכיבי בסיס
   ========================================================================== */

export function Panel({ title, subtitle, actions, children, flush = false, className = '' }) {
  return (
    <section className={`panel ${className}`}>
      {(title || actions) && (
        <div className="panel-head">
          <div>
            {title && <h2>{title}</h2>}
            {subtitle && <p className="small muted">{subtitle}</p>}
          </div>
          {actions && <div className="row">{actions}</div>}
        </div>
      )}
      <div className={`panel-body${flush ? ' flush' : ''}`}>{children}</div>
    </section>
  );
}

export function Tag({ tone = '', children, title }) {
  return (
    <span className={`tag${tone ? ` tag-${tone}` : ''}`} title={title}>
      {children}
    </span>
  );
}

export function Notice({ tone = '', title, children, icon }) {
  return (
    <div className={`notice${tone ? ` notice-${tone}` : ''}`} role={tone === 'danger' ? 'alert' : 'status'}>
      {icon && <span aria-hidden="true" style={{ display: 'flex', paddingBlockStart: 1 }}><GlyphIcon value={icon} size={17} /></span>}
      <div style={{ flex: 1 }}>
        {title && <div className="notice-title">{title}</div>}
        {children}
      </div>
    </div>
  );
}

/**
 * שדה טופס.
 * שגיאה נקשרת לשדה דרך aria-describedby, כך שקורא מסך מקריא אותה —
 * ולא רק מי שרואה את הצבע האדום.
 */
export function Field({ label, error, hint, required, children, htmlFor }) {
  const generated = useId();
  const id = htmlFor ?? generated;
  const describedBy = [error && `${id}-error`, hint && `${id}-hint`].filter(Boolean).join(' ');

  return (
    <div className="field">
      <label htmlFor={id}>
        {label}
        {required && <span aria-hidden="true" style={{ color: 'var(--danger)' }}> *</span>}
      </label>
      {typeof children === 'function'
        ? children({ id, 'aria-invalid': !!error, 'aria-describedby': describedBy || undefined })
        : children}
      {hint && (
        <div className="field-hint" id={`${id}-hint`}>
          {hint}
        </div>
      )}
      {error && (
        <div className="field-error" id={`${id}-error`} role="alert">
          {error}
        </div>
      )}
    </div>
  );
}

/* ==========================================================================
   מצבי מסך — AC-14: "כל מסך כולל מצבי טעינה, ריק, שגיאה וחוסר הרשאה"
   ========================================================================== */

export function Loading({ text = 'טוען…' }) {
  return (
    <div className="state" role="status" aria-live="polite">
      <div className="spinner" aria-hidden="true" />
      <div className="state-text">{text}</div>
    </div>
  );
}

export function Empty({ icon = '📭', title = 'אין כאן עדיין כלום', text, action }) {
  return (
    <div className="state">
      <div className="state-icon" aria-hidden="true"><GlyphIcon value={icon} size={40} /></div>
      <div className="state-title">{title}</div>
      {text && <div className="state-text">{text}</div>}
      {action}
    </div>
  );
}

export function ErrorState({ error, onRetry }) {
  const isForbidden = error?.code === 'E_FORBIDDEN';
  const isNetwork = ['E_NETWORK', 'E_TIMEOUT'].includes(error?.code);

  return (
    <div className="state">
      <div className="state-icon" aria-hidden="true">
        <GlyphIcon value={isForbidden ? '🔒' : isNetwork ? '📡' : '⚠️'} size={40} />
      </div>
      <div className="state-title">
        {isForbidden ? 'אין לך הרשאה' : isNetwork ? 'אין חיבור לשרת' : 'משהו השתבש'}
      </div>
      <div className="state-text">{error?.message ?? 'אירעה שגיאה בלתי צפויה'}</div>
      {error?.traceId && <div className="tiny muted">מזהה מעקב: {error.traceId}</div>}
      {onRetry && !isForbidden && (
        <button type="button" className="btn" onClick={onRetry}>
          נסה/י שוב
        </button>
      )}
    </div>
  );
}

export function Forbidden({ text = 'הפריט המבוקש נמצא מחוץ להרשאות שלך.' }) {
  return (
    <div className="state">
      <div className="state-icon" aria-hidden="true"><GlyphIcon value="🔒" size={40} /></div>
      <div className="state-title">אין לך הרשאה</div>
      <div className="state-text">{text}</div>
    </div>
  );
}

/**
 * עוטף מסך ומכסה את ארבעת המצבים בבת אחת.
 * כל מסך במערכת עובר דרכו, ולכן אין מסך שמציג ריק לבן כשמשהו נכשל.
 */
export function StateView({ loading, error, empty, emptyProps, onRetry, skeleton, children }) {
  if (loading) return skeleton ? <Skeleton /> : <Loading />;
  if (error) return <ErrorState error={error} onRetry={onRetry} />;
  if (empty) return <Empty {...emptyProps} />;
  return children;
}

/** שלד טעינה: צורת התוכן לפני שהוא מגיע */
export function Skeleton({ rows = 6 }) {
  return (
    <div className="skeleton" role="status" aria-label="טוען">
      {Array.from({ length: rows }, (_, i) => <span key={i} />)}
    </div>
  );
}

/* ==========================================================================
   חלונית
   ========================================================================== */

/**
 * מודאל עם לכידת מיקוד, סגירה ב-Escape ונעילת גלילה — שלושת הדברים
 * שחסרו בפרוטוטייפ והפכו אותו לבלתי שמיש במקלדת.
 */
export function Modal({ title, onClose, children, footer, width = 560, side = false, bare = false }) {
  const ref = useRef(null);
  const titleId = useId();
  // onClose מתחלף בכל רינדור; בלי ref המיקוד היה קופץ לשדה הראשון בכל הקלדה
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    const previouslyFocused = document.activeElement;
    const { overflow } = document.body.style;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        close.current();
        return;
      }
      if (event.key !== 'Tab') return;

      const focusable = ref.current?.querySelectorAll(
        'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
      );
      if (!focusable?.length) return;

      const first = focusable[0];
      const last = focusable[focusable.length - 1];

      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', onKeyDown, true);
    // המיקוד עובר אל תוך החלונית, כדי שניווט במקלדת ימשיך מהמקום הנכון
    setTimeout(() => {
      const target = ref.current?.querySelector(
        'input:not(:disabled), select:not(:disabled), textarea:not(:disabled), button:not(:disabled)',
      );
      target?.focus();
    }, 0);

    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      document.body.style.overflow = overflow;
      previouslyFocused?.focus?.({ preventScroll: true });
    };
  }, []);

  return (
    <div className={side ? 'drawer-backdrop' : 'modal-backdrop'} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        className={side ? 'drawer' : 'modal'}
        style={side ? undefined : { maxWidth: width }}
        role="dialog"
        aria-modal="true"
        aria-label={bare ? title : undefined}
        aria-labelledby={bare ? undefined : titleId}
        ref={ref}
      >
        {!bare && <div className="modal-head">
          <h2 id={titleId}>{title}</h2>
          <button type="button" className="btn btn-icon" onClick={onClose} aria-label="סגירה">
            <X size={16} strokeWidth={2.4} />
          </button>
        </div>}
        {bare ? children : <div className="modal-body">{children}</div>}
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

/** חלונית צד: פרטים ועריכה בלי לאבד את המסך שמאחור */
export const Drawer = (props) => <Modal side {...props} />;

/** תפריט נפתח. items: '-' מפריד; to לקישור, onClick לפעולה */
export function Menu({ trigger, items, label, className = 'btn', align = 'end' }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const outside = (e) => !ref.current?.contains(e.target) && setOpen(false);
    const key = (e) => {
      if (e.key === 'Escape') {
        setOpen(false);
        ref.current?.querySelector('button')?.focus();
      }
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      e.preventDefault();
      const all = [...ref.current.querySelectorAll('[role^=menuitem]:not(:disabled)')];
      const at = all.indexOf(document.activeElement);
      all[(at + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]?.focus();
    };
    document.addEventListener('mousedown', outside);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('mousedown', outside);
      document.removeEventListener('keydown', key);
    };
  }, [open]);

  return (
    <div className="menu-wrap" ref={ref}>
      <button type="button" className={className} aria-haspopup="menu" aria-expanded={open} aria-label={label} onClick={() => setOpen((v) => !v)}>
        {trigger}
      </button>
      {open && (
        <div className={`menu${align === 'start' ? ' start' : ''}`} role="menu">
          {items.filter(Boolean).map((item, i) => {
            if (item === '-') return <div key={i} className="menu-sep" role="separator" />;
            const Icon = item.icon;
            const body = (
              <>
                {Icon && <Icon aria-hidden="true" />}
                <span>{item.label}</span>
                {item.checked && <Check aria-hidden="true" style={{ marginInlineStart: 'auto', color: 'var(--primary)' }} />}
              </>
            );
            const cls = `menu-item${item.danger ? ' danger' : ''}`;
            return item.to
              ? <Link key={i} role="menuitem" className={cls} to={item.to} onClick={() => setOpen(false)}>{body}</Link>
              : (
                <button key={i} type="button" className={cls} disabled={item.disabled}
                  role={item.checked === undefined ? 'menuitem' : 'menuitemradio'} aria-checked={item.checked}
                  onClick={() => { setOpen(false); item.onClick(); }}>
                  {body}
                </button>
              );
          })}
        </div>
      )}
    </div>
  );
}

/** בחירה מרובה ברשימה: מה מסומן, וסימון הכול. מה שנעלם מהרשימה יורד מהבחירה. */
export function useSelection(ids) {
  const [picked, setPicked] = useState([]);
  const live = picked.filter((id) => ids.includes(id));
  return {
    ids: live,
    has: (id) => live.includes(id),
    toggle: (id) => setPicked(live.includes(id) ? live.filter((x) => x !== id) : [...live, id]),
    all: ids.length > 0 && live.length === ids.length,
    toggleAll: () => setPicked(live.length === ids.length ? [] : ids),
    clear: () => setPicked([]),
  };
}

/** פס פעולות שצף כל עוד יש משהו מסומן */
export function SelectBar({ selection, children }) {
  if (!selection.ids.length) return null;
  return (
    <div className="select-bar" role="region" aria-label="פעולות על המסומנים">
      <strong className="tnum">{selection.ids.length === 1 ? 'פריט אחד מסומן' : `${selection.ids.length} מסומנים`}</strong>
      <span style={{ flex: 1 }} />
      {children}
      <button type="button" className="btn btn-sm" onClick={selection.clear}>ניקוי</button>
    </div>
  );
}

/** אישור לפעולה שקשה לחזור ממנה */
export function ConfirmDialog({ title, message, confirmLabel = 'אישור', tone = 'danger', onConfirm, onCancel, busy }) {
  return (
    <Modal
      title={title}
      onClose={onCancel}
      width={440}
      footer={
        <>
          <button type="button" className={`btn btn-${tone}`} onClick={onConfirm} disabled={busy}>
            {busy ? 'מבצע…' : confirmLabel}
          </button>
          <button type="button" className="btn" onClick={onCancel} disabled={busy}>
            ביטול
          </button>
        </>
      }
    >
      {typeof message === 'string' ? <p>{message}</p> : message}
    </Modal>
  );
}

/* ==========================================================================
   עזרים
   ========================================================================== */

/** מתגי בחירה — נגישים במקלדת, בשונה מ-div לחיץ */
export function Segmented({ options, value, onChange, label }) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className="seg-btn"
          onClick={() => onChange(option.value)}
          aria-pressed={value === option.value}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

/** ניווט שבועי. החצים הפוכים בכוונה — ב-RTL "אחורה" הוא ימינה. */
export function WeekNav({ label, onPrev, onNext, onToday }) {
  return (
    <div className="row" role="group" aria-label="ניווט בין שבועות">
      <button type="button" className="btn btn-sm btn-icon" onClick={onPrev} aria-label="השבוע הקודם">
        <ChevronRight size={16} />
      </button>
      <span className="bold small nowrap tnum" style={{ minWidth: 118, textAlign: 'center' }}>
        {label}
      </span>
      <button type="button" className="btn btn-sm btn-icon" onClick={onNext} aria-label="השבוע הבא">
        <ChevronLeft size={16} />
      </button>
      {onToday && (
        <button type="button" className="btn btn-sm btn-ghost" onClick={onToday}>
          היום
        </button>
      )}
    </div>
  );
}

/** בחירה מרובה כצ׳יפים */
export function ChipPicker({ options, selected, onToggle, emptyText = 'אין אפשרויות זמינות' }) {
  if (!options.length) return <p className="small muted">{emptyText}</p>;

  return (
    <div className="row" style={{ gap: 6 }}>
      {options.map((option) => {
        const on = selected.includes(option.value);
        return (
          <button
            key={option.value}
            type="button"
            className="chip"
            onClick={() => onToggle(option.value)}
            aria-pressed={on}
          >
            {on && <Check size={13} aria-hidden="true" style={{ verticalAlign: -2, marginInlineEnd: 4 }} />}
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

/** אקורדיון נגיש */
export function Accordion({ title, meta, children, defaultOpen = false, actions }) {
  const [open, setOpen] = useState(defaultOpen);
  const id = useId();

  return (
    <div style={{ borderBlockEnd: '1px solid var(--line-soft)' }}>
      <div className="panel-head" style={{ paddingBlock: 8 }}>
        <button
          type="button"
          className="btn btn-ghost"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-controls={id}
          style={{ flex: 1, justifyContent: 'flex-start', color: 'var(--ink)' }}
        >
          <ChevronDown
            size={16}
            aria-hidden="true"
            style={{ transform: open ? 'none' : 'rotate(90deg)', transition: 'transform 200ms var(--ease-out)', color: 'var(--muted)' }}
          />
          <span className="bold">{title}</span>
          {meta && <span className="small muted">{meta}</span>}
        </button>
        {actions && <div className="row">{actions}</div>}
      </div>
      {open && (
        <div id={id} className="panel-body">
          {children}
        </div>
      )}
    </div>
  );
}
