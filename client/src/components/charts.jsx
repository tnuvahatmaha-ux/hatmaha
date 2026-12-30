import { useEffect, useRef, useState } from 'react';
import { Download, Table2, BarChart3 } from 'lucide-react';
import { Empty, Menu } from './ui/index.jsx';
import { download } from '../lib/api.js';
import { useToast } from '../context/ToastContext.jsx';

/**
 * גרפים ב-SVG, בלי ספרייה.
 *
 * כל גרף מקבל שורות וסדרות באותו מבנה:
 *   rows:   [{ label, values: { key: מספר }, note? }]
 *   series: [{ key, label, color }]
 * ולכן אותה מסגרת יודעת להציג אותו כגרף, כטבלה וכקובץ.
 *
 * הכיוון מימין לשמאל: התוויות מימין, והעמודות והזמן מתקדמים שמאלה.
 */

export const SERIES = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', 'var(--chart-4)'];
const num = (v) => (v == null ? '—' : Number(v).toLocaleString('he-IL', { maximumFractionDigits: 2 }));

function useWidth() {
  const ref = useRef(null);
  const [width, setWidth] = useState(560);
  useEffect(() => {
    if (!ref.current || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(260, Math.round(e.contentRect.width))));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, width];
}

/** שנתות עגולות, עד 5 */
function ticks(max) {
  if (!(max > 0)) return [0, 1];
  const raw = max / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((m) => m >= raw);
  const count = Math.ceil(max / step - 1e-9);
  return Array.from({ length: count + 1 }, (_, i) => Math.round(i * step * 1000) / 1000);
}

const total = (row, series) => series.reduce((s, x) => s + (Number(row.values[x.key]) || 0), 0);
const cut = (text, n) => (String(text).length > n ? `${String(text).slice(0, n - 1)}…` : text);

function Tip({ tip, series, unit }) {
  if (!tip) return null;
  return (
    <div className="chart-tip" style={{ left: tip.x, top: tip.y }} role="status">
      <strong>{tip.row.label}</strong>
      {series.map((s) => <div key={s.key}><span>{s.label}</span><span className="tnum">{num(tip.row.values[s.key])}{unit}</span></div>)}
      {tip.row.note && <div>{tip.row.note}</div>}
    </div>
  );
}

const hitProps = (row, series, unit, show, hide) => ({
  tabIndex: 0,
  role: 'img',
  'aria-label': `${row.label}: ${series.map((s) => `${s.label} ${num(row.values[s.key])}${unit}`).join(', ')}`,
  onMouseEnter: show, onFocus: show, onMouseLeave: hide, onBlur: hide,
});

/** מלבן עם פינות מעוגלות רק בקצה שרחוק מקו הבסיס */
const barH = (x, y, w, h, r) => { // קצה שמאלי
  const k = Math.min(r, w, h / 2);
  return `M${x + w},${y}H${x + k}Q${x},${y} ${x},${y + k}V${y + h - k}Q${x},${y + h} ${x + k},${y + h}H${x + w}Z`;
};
const barV = (x, y, w, h, r) => { // קצה עליון
  const k = Math.min(r, h, w / 2);
  return `M${x},${y + h}V${y + k}Q${x},${y} ${x + k},${y}H${x + w - k}Q${x + w},${y} ${x + w},${y + k}V${y + h}Z`;
};

/** פסים אופקיים, מוערמים כשיש כמה סדרות */
export function Bars({ rows, series, unit = '', max }) {
  const [ref, width] = useWidth();
  const [tip, setTip] = useState(null);
  const label = Math.min(150, width * 0.34);
  const value = 48;
  const rowH = 30;
  const top = Math.max(max ?? 0, ...rows.map((r) => total(r, series)));
  const plot = width - label - value;
  const right = width - label;
  const size = (v) => (top ? (v / top) * plot : 0);
  return (
    <div className="chart" ref={ref}>
      <svg height={rows.length * rowH + 4} role="group">
        {rows.map((row, i) => {
          const y = i * rowH;
          let x = right;
          const parts = series.filter((s) => row.values[s.key] > 0);
          return (
            <g key={row.id ?? row.label + i}>
              <text className="strong" x={width} y={y + rowH / 2 + 4} textAnchor="end">{`\u202B${cut(row.label, Math.floor(label / 7))}\u202C`}</text>
              {parts.map((s, j) => {
                const w = size(row.values[s.key]);
                x -= w;
                const gap = j < parts.length - 1 ? 2 : 0;
                return <path key={s.key} d={barH(x + gap, y + 7, Math.max(1, w - gap), 16, gap ? 0 : 4)} fill={row.color ?? s.color} />;
              })}
              <text className="strong" x={x - 7} y={y + rowH / 2 + 4} textAnchor="end">{num(total(row, series))}{unit}</text>
              <rect className="hit" x={0} y={y} width={width} height={rowH} rx={5}
                {...hitProps(row, series, unit, () => setTip({ row, x: right - 90, y: y + 2 }), () => setTip(null))} />
            </g>
          );
        })}
      </svg>
      <Tip tip={tip} series={series} unit={unit} />
    </div>
  );
}

/** עמודות לאורך זמן. target: מפתח של קו יעד, למשל התקן */
export function Columns({ rows, series, unit = '', target, height = 230 }) {
  const [ref, width] = useWidth();
  const [tip, setTip] = useState(null);
  const axis = 36;
  const base = height - 26;
  const all = ticks(Math.max(...rows.map((r) => Math.max(total(r, series), Number(r.values[target?.key]) || 0))));
  const top = all.at(-1);
  const plot = width - axis;
  const band = plot / Math.max(1, rows.length);
  const barW = Math.max(3, Math.min(24, band * 0.62));
  const every = Math.ceil(46 / band);
  const y = (v) => base - (v / top) * (base - 10);
  const center = (i) => plot - band * (i + 0.5);
  return (
    <div className="chart" ref={ref}>
      <svg height={height} role="group">
        {all.map((t) => (
          <g key={t}>
            <line className="grid-line" x1={0} x2={plot} y1={y(t)} y2={y(t)} />
            <text x={width} y={y(t) + 4} textAnchor="end">{num(t)}</text>
          </g>
        ))}
        {rows.map((row, i) => {
          let from = 0;
          const parts = series.filter((s) => row.values[s.key] > 0);
          return (
            <g key={row.id ?? row.label + i}>
              {parts.map((s, j) => {
                const h = (row.values[s.key] / top) * (base - 10);
                const last = j === parts.length - 1;
                const bottom = base - from;
                from += h;
                return <path key={s.key} d={barV(center(i) - barW / 2, bottom - h, barW, Math.max(1, h - (j ? 2 : 0)), last ? 4 : 0)} fill={s.color} />;
              })}
              {i % every === 0 && <text x={center(i)} y={height - 7} textAnchor="middle">{row.short ?? row.label}</text>}
            </g>
          );
        })}
        {target && (
          <path className="target" fill="none" d={rows.map((r, i) => {
            const v = y(Number(r.values[target.key]) || 0);
            return `${i ? 'L' : 'M'}${center(i) + band / 2},${v}L${center(i) - band / 2},${v}`;
          }).join('')} />
        )}
        {rows.map((row, i) => (
          <rect key={i} className="hit" x={center(i) - band / 2} y={0} width={band} height={base}
            {...hitProps(row, target ? [...series, target] : series, unit, () => setTip({ row, x: Math.min(Math.max(center(i), 80), width - 80), y: 40 }), () => setTip(null))} />
        ))}
      </svg>
      <Tip tip={tip} series={target ? [...series, target] : series} unit={unit} />
    </div>
  );
}

/** קווים לאורך סבבים או חודשים. ערך חסר משאיר רווח ולא נמשך לאפס. */
export function Lines({ rows, series, unit = '', min = 0, max, height = 240 }) {
  const [ref, width] = useWidth();
  const [tip, setTip] = useState(null);
  const axis = 34;
  const base = height - 26;
  const values = rows.flatMap((r) => series.map((s) => Number(r.values[s.key]))).filter(Number.isFinite);
  const all = max != null
    ? Array.from({ length: max - min + 1 }, (_, i) => min + i)
    : ticks(Math.max(...values));
  const [lo, hi] = [all[0], all.at(-1)];
  const plot = width - axis;
  const step = rows.length > 1 ? (plot - 44) / (rows.length - 1) : 0;
  const x = (i) => (rows.length > 1 ? plot - 22 - i * step : plot / 2);
  const y = (v) => base - ((v - lo) / (hi - lo)) * (base - 12);
  const every = Math.ceil(80 / (step || 80));
  return (
    <div className="chart" ref={ref}>
      <svg height={height} role="group">
        {all.map((t) => (
          <g key={t}>
            <line className="grid-line" x1={0} x2={plot} y1={y(t)} y2={y(t)} />
            <text x={width} y={y(t) + 4} textAnchor="end">{num(t)}</text>
          </g>
        ))}
        {rows.map((r, i) => i % every === 0 && <text key={i} x={x(i)} y={height - 7} textAnchor="middle">{cut(r.short ?? r.label, 14)}</text>)}
        {series.map((s) => {
          let pen = false;
          const d = rows.map((r, i) => {
            if (r.values[s.key] == null) { pen = false; return ''; }
            const cmd = `${pen ? 'L' : 'M'}${x(i)},${y(r.values[s.key])}`;
            pen = true;
            return cmd;
          }).join('');
          return (
            <g key={s.key}>
              <path d={d} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
              {rows.map((r, i) => r.values[s.key] != null && (
                <circle key={i} cx={x(i)} cy={y(r.values[s.key])} r={4.5} fill={s.color} stroke="var(--surface)" strokeWidth={2} />
              ))}
            </g>
          );
        })}
        {rows.map((row, i) => (
          <rect key={i} className="hit" x={x(i) - Math.max(22, step / 2)} y={0} width={Math.max(44, step)} height={base}
            {...hitProps(row, series, unit, () => setTip({ row, x: Math.min(Math.max(x(i), 80), width - 80), y: 44 }), () => setTip(null))} />
        ))}
      </svg>
      <Tip tip={tip} series={series} unit={unit} />
    </div>
  );
}

/* ───────────────────────── מסגרת: גרף, נתונים וייצוא ───────────────────────── */

/** שומר את הגרף כתמונה. הצבעים מגיעים ממשתני CSS, ולכן נצרבים לתוך העותק. */
async function savePng(svg, title, legend) {
  const { width, height } = svg.getBoundingClientRect();
  const css = getComputedStyle(document.documentElement);
  const ink = css.getPropertyValue('--ink').trim();
  const copy = svg.cloneNode(true);
  const from = svg.querySelectorAll('*');
  copy.querySelectorAll('*').forEach((node, i) => {
    const style = getComputedStyle(from[i]);
    for (const p of ['fill', 'stroke', 'stroke-width', 'stroke-dasharray', 'font-size', 'font-weight']) node.style.setProperty(p, style.getPropertyValue(p));
    node.style.fontFamily = 'Arial, sans-serif';
  });
  copy.querySelectorAll('.hit').forEach((n) => n.remove());
  copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  copy.setAttribute('width', width);
  copy.setAttribute('height', height);
  const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(copy)], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    await new Promise((resolve, reject) => { img.onload = resolve; img.onerror = reject; img.src = url; });
    const pad = 24;
    const head = legend.length > 1 ? 66 : 44;
    const canvas = document.createElement('canvas');
    canvas.width = (width + pad * 2) * 2;
    canvas.height = (height + pad * 2 + head) * 2;
    const g = canvas.getContext('2d');
    g.scale(2, 2);
    g.fillStyle = css.getPropertyValue('--surface').trim();
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.direction = 'rtl';
    g.textAlign = 'right';
    g.fillStyle = ink;
    g.font = '600 17px "IBM Plex Sans Hebrew", Arial';
    g.fillText(title, width + pad, pad + 14);
    if (legend.length > 1) {
      let x = width + pad;
      g.font = '13px "IBM Plex Sans Hebrew", Arial';
      for (const s of legend) {
        g.fillStyle = css.getPropertyValue(s.color.replace(/var\((.+)\)/, '$1')).trim() || s.color;
        g.fillRect(x - 10, pad + 32, 10, 10);
        g.fillStyle = ink;
        g.fillText(s.label, x - 16, pad + 42);
        x -= g.measureText(s.label).width + 38;
      }
    }
    g.drawImage(img, pad, pad + head, width, height);
    const blob = await new Promise((resolve) => { canvas.toBlob(resolve, 'image/png'); });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${title}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * גרף עם פתיחת הנתונים וייצוא.
 *
 * @param {'bars'|'columns'|'lines'} type
 * @param {{path: string, query?: object, filename: string}} [data]  קובץ האקסל של אותו דוח
 * @param {React.ReactNode} [table]  טבלה מפורטת במקום זו שנגזרת מהגרף
 */
export function ChartPanel({ title, subtitle, type = 'bars', rows, series, unit = '', data, table, labelName = '', className = '', limit = 12, empty, ...chart }) {
  const toast = useToast();
  const ref = useRef(null);
  const [asTable, setAsTable] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const Chart = { bars: Bars, columns: Columns, lines: Lines }[type];
  const shown = type === 'bars' && !expanded ? rows.slice(0, limit) : rows;
  const run = (fn) => Promise.resolve().then(fn).catch((err) => toast.error(err instanceof Error ? err : new Error('הייצוא נכשל')));
  const columns = chart.target ? [...series, chart.target] : series;

  return (
    <section className={`panel ${className}`} ref={ref}>
      <div className="panel-head">
        <div><h2>{title}</h2>{subtitle && <p className="small muted">{subtitle}</p>}</div>
        {rows.length > 0 && (
          <div className="row" style={{ gap: 4 }}>
            <button type="button" className="btn btn-sm btn-ghost" aria-pressed={asTable} onClick={() => setAsTable((v) => !v)}>
              {asTable ? <><BarChart3 /> גרף</> : <><Table2 /> נתונים</>}
            </button>
            <Menu label={`ייצוא: ${title}`} className="btn btn-sm btn-ghost" trigger={<><Download /> ייצוא</>} items={[
              { label: 'הגרף כתמונה', disabled: asTable, onClick: () => run(() => savePng(ref.current.querySelector('.chart svg'), title, series)) },
              data && { label: 'הנתונים לאקסל', onClick: () => run(() => download(data.path, data.query, data.filename)) },
            ]} />
          </div>
        )}
      </div>
      {!rows.length ? <Empty icon="📊" title="אין נתונים להצגה" text={empty ?? 'נסה/י טווח תאריכים או אתר אחר.'} /> : asTable ? (
        <div className="table-wrap" style={{ maxHeight: 460, overflow: 'auto' }}>
          {table ?? (
            <table className="table">
              <thead><tr><th>{labelName}</th>{columns.map((s) => <th key={s.key}>{s.label}</th>)}</tr></thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={r.id ?? i}><td>{r.label}</td>{columns.map((s) => <td key={s.key} className="tnum">{num(r.values[s.key])}{r.values[s.key] == null ? '' : unit}</td>)}</tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      ) : (
        <div className="panel-body">
          {columns.length > 1 && (
            <div className="chart-legend">{columns.map((s) => <span key={s.key}><i style={s.color ? { background: s.color } : { height: 0, borderBlockStart: '2px dashed var(--muted)', borderRadius: 0, width: 14 }} />{s.label}</span>)}</div>
          )}
          <Chart rows={shown} series={series} unit={unit} {...chart} />
          {type === 'bars' && rows.length > limit && (
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => setExpanded((v) => !v)}>
              {expanded ? 'הצגת הראשונים בלבד' : `הצגת כל ה־${rows.length}`}
            </button>
          )}
        </div>
      )}
    </section>
  );
}
