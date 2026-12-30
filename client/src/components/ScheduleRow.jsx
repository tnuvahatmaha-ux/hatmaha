import { ChevronLeft, MapPin } from 'lucide-react';
import { Tag } from './ui/index.jsx';
import { dayName, fmtDate, fmtTime } from '../lib/format.js';

const KIND = { shift: ['משמרת', 'accent'], activity: ['פעילות', ''], constraint: ['אילוץ', 'warn'] };

/** שורה בלו״ז האישי. פעילות נפתחת לפירוט בלחיצה. */
export function ScheduleRow({ item, showDate, onOpen }) {
  const [label, tone] = KIND[item.kind] ?? [item.kind, ''];
  const place = [item.location_name, item.site_name].filter(Boolean).join(' · ');
  const body = (
    <>
      <span className="tnum sched-time">{fmtTime(item.starts_at)}<small>{fmtTime(item.ends_at)}</small></span>
      <span style={{ flex: 1, minWidth: 0 }}>
        {showDate && <span className="small muted" style={{ display: 'block' }}>{dayName(item.entry_date)} {fmtDate(item.entry_date)}</span>}
        <span className="bold">{item.title}</span>
        {place && <span className="small muted sched-place"><MapPin size={13} aria-hidden="true" /> {place}</span>}
        {item.note && <span className="small" style={{ display: 'block', color: 'var(--primary)' }}>{item.note}</span>}
      </span>
      <span className="row" style={{ gap: 4 }}>
        {item.overlap && <Tag tone="danger">חפיפה</Tag>}
        {item.as_instructor && <Tag tone="accent">מעביר/ה</Tag>}
        {item.day_role === 'complementary' && <Tag>משלימה</Tag>}
        <Tag tone={tone}>{label}</Tag>
        {item.kind === 'activity' && onOpen && <ChevronLeft size={16} aria-hidden="true" style={{ color: 'var(--faint)' }} />}
      </span>
    </>
  );
  return (
    <li>
      {item.kind === 'activity' && onOpen
        ? <button type="button" className="sched-row" onClick={() => onOpen(item.id)}>{body}</button>
        : <div className="sched-row">{body}</div>}
    </li>
  );
}
