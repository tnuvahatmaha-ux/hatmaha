import { useEffect, useMemo, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  Bell, LogOut, Monitor, Moon, MoreHorizontal, PanelRightClose, PanelRightOpen, Search, Sun, User,
} from 'lucide-react';
import { usePermissions } from '../../context/PermissionsContext.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { get } from '../../lib/api.js';
import { useTheme } from '../../lib/theme.js';
import { ROLE_NAMES, initials } from '../../lib/format.js';
import { Loading, ErrorState, Modal, Menu, Segmented } from '../ui/index.jsx';
import { NAV_ICONS } from '../ui/icons.jsx';
import { Brand, BrandMark, APP_NAME } from './Brand.jsx';
import { EXTRA, navOf, visibleNav } from './nav.js';

function NavIcon({ item, size = 18 }) {
  const Cmp = NAV_ICONS[item.icon ?? item.to];
  return Cmp ? <Cmp size={size} strokeWidth={1.9} /> : null;
}

function Badge({ count, label }) {
  if (!count) return null;
  return <span className="nav-badge" aria-label={label}>{count > 99 ? '99+' : count}</span>;
}

const THEMES = [
  { value: 'light', label: 'בהיר', icon: Sun },
  { value: 'dark', label: 'כהה', icon: Moon },
  { value: 'auto', label: 'לפי המכשיר', icon: Monitor },
];

export function AppLayout() {
  const permissions = usePermissions();
  const { loading, error, profile, role, reload } = permissions;
  const { signOut, isLocalAuth } = useAuth();
  const location = useLocation();
  const [unread, setUnread] = useState(0);
  const [messages, setMessages] = useState(0);
  const [moreOpen, setMoreOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [theme, setTheme] = useTheme();
  const [mini, setMini] = useState(() => {
    try { return localStorage.getItem('hatmaha.nav') === 'mini'; } catch { return false; }
  });

  // המונים מתרעננים בכל מעבר מסך, ובנוסף כל שתי דקות
  useEffect(() => {
    if (!profile) return undefined;
    let active = true;
    const poll = () => {
      get('/api/notifications', { unreadOnly: true, limit: 1 })
        .then((data) => active && setUnread(data.unread ?? 0))
        .catch(() => {});
      get('/api/updates/inbox')
        .then((data) => active && setMessages(
          (data.updates ?? []).filter((u) => !u.read_at || (u.requires_ack && !u.acknowledged_at)).length,
        ))
        .catch(() => {});
    };
    poll();
    const timer = setInterval(poll, 120_000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [profile, location.pathname]);

  useEffect(() => setMoreOpen(false), [location.pathname]);

  useEffect(() => {
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  if (loading && !profile) {
    return <div className="auth-shell"><Loading text="טוען את המערכת…" /></div>;
  }

  if (error) {
    return (
      <div className="auth-shell">
        <div className="auth-card">
          <ErrorState error={error} onRetry={reload} />
          <div className="mt-3"><button type="button" className="btn" onClick={signOut}>התנתקות</button></div>
        </div>
      </div>
    );
  }

  const items = visibleNav(permissions);
  const current = navOf(location.pathname);
  const signOutLabel = isLocalAuth ? 'החלפת משתמש' : 'התנתקות';

  const toggleMini = () => setMini((v) => {
    try { localStorage.setItem('hatmaha.nav', v ? 'full' : 'mini'); } catch { /* לא נשמר */ }
    return !v;
  });

  const badgeFor = (item) => item.badge && <Badge count={messages} label={`${messages} הודעות חדשות`} />;
  const groups = [...new Set(items.map((i) => i.group))];

  const navList = (
    <nav className="nav" aria-label="ניווט ראשי">
      {groups.map((group) => (
        <div className="nav-group" key={group}>
          <div className="nav-group-label">{group}</div>
          {items.filter((i) => i.group === group).map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              title={mini ? item.label : undefined}
              aria-label={item.label}
              className={({ isActive }) => `nav-item${isActive ? ' active' : ''}`}
            >
              <span className="nav-icon" aria-hidden="true"><NavIcon item={item} /></span>
              <span className="nav-label">{item.label}</span>
              {badgeFor(item)}
            </NavLink>
          ))}
        </div>
      ))}
    </nav>
  );

  // בטלפון: מי שמשובץ מקבל לו״ז ובקשות, ומי שמנהל מקבל סידור ואישורים
  const tabs = [];
  for (const slot of [1, 2, 3, 4]) {
    const item = items.find((i) => i.tab === slot);
    if (item) tabs.push(item);
  }

  return (
    <div className="app-shell" data-nav={mini ? 'mini' : 'full'}>
      <a href="#main" className="sr-only">דילוג לתוכן הראשי</a>

      <aside className="sidebar">
        <Brand />
        {navList}
        <div className="sidebar-footer">
          <button type="button" className="icon-btn" onClick={toggleMini}
            aria-label={mini ? 'הרחבת התפריט' : 'צמצום התפריט'} title={mini ? 'הרחבת התפריט' : 'צמצום התפריט'}>
            {mini ? <PanelRightOpen /> : <PanelRightClose />}
          </button>
        </div>
      </aside>

      <div className="page">
        <header className="mobile-top">
          <BrandMark />
          <span className="brand-title">{current?.label === 'בית' ? APP_NAME : current?.label ?? APP_NAME}</span>
          <span className="row-end row" style={{ gap: 4 }}>
            <button type="button" className="icon-btn" onClick={() => setSearchOpen(true)} aria-label="חיפוש מסך"><Search /></button>
            <NavLink to="/notifications" className="icon-btn" aria-label={`התראות${unread ? `, ${unread} חדשות` : ''}`}>
              <Bell /><Badge count={unread} />
            </NavLink>
          </span>
        </header>

        <header className="topbar">
          <button type="button" className="search-trigger" onClick={() => setSearchOpen(true)}>
            <Search size={15} aria-hidden="true" /> חיפוש מסך <kbd>Ctrl K</kbd>
          </button>
          {isLocalAuth && <span className="tag tag-warn" title="כניסה ללא סיסמה, לא לשימוש בייצור">פיתוח מקומי</span>}
          <NavLink to="/notifications" className="icon-btn" title="התראות" aria-label={`התראות${unread ? `, ${unread} חדשות` : ''}`}>
            <Bell /><Badge count={unread} />
          </NavLink>
          <Menu
            label="החשבון שלי"
            className="user-trigger"
            trigger={<><Avatar name={profile?.full_name} size={30} /><span className="who"><strong>{profile?.full_name}</strong>{ROLE_NAMES[role]}</span></>}
            items={[
              { label: 'פרופיל', icon: User, to: '/profile' },
              '-',
              ...THEMES.map((t) => ({ label: t.label, icon: t.icon, checked: theme === t.value, onClick: () => setTheme(t.value) })),
              '-',
              { label: signOutLabel, icon: LogOut, onClick: signOut },
            ]}
          />
        </header>

        <main className="main" id="main">
          <div className={`view${current?.wide ? ' is-wide' : ''}`}>
            <Outlet />
          </div>
        </main>
      </div>

      <nav className="mobile-tabbar" aria-label="ניווט מהיר">
        {tabs.map((item) => (
          <NavLink key={item.to} to={item.to} end={item.end} className={({ isActive }) => `tab-item${isActive ? ' active' : ''}`}>
            <NavIcon item={item} size={24} />
            <span>{item.label}</span>
            {badgeFor(item)}
          </NavLink>
        ))}
        <button type="button" className="tab-item" onClick={() => setMoreOpen(true)} aria-haspopup="dialog">
          <MoreHorizontal size={24} />
          <span>עוד</span>
        </button>
      </nav>

      {moreOpen && (
        <Modal title={profile?.full_name ?? APP_NAME} onClose={() => setMoreOpen(false)}>
          <div className="more-sheet">
            {navList}
            <div className="divider" />
            <div className="stack">
              <NavLink to="/profile" className="btn"><User size={16} /> פרופיל</NavLink>
              <Segmented label="מראה" value={theme} onChange={setTheme} options={THEMES} />
              <button type="button" className="btn" onClick={signOut}><LogOut size={16} /> {signOutLabel}</button>
            </div>
          </div>
        </Modal>
      )}

      {searchOpen && <ScreenSearch items={[...items, ...EXTRA]} onClose={() => setSearchOpen(false)} />}
    </div>
  );
}

/** חיפוש מסך: Ctrl+K, חצים ו-Enter */
function ScreenSearch({ items, onClose }) {
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [at, setAt] = useState(0);
  const found = useMemo(() => {
    const text = q.trim().replace(/["״]/g, '');
    return items.filter((i) => `${i.label} ${i.keywords ?? ''} ${i.group ?? ''}`.replace(/["״]/g, '').includes(text));
  }, [q, items]);
  const go = (item) => {
    if (!item) return;
    onClose();
    navigate(item.to);
  };
  const onKeyDown = (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setAt((v) => (v + (e.key === 'ArrowDown' ? 1 : -1) + found.length) % Math.max(1, found.length));
    }
    if (e.key === 'Enter') go(found[at]);
  };

  return (
    <Modal title="חיפוש מסך" onClose={onClose} width={520} bare>
      <div className="palette">
        <input type="search" value={q} placeholder="לאן לעבור?" aria-label="חיפוש מסך" onKeyDown={onKeyDown}
          onChange={(e) => { setQ(e.target.value); setAt(0); }} />
        <div className="palette-list" role="listbox" aria-label="מסכים">
          {found.map((item, i) => (
            <button key={item.to} type="button" role="option" aria-selected={i === at} className="menu-item"
              onMouseEnter={() => setAt(i)} onClick={() => go(item)}>
              <NavIcon item={item} /> <span>{item.label}</span> <span className="tiny muted">{item.group}</span>
            </button>
          ))}
          {!found.length && <p className="small muted" style={{ padding: 14 }}>אין מסך בשם הזה.</p>}
        </div>
      </div>
    </Modal>
  );
}

/** כותרת מסך אחידה */
export function ViewHead({ title, subtitle, actions }) {
  return (
    <header className="view-head">
      <div>
        <h1>{title}</h1>
        {subtitle && <p>{subtitle}</p>}
      </div>
      {actions && <div className="view-actions">{actions}</div>}
    </header>
  );
}

const AVATAR_TONES = ['morning', 'night', 'afternoon', 'primary'];

export function Avatar({ name, size = 36 }) {
  // אותו אדם מקבל תמיד אותו גוון
  const tone = AVATAR_TONES[[...(name ?? '')].reduce((n, c) => n + c.charCodeAt(0), 0) % AVATAR_TONES.length];
  const own = tone === 'primary';
  return (
    <span
      className="avatar"
      aria-hidden="true"
      style={{
        width: size, height: size, fontSize: size * 0.38,
        background: own ? 'var(--primary-ink)' : `var(--${tone}-bg)`, color: own ? 'var(--primary)' : `var(--${tone}-ink)`,
      }}
    >
      {initials(name)}
    </span>
  );
}

/** אדם: אווטאר, שם ושורת משנה */
export function Person({ name, sub, size = 30 }) {
  return (
    <span className="person">
      <Avatar name={name} size={size} />
      <span className="person-name">{name}{sub && <small>{sub}</small>}</span>
    </span>
  );
}
