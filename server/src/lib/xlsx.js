import ExcelJS from 'exceljs';

/**
 * קובצי אקסל מעוצבים: ימין לשמאל, כותרות קפואות וצבע קבוע לכל סוג משמרת.
 * אותם צבעים כמו במסך, כדי שמי שמכיר את הלוח יזהה את הקובץ.
 */

const DAY_NAMES = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
const CATEGORIES = [
  { id: 'morning', label: 'בוקר', head: 'FFF6DFA6', cell: 'FFFDF8E9' },
  { id: 'afternoon', label: 'ערב', head: 'FFF3C6A5', cell: 'FFFDF2EA' },
  { id: 'night', label: 'לילה', head: 'FFC3C9EC', cell: 'FFF1F2FB' },
];
const HEAD = 'FF0F5C5C';
const SOFT = 'FFE6F0EF';
const LINE = { style: 'thin', color: { argb: 'FFD3DEDD' } };
const BORDER = { top: LINE, bottom: LINE, left: LINE, right: LINE };

const fill = (argb) => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });

export function newWorkbook() {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'המטמיעון';
  wb.created = new Date();
  return wb;
}

/** שם גיליון חוקי: עד 31 תווים, בלי התווים שאקסל אוסר */
const sheetName = (name) => String(name).replace(/[\\/?*[\]:]/g, ' ').slice(0, 31).trim() || 'גיליון';

export const dayLabel = (iso) =>
  `${DAY_NAMES[new Date(`${iso}T12:00:00Z`).getUTCDay()]} ${iso.slice(8, 10)}.${iso.slice(5, 7)}`;

export function datesBetween(from, to) {
  const out = [];
  for (let d = new Date(`${from}T12:00:00Z`); d <= new Date(`${to}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) {
    out.push(d.toISOString().slice(0, 10));
  }
  return out;
}

/** גיליון טבלה רגיל מתוך שורות, כשהמפתחות הם הכותרות */
export function addTable(wb, name, rows, { title, note } = {}) {
  const top = title ? (note ? 3 : 2) : 0;
  const ws = wb.addWorksheet(sheetName(name), { views: [{ rightToLeft: true, state: 'frozen', ySplit: top + 1 }] });
  const columns = rows.length ? Object.keys(rows[0]) : ['אין נתונים'];

  if (title) {
    ws.getCell(1, 1).value = title;
    ws.getCell(1, 1).font = { bold: true, size: 14, color: { argb: HEAD } };
    if (note) ws.getCell(2, 1).value = note;
  }
  const head = ws.getRow(top + 1);
  columns.forEach((c, i) => {
    const cell = head.getCell(i + 1);
    cell.value = c;
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = fill(HEAD);
    cell.border = BORDER;
    cell.alignment = { vertical: 'middle', wrapText: true };
  });
  rows.forEach((r, ri) => {
    const row = ws.getRow(top + 2 + ri);
    columns.forEach((c, i) => {
      const cell = row.getCell(i + 1);
      cell.value = r[c] ?? '';
      cell.border = BORDER;
      cell.alignment = { vertical: 'top', wrapText: true };
    });
  });
  columns.forEach((c, i) => {
    const longest = Math.max(c.length, ...rows.slice(0, 200).map((r) => Math.max(...String(r[c] ?? '').split('\n').map((l) => l.length))));
    ws.getColumn(i + 1).width = Math.min(48, Math.max(11, longest + 3));
  });
  if (rows.length) {
    ws.autoFilter = { from: { row: top + 1, column: 1 }, to: { row: top + 1, column: columns.length } };
  }
  return ws;
}

/**
 * מטריצה: תחומים (או מיקומים, או אנשים) בצד, וימים × משמרות בכותרת.
 *
 * @param {Array<{date: string, category: string, text: string}>} entries
 * @param {string} key  השדה שלפיו נבנות השורות
 */
export function addShiftMatrix(wb, { name, title, note, days, entries, key = 'domain', keyLabel = 'תחום', extraRows = [] }) {
  // בכל יום מוצגות רק המשמרות שיש בו, ולפחות אחת כדי שהיום לא ייעלם
  const columns = days.flatMap((day) => {
    const used = CATEGORIES.filter((c) => entries.some((e) => e.date === day && e.category === c.id));
    return (used.length ? used : [CATEGORIES[0]]).map((category) => ({ day, category }));
  });
  const names = [...new Set(entries.map((e) => e[key] || 'כללי'))]
    .sort((a, b) => (a === 'כללי') - (b === 'כללי') || a.localeCompare(b, 'he'));

  const noteRows = note ? 1 : 0;
  const headRow = 2 + noteRows;
  const ws = wb.addWorksheet(sheetName(name), {
    views: [{ rightToLeft: true, state: 'frozen', xSplit: 1, ySplit: headRow + 1 }],
    pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9 },
  });

  const lastCol = columns.length + 1;
  ws.mergeCells(1, 1, 1, lastCol);
  ws.getCell(1, 1).value = title;
  ws.getCell(1, 1).font = { bold: true, size: 15, color: { argb: HEAD } };
  ws.getRow(1).height = 26;
  if (note) {
    ws.mergeCells(2, 1, 2, lastCol);
    ws.getCell(2, 1).value = `הערה לשבוע: ${note}`;
    ws.getCell(2, 1).alignment = { wrapText: true, vertical: 'top' };
    ws.getCell(2, 1).fill = fill(SOFT);
    ws.getRow(2).height = 18 * Math.min(6, note.split('\n').length + Math.floor(note.length / 120));
  }

  ws.mergeCells(headRow, 1, headRow + 1, 1);
  const corner = ws.getCell(headRow, 1);
  corner.value = keyLabel;
  corner.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  corner.fill = fill(HEAD);
  corner.alignment = { vertical: 'middle' };

  let col = 2;
  for (const day of days) {
    const span = columns.filter((c) => c.day === day).length;
    if (span > 1) ws.mergeCells(headRow, col, headRow, col + span - 1);
    const cell = ws.getCell(headRow, col);
    cell.value = dayLabel(day);
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = fill(HEAD);
    cell.alignment = { horizontal: 'center' };
    cell.border = BORDER;
    col += span;
  }
  columns.forEach((c, i) => {
    const cell = ws.getCell(headRow + 1, i + 2);
    cell.value = c.category.label;
    cell.font = { bold: true };
    cell.fill = fill(c.category.head);
    cell.alignment = { horizontal: 'center' };
    cell.border = BORDER;
    ws.getColumn(i + 2).width = columns.length > 14 ? 19 : 25;
  });
  ws.getColumn(1).width = 22;

  const rows = [
    ...names.map((n) => ({ label: n, of: (c) => entries.filter((e) => (e[key] || 'כללי') === n && e.date === c.day && e.category === c.category.id) })),
    ...extraRows.map((r) => ({
      label: r.label,
      of: (c) => (columns.find((x) => x.day === c.day) === c ? r.entries.filter((e) => e.date === c.day) : []),
    })),
  ];
  rows.forEach((r, ri) => {
    const row = ws.getRow(headRow + 2 + ri);
    const label = row.getCell(1);
    label.value = r.label;
    label.font = { bold: true };
    label.fill = fill(SOFT);
    label.border = BORDER;
    label.alignment = { vertical: 'top', wrapText: true };
    let lines = 1;
    columns.forEach((c, i) => {
      const cell = row.getCell(i + 2);
      const text = r.of(c).map((e) => e.text).join('\n');
      cell.value = text;
      cell.alignment = { vertical: 'top', wrapText: true };
      cell.border = BORDER;
      if (text) cell.fill = fill(c.category.cell);
      lines = Math.max(lines, text.split('\n').reduce((s, l) => s + Math.max(1, Math.ceil(l.length / 24)), 0));
    });
    row.height = Math.min(400, Math.max(20, lines * 15 + 4));
  });
  if (!rows.length) ws.getCell(headRow + 2, 1).value = 'אין שיבוצים';
  return ws;
}

export async function sendXlsx(res, filename, wb) {
  const buffer = await wb.xlsx.writeBuffer();
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="export.xlsx"; filename*=UTF-8''${encodeURIComponent(filename)}`,
  );
  res.send(Buffer.from(buffer));
}
