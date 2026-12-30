/** רשימת פרטים: [שם, ערך]. שורה בלי ערך לא מוצגת. */
export function Facts({ rows }) {
  return (
    <dl className="facts">
      {rows.filter(([, value]) => value != null && value !== '' && value !== false).map(([label, value]) => (
        <div key={label} style={{ display: 'contents' }}><dt>{label}</dt><dd>{value}</dd></div>
      ))}
    </dl>
  );
}

const clock = (v) => String(v ?? '').slice(0, 5);

/** שעות של בקשה: "כל היום" במקום 00:00–23:59 */
export const requestHours = (start, end) =>
  (clock(start) === '00:00' && ['23:59', '00:00'].includes(clock(end)) ? 'כל היום' : <span className="tnum">{clock(start)}–{clock(end)}</span>);
