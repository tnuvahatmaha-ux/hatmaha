import { DecisionButtons } from '../../components/decisions.jsx';
import { Drawer, Empty, Tag } from '../../components/ui/index.jsx';
import { Person } from '../../components/layout/AppLayout.jsx';
import { STATUS_NAMES, dayName, fmtDate, fmtDateTime, statusTone } from '../../lib/format.js';
import { hoursText, undecided } from './board.js';

const VALUE_NAMES = { cannot: 'לא יכול', prefer_not: 'מעדיף שלא' };

/**
 * האילוצים והזמינות מתוך הלוח, עם אישור ודחייה במקום.
 * date — יום אחד; בלעדיו כל השבוע.
 */
export function DayRequestsDrawer({ board, date, onClose, onChanged }) {
  const names = new Map(board.people.map((p) => [p.id, p.full_name]));
  const constraints = board.constraints.filter((c) => names.has(c.user_id) && (!date || c.constraint_date === date));
  const cellsOf = (d) => board.availability.filter((c) => c.declaration_id === d.id && c.value !== 'can');
  const declarations = (board.declarations ?? []).filter(
    (d) => names.has(d.user_id) && (!date || cellsOf(d).some((c) => c.cell_date === date)));

  return (
    <Drawer title={date ? `אילוצים וזמינות · ${dayName(date)} ${fmtDate(date)}` : 'אילוצים וזמינות לשבוע'} onClose={onClose}
      footer={<button type="button" className="btn" onClick={onClose}>סגירה</button>}>
      {!constraints.length && !declarations.length && <Empty icon="✓" title="אין אילוצים או הגשות זמינות" />}

      {constraints.map((c) => (
        <Item key={c.id} name={names.get(c.user_id)} status={c.status} note={c.note} answer={c.decision_note}
          sub={`${c.type_name} · ${dayName(c.constraint_date)} ${fmtDate(c.constraint_date)} · ${hoursText(c.start_time, c.end_time)}`}>
          {c.canDecide && c.status === 'submitted' && (
            <DecisionButtons kind={c.pending_exception_id ? 'exceptions' : 'requests'} ids={[c.pending_exception_id ?? c.id]}
              name={names.get(c.user_id)} onDone={onChanged} />
          )}
        </Item>
      ))}

      {declarations.map((d) => (
        <Item key={d.id} name={names.get(d.user_id)} status={d.status} note={d.note} answer={d.decision_note}
          sub={`זמינות לשבוע${d.submitted_at ? ` · הוגשה ${fmtDateTime(d.submitted_at)}` : ''}`}>
          <dl className="facts small" style={{ marginBlock: 6 }}>
            {board.days.map((day) => {
              const cells = cellsOf(d).filter((c) => c.cell_date === day);
              if (!cells.length) return null;
              return [
                <dt key={`${day}-t`}>{dayName(day)}</dt>,
                <dd key={day}>{cells.map((c) => `${VALUE_NAMES[c.value]} ${hoursText(c.start_time, c.end_time)}`).join(', ')}</dd>,
              ];
            })}
          </dl>
          {!cellsOf(d).length && <p className="small muted">זמין בכל השבוע</p>}
          {d.canDecide && undecided(d) && (
            <DecisionButtons kind="availability" ids={[d.id]} name={names.get(d.user_id)} onDone={onChanged} />
          )}
        </Item>
      ))}
    </Drawer>
  );
}

function Item({ name, sub, status, note, answer, children }) {
  return (
    <div style={{ paddingBlock: 12, borderBlockEnd: '1px solid var(--line-soft)' }}>
      <div className="row" style={{ justifyContent: 'space-between', marginBlockEnd: 6 }}>
        <Person name={name} sub={sub} />
        <Tag tone={statusTone(status)}>{status === 'ok' ? 'הוגשה' : STATUS_NAMES[status] ?? status}</Tag>
      </div>
      {note && <p className="small" style={{ marginBlockEnd: 6 }}>״{note}״</p>}
      {answer && <p className="small muted" style={{ marginBlockEnd: 6 }}>הערת ההחלטה: {answer}</p>}
      {children}
    </div>
  );
}
