import { useState } from 'react';
import { ArrowUpRight, ChevronDown, ChevronUp, Clock3 } from 'lucide-react';
import { compareOrderPriority, getDeliveryStatus, getPhaseAllocations, getPhaseCompletion, getPhaseRisk, getPhaseTiming, getCurrentPhaseRoute, groupSearchResults, isReadyForDelivery } from '../../utils/ppcData';

const normalize = (value) => (value || '').replace(/[\s-]+/g, '').toLowerCase();

const dateLabel = (value, includeTime = false) => {
  if (!value) return 'Not recorded';
  const date = new Date(includeTime ? value : `${value}T12:00:00`);
  if (Number.isNaN(date.getTime())) return 'Not recorded';
  return date.toLocaleString(undefined, { day: '2-digit', month: 'short', year: 'numeric', ...(includeTime ? { hour: '2-digit', minute: '2-digit' } : {}) });
};

export default function PPCSearchSummary({ query, items, phases, loading, error, onOpenItem, title = 'Search results', expanded: controlledExpanded, onExpandedChange, showToggle = true, id }) {
  const [internalExpanded, setInternalExpanded] = useState(true);
  const expanded = controlledExpanded ?? internalExpanded;
  const setExpanded = onExpandedChange || setInternalExpanded;
  const [selected, setSelected] = useState(undefined);
  const { active, delivered, isPersonSearch } = groupSearchResults(query ? items : [...items].sort(compareOrderPriority), query);
  const selectedId = selected === undefined ? active[0]?.id : selected;
  const renderItem = (item) => {
        const route = getCurrentPhaseRoute(item);
        const owner = route?.responsible_person?.trim() || item.responsible_person?.trim() || 'Unassigned';
        const vendor = route?.vendor_names?.join(', ') || route?.vendor_name || item.vendor_name || 'In-house';
        const delivery = getDeliveryStatus(item);
        const risk = getPhaseRisk(item);
        const timing = getPhaseTiming(item);
        const completion = getPhaseCompletion(item);
        const allocations = getPhaseAllocations(item, phases);
        const currentIndex = (item.phase_routes || []).findIndex((step) => step.id === route?.id);
        const next = currentIndex >= 0 ? item.phase_routes[currentIndex + 1] : null;
        const matchedAssignments = query ? (item.phase_routes || []).filter((step) => normalize(step.responsible_person).includes(normalize(query))) : [];
        const directMatch = Boolean(query) && normalize(item.responsible_person).includes(normalize(query));
        const matchingNames = [...new Set([...matchedAssignments.map((step) => step.responsible_person), ...(directMatch ? [item.responsible_person] : [])])];
        const isOpen = selectedId === item.id;
        const ready = isReadyForDelivery(item);
        const completePercent = item.ordered_qty > 0 ? Math.min(100, Math.round(completion.completed / item.ordered_qty * 100)) : 0;
        return <article className={`ppc-search-job${isOpen ? ' is-open' : ''}`} key={item.id}>
          <button type="button" className="ppc-search-job-toggle" onClick={() => setSelected(isOpen ? null : item.id)} aria-expanded={isOpen} aria-controls={`ppc-job-summary-${item.id}`}>
            <div className="ppc-search-job-identity"><div><strong>{item.drawing_number}</strong><span>{item.item_name}</span>{item.is_urgent && <span className="ppc-status-badge ppc-status-urgent">Urgent</span>}</div><small>{item.client_name} · {item.po_number}{item.line_number ? ` / Line ${item.line_number}` : ''}</small>{matchingNames.length > 0 && <small className="ppc-search-person-match">Assigned to {matchingNames.join(', ')}{matchedAssignments.length ? ` · ${matchedAssignments.map((step) => step.phase_name).join(', ')}` : ''}</small>}</div>
            <div className="ppc-search-job-quick"><strong>{item.phase_name || 'Not assigned'}</strong><span>{owner}</span></div>
            <div className="ppc-search-job-statuses">{risk && ['overdue', 'today', 'soon'].includes(risk.tone) && <span className={`ppc-status-badge ppc-status-${risk.tone}`}>{risk.label}</span>}<span className={`ppc-status-badge ppc-status-${delivery.tone}`}>{delivery.label}</span></div>{isOpen ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
          </button>
          {isOpen && <div className="ppc-search-job-content" id={`ppc-job-summary-${item.id}`}>
            {matchedAssignments.length > 0 && <div className="ppc-search-matched-assignments"><span className="ppc-search-label">Matching responsibilities</span>{matchedAssignments.map((step) => {
              const activeQty = allocations.find((entry) => entry.routeId != null ? entry.routeId === step.id : entry.id === step.phase)?.qty || 0;
              const state = item.phase_is_terminal || step.completed_qty >= item.ordered_qty ? 'Complete' : activeQty > 0 ? `${activeQty} pcs active` : step.entered_qty === 0 ? 'Waiting' : 'No active quantity';
              return <span className="ppc-search-allocation" key={step.id || step.phase}><strong>{step.responsible_person}</strong> · {step.phase_name} · {state}</span>;
            })}</div>}
            <div className="ppc-search-job-current">
              <div><span className="ppc-search-label">Current location</span><strong>{item.phase_name || 'Not assigned'}</strong><small>{vendor}</small></div>
              <div><span className="ppc-search-label">Responsible person</span><strong>{owner}</strong>{risk && <small><span className={`ppc-status-badge ppc-status-${risk.tone}`}>{risk.label}</span></small>}</div>
              <div><span className="ppc-search-label">{item.phase_is_terminal ? 'Order quantity' : ready ? 'Ready for dispatch' : 'Phase completion'}</span><strong>{item.phase_is_terminal ? `${item.ordered_qty} pcs` : `${ready ? item.received_qty : completion.completed} / ${item.ordered_qty} pcs`}</strong>{!item.phase_is_terminal && !ready && <><div className="ppc-search-qty-track" role="meter" aria-label="Phase quantity completed" aria-valuemin={0} aria-valuemax={100} aria-valuenow={completePercent}><span style={{ width: `${completePercent}%` }} /></div><small>{completePercent}% completed{timing.time_used_percent != null ? ` · ${Math.round(timing.time_used_percent)}% time used` : ''}</small></>}</div>
            </div>
            <div className="ppc-search-job-dates">
              <div><span className="ppc-search-label">Order added</span><strong>{dateLabel(item.created_at, true)}</strong></div>
              <div><span className="ppc-search-label">Entered phase</span><strong>{dateLabel(item.phase_entered_at, true)}</strong><small>{timing.elapsed_days == null ? 'Entry date unavailable' : `${timing.elapsed_days} calendar days elapsed`}</small></div>
              <div><span className="ppc-search-label">Planned move</span><strong>{item.phase_deadline ? dateLabel(item.phase_deadline) : 'Not planned'}</strong><small>{item.phase_is_terminal || ready ? 'No production move pending' : next ? `Next: ${next.phase_name}` : 'Phase completion deadline'}</small></div>
              <div><span className="ppc-search-label">Customer CDD</span><strong>{item.delivery_date ? dateLabel(item.delivery_date) : 'Not set'}</strong><small>{delivery.label}</small></div>
            </div>
            {allocations.length > 1 && <div className="ppc-search-job-splits"><span className="ppc-search-label">Quantity split</span>{allocations.map((allocation) => {
              const step = (item.phase_routes || []).find((entry) => allocation.routeId != null ? entry.id === allocation.routeId : entry.phase === allocation.id);
              return <span className="ppc-search-allocation" key={allocation.routeId ?? allocation.id}><strong>{allocation.name}</strong> {allocation.qty} pcs{step?.responsible_person ? ` · ${step.responsible_person}` : ''}</span>;
            })}</div>}
            <div className="ppc-search-job-footer"><span><Clock3 size={12} aria-hidden="true" />{timing.allocated_days == null ? 'Phase duration not planned' : `${timing.allocated_days} calendar days allocated`}</span><button type="button" className="ppc-source-link" onClick={() => onOpenItem(item.id)}>Open full details <ArrowUpRight size={13} aria-hidden="true" /></button></div>
          </div>}
        </article>;
  };
  return <section id={id} className="ppc-search-summary" aria-label={`${title} job summaries`} aria-busy={loading}>
    <div className="ppc-search-summary-heading"><div><strong>{title}{query && <span>“{query}”</span>}</strong><small role="status" aria-live="polite">{loading ? 'Searching…' : error ? 'Search unavailable' : `${active.length} active · ${delivered.length} delivered`}</small>{!loading && !error && isPersonSearch && active.length > 1 && <span className="ppc-search-priority-hint">Critical work first</span>}</div>{showToggle && <button type="button" onClick={() => setExpanded((value) => !value)} aria-expanded={expanded} aria-controls="ppc-search-job-list">{expanded ? 'Collapse' : 'Expand'}{expanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}</button>}</div>
    {expanded && <div id="ppc-search-job-list" className="ppc-search-job-list">
      {error && <p role="alert" className="ppc-search-empty">{error}</p>}
      {!loading && !error && items.length === 0 && <p className="ppc-search-empty">No PO entries match the selected filters.</p>}
      {!loading && !error && <>
        {active.map(renderItem)}
        {delivered.length > 0 && <details className="ppc-search-delivered"><summary><span>Delivered ({delivered.length})</span><small>Show completed orders</small></summary><div>{delivered.map(renderItem)}</div></details>}
      </>}
    </div>}
  </section>;
}
