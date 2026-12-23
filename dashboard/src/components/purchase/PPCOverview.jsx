import { AlertTriangle, Calendar, ChevronDown, ChevronUp, Clock, Package, Truck, Zap } from 'lucide-react';
import { summarizeDeliveryOverview } from '../../utils/ppcData';

export default function PPCOverview({ items, phases, status, onStatusChange, urgentOnly, onUrgentToggle, onReset, entriesExpanded, onEntriesToggle }) {
  const summary = summarizeDeliveryOverview(items, phases);
  const cards = [
    { id: 'open', label: 'Open PO Items', value: summary.open, note: `${summary.ordered} pcs ordered`, icon: Package, tone: 'neutral' },
    { id: 'overdue', label: 'CDD Overdue', value: summary.overdue, note: 'Past delivery date', icon: AlertTriangle, tone: 'overdue' },
    { id: 'today', label: 'CDD Today', value: summary.today, note: 'Due today', icon: Calendar, tone: 'today' },
    { id: 'due_7', label: 'Next 7 Days', value: summary.next7, note: 'Tomorrow through day 7', icon: Clock, tone: 'soon' },
    { id: 'ready', label: 'Ready for Delivery', value: summary.ready, note: `${summary.readyQty} pcs ready`, icon: Truck, tone: 'ready' },
  ];
  return (
    <section className="ppc-overview" aria-label="Delivery overview">
      <div className="ppc-kpi-row">
        {cards.map(({ id, label, value, note, icon: Icon, tone }) => (
          <button key={id} type="button" className={`ppc-kpi ppc-status-${tone}${status === id ? ' selected' : ''}`} aria-pressed={status === id} aria-expanded={status === id && entriesExpanded} aria-controls="ppc-overview-job-results" onClick={() => onStatusChange(id)}>
            <span className="ppc-kpi-title"><span>{label}</span><Icon size={16} aria-hidden="true" /></span>
            <span className="ppc-kpi-value"><strong>{value}</strong></span><small>{note}</small>
          </button>
        ))}
      </div>
      <div className="ppc-overview-tools">
        <button type="button" className={`ppc-urgent-filter${urgentOnly ? ' selected' : ''}`} aria-pressed={urgentOnly} onClick={onUrgentToggle}><Zap size={14} aria-hidden="true" /> Urgent only</button>
        <button type="button" className="ppc-overview-reset" onClick={onReset}>Reset filters</button>
        <button type="button" className="ppc-overview-entries-toggle" aria-expanded={entriesExpanded} aria-controls="ppc-overview-job-results" onClick={onEntriesToggle}>{entriesExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}{entriesExpanded ? 'Collapse PO entries' : 'Expand PO entries'}</button>
      </div>

    </section>
  );
}
