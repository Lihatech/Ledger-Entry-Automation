import { useMemo, useState } from 'react';
import { Bell, ChevronLeft, ChevronRight, Loader2, Pencil, History, Plus } from 'lucide-react';
import { compareOrderPriority, filterOrderEntries, getDeliveryStatus, getOrderTone, getPhaseCompletion, getPhaseTiming, isReadyForDelivery } from '../../utils/ppcData';

const dateLabel = (value) => value ? new Date(`${value}T12:00:00`).toLocaleDateString('en-GB') : 'Not set';
const ownerOf = (item) => (item.phase_routes || []).find((step) => step.phase === item.current_phase)?.responsible_person?.trim() || item.responsible_person?.trim() || 'Unassigned';

export default function PPCOrdersTable({ items, phases, loading, filterKey, onOpenItem, onEdit, onReminder, onPhaseQty, onHistory, urgentOnly = false, onUrgentChange }) {
  const [status, setStatus] = useState('open');
  const [phase, setPhase] = useState('');
  const [timing, setTiming] = useState('');
  const urgent = urgentOnly;
  const [sort, setSort] = useState('priority');
  const [pageSize, setPageSize] = useState(25);
  const [pageState, setPageState] = useState({ key: '', page: 1 });
  const key = JSON.stringify([filterKey, status, phase, timing, urgent, sort, pageSize]);
  const rows = useMemo(() => {
    const result = filterOrderEntries(items, { status, phase, timing, urgent });
    return result.sort((a, b) => sort === 'cdd' ? (a.delivery_date || '9999').localeCompare(b.delivery_date || '9999')
      : sort === 'customer' ? (a.client_name || '').localeCompare(b.client_name || '') || compareOrderPriority(a, b)
      : sort === 'person' ? ownerOf(a).localeCompare(ownerOf(b)) || compareOrderPriority(a, b)
      : compareOrderPriority(a, b));
  }, [items, status, phase, timing, urgent, sort]);
  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  const page = Math.min(pageState.key === key ? pageState.page : 1, pages);
  const start = (page - 1) * pageSize;
  const visible = rows.slice(start, start + pageSize);
  return <section className="ppc-orders-table-panel" aria-label="Purchase order entries" aria-busy={loading}>
    <div className="ppc-orders-table-heading"><div><h2>Orders</h2><p>{rows.length} matching lines · {items.length} total in current search</p></div></div>
    <div className="ppc-orders-table-filters">
      <label>Delivery status<select value={status} onChange={(event) => setStatus(event.target.value)}><option value="open">Open orders</option><option value="all">All orders</option><option value="overdue">CDD overdue</option><option value="today">CDD due today</option><option value="soon">CDD in 1–7 days</option><option value="ready">Ready for delivery</option><option value="delivered">Delivered</option></select></label>
      <label>Phase<select value={phase} onChange={(event) => setPhase(event.target.value)}><option value="">All phases</option>{phases.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}</select></label>
      <label>Phase timing<select value={timing} onChange={(event) => setTiming(event.target.value)}><option value="">All timing states</option><option value="overdue">Overdue</option><option value="today">Due today</option><option value="warning">75%+ time used</option><option value="normal">Within plan</option><option value="unplanned">Not planned</option><option value="completed">Complete</option></select></label>
      <label>Sort by<select value={sort} onChange={(event) => setSort(event.target.value)}><option value="priority">Critical first</option><option value="cdd">Customer delivery date</option><option value="customer">Customer</option><option value="person">Responsible person</option></select></label>
      <label className="ppc-orders-urgent"><input type="checkbox" checked={urgent} onChange={(event) => onUrgentChange(event.target.checked)} />Urgent only</label>
      <button type="button" onClick={() => { setStatus('open'); setPhase(''); setTiming(''); onUrgentChange(false); setSort('priority'); }}>Reset table filters</button>
    </div>
    {loading ? <div className="ppc-orders-table-empty"><Loader2 size={19} className="animate-spin" />Loading orders…</div> : rows.length === 0 ? <div className="ppc-orders-table-empty">No orders match these filters.</div> : <div className="ppc-orders-table-scroll"><table className="ppc-orders-table"><caption className="ppc-visually-hidden">Purchase order lines with phase, responsibility, progress and deadlines</caption>
      <thead><tr><th scope="col" title="Urgent">U</th><th scope="col">PO / Line</th><th scope="col">Client</th><th scope="col">Drawing &amp; Item</th><th scope="col" title="Received quantity / ordered quantity">Total Qty</th><th scope="col">Delivery Date</th><th scope="col">Phase / Status</th><th scope="col" title="Current phase completed quantity / ordered quantity">Phase Qty</th><th scope="col">Vendor</th><th scope="col">Resp.</th><th scope="col">Actions</th></tr></thead>
      <tbody>{visible.map((item) => {
        const phaseTime = getPhaseTiming(item);
        const delivery = getDeliveryStatus(item);
        const completion = getPhaseCompletion(item);
        const route = (item.phase_routes || []).find((step) => step.phase === item.current_phase);
        const vendor = route?.vendor_names?.join(', ') || route?.vendor_name || item.vendor_name || 'In-house';
        const totalPct = item.ordered_qty > 0 ? Math.max(0, Math.min(100, item.received_qty / item.ordered_qty * 100)) : 0;
        const phasePct = item.ordered_qty > 0 ? Math.max(0, Math.min(100, completion.completed / item.ordered_qty * 100)) : 0;
        const phaseState = phaseTime.status === 'completed' ? 'Complete' : phaseTime.status === 'ready' ? 'Ready for dispatch'
          : phaseTime.status === 'unplanned' ? 'Not planned' : phaseTime.remaining_days < 0 ? `${Math.abs(phaseTime.remaining_days)}d late`
          : phaseTime.remaining_days === 0 ? 'Due today' : `${phaseTime.remaining_days}d left`;
        return <tr key={item.id} className={`ppc-order-row ppc-order-row-${getOrderTone(item)}`} tabIndex={0} aria-label={`Open PO ${item.po_number}, line ${item.line_number || '1'}`} onClick={(event) => { if (!event.target.closest('button')) onOpenItem(item.id); }} onKeyDown={(event) => { if (event.target === event.currentTarget && ['Enter', ' '].includes(event.key)) { event.preventDefault(); onOpenItem(item.id); } }}>
          <td>{item.is_urgent && <span className="ppc-orders-urgent-flag" title="Urgent order" aria-label="Urgent">U</span>}</td>
          <td><button type="button" className="ppc-source-link" onClick={() => onOpenItem(item.id)}>{item.po_number}</button>{item.line_number && <small>#{item.line_number}</small>}</td>
          <td>{item.client_name}</td>
          <td><strong>{item.drawing_number}</strong><small>{item.item_name}</small></td>
          <td title="Received / ordered"><strong>{item.received_qty || 0} / {item.ordered_qty}</strong><div className="ppc-orders-qty-track" role="meter" aria-label="Total received quantity" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(totalPct)} aria-valuetext={`${item.received_qty || 0} of ${item.ordered_qty} received`}><span style={{ width: `${totalPct}%` }} /></div></td>
          <td><strong>{dateLabel(item.delivery_date)}</strong><span className={`ppc-status-badge ppc-status-${delivery.tone}`}>{delivery.label}</span></td>
          <td><span className={`ppc-orders-phase-name${item.phase_is_terminal ? ' is-delivered' : isReadyForDelivery(item) ? ' is-ready' : ''}`}>{item.phase_name}</span><small className={`ppc-orders-phase-meta ppc-orders-phase-${phaseTime.status}`}>Day {item.days_in_phase ?? '—'} · {phaseState}</small>{!item.phase_is_terminal && !isReadyForDelivery(item) && phaseTime.time_used_percent != null && <small>{Math.round(phaseTime.time_used_percent)}% time used</small>}</td>
          <td title="Phase completed / ordered"><strong>{completion.completed} / {item.ordered_qty}</strong><div className="ppc-orders-qty-track is-phase" role="meter" aria-label="Phase quantity completed" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(phasePct)} aria-valuetext={`${completion.completed} of ${item.ordered_qty} completed in phase`}><span style={{ width: `${phasePct}%` }} /></div></td>
          <td>{vendor}</td><td>{ownerOf(item)}</td>
          <td><div className="ppc-orders-row-actions">{!item.phase_is_terminal && !isReadyForDelivery(item) && <button type="button" className="ppc-orders-phase-action" onClick={() => onPhaseQty(item)} aria-label={`Update phase quantity for ${item.po_number} line ${item.line_number || '1'}`}><Plus size={12} />Phase qty</button>}<div>{!item.phase_is_terminal && <button type="button" onClick={() => onReminder(item)} aria-label={`Remind owner of ${item.po_number} line ${item.line_number || '1'}`} title="Send reminder"><Bell size={14} /></button>}<button type="button" onClick={() => onHistory(item)} aria-label={`View history for ${item.po_number} line ${item.line_number || '1'}`} title="Phase history"><History size={14} /></button><button type="button" onClick={() => onEdit(item)} aria-label={`Edit ${item.po_number} line ${item.line_number || '1'}`} title="Edit order"><Pencil size={14} /></button></div></div></td>
        </tr>;
      })}</tbody>
    </table></div>}
    <div className="ppc-orders-table-pagination"><span>{rows.length ? `${start + 1}–${Math.min(start + pageSize, rows.length)} of ${rows.length}` : '0 entries'}</span><label>Rows<select aria-label="Rows per page" value={pageSize} onChange={(event) => setPageSize(Number(event.target.value))}><option value={25}>25</option><option value={50}>50</option><option value={100}>100</option></select></label><button type="button" aria-label="Previous orders page" disabled={page <= 1} onClick={() => setPageState({ key, page: page - 1 })}><ChevronLeft size={15} /></button><span>Page {page} of {pages}</span><button type="button" aria-label="Next orders page" disabled={page >= pages} onClick={() => setPageState({ key, page: page + 1 })}><ChevronRight size={15} /></button></div>
  </section>;
}
