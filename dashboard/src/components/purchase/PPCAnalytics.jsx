import { useMemo, useState } from 'react';
import { BarChart3, ChevronDown, ChevronUp } from 'lucide-react';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend } from 'recharts';
import { buildPPCAnalytics, getPhaseAllowance, getPhaseTiming, getPhaseRisk } from '../../utils/ppcData';

const SERIES = [
  ['overdue', 'CDD overdue', '#dc2626'],
  ['today', 'CDD today', '#ea580c'],
  ['soon', 'CDD in 1-7d', '#eab308'],
  ['later', 'CDD after 7d', '#93c5fd'],
  ['unknown', 'CDD not set', '#64748b'],
];
const TICK = { fontSize: 11, fill: '#475569' };
const shorten = (name) => name.length > 20 ? `${name.slice(0, 19)}...` : name;
const STATUS_COLUMNS = [['name', 'Name'], ['overdue', 'CDD overdue'], ['today', 'CDD today'], ['soon', 'CDD in 1-7d'], ['later', 'CDD after 7d'], ['unknown', 'CDD not set'], ['total', 'Total']];

function EmptyChart({ message }) {
  return <div className="ppc-analytics-empty">{message}</div>;
}

function ChartPanel({ title, subtitle, data, columns, children, emptyMessage = 'No open items match these filters.', wide = false, onSelect, selectedName }) {
  return (
    <section className={`ppc-analytics-card${wide ? ' ppc-analytics-card-wide' : ''}`} aria-label={title}>
      <h3>{title}</h3>
      <p className="ppc-analytics-subtitle">{subtitle}</p>
      {data.length ? children : <EmptyChart message={emptyMessage} />}
      <details className="ppc-chart-data">
        <summary>View chart data ({data.length} rows)</summary>
        <div className="ppc-chart-data-scroll">
          <table>
            <caption className="ppc-visually-hidden">{title}</caption>
            <thead><tr>{columns.map(([key, label]) => <th key={key} scope="col">{label}</th>)}</tr></thead>
            <tbody>{data.map((row) => <tr key={row.name}>{columns.map(([key]) => <td key={key}>{key === 'name' && onSelect ? <button type="button" className="ppc-source-link" aria-pressed={selectedName === row.name} onClick={() => onSelect(row)}>{row.name}</button> : row[key] ?? 'Not recorded'}</td>)}</tr>)}</tbody>
          </table>
        </div>
      </details>
    </section>
  );
}

function StatusChart({ data, unit }) {
  const displayed = data.slice(0, 8);
  return (
    <div className="ppc-rechart" style={{ height: Math.max(250, displayed.length * 30 + 75) }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={displayed} layout="vertical" accessibilityLayer margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" horizontal={false} />
          <XAxis type="number" allowDecimals={false} tick={TICK} />
          <YAxis type="category" dataKey="name" width={115} tick={TICK} tickFormatter={shorten} />
          <Tooltip formatter={(value, name) => [`${value} ${unit}`, name]} cursor={{ fill: '#f1f5f9' }} />
          <Legend wrapperStyle={{ fontSize: 11 }} />
          {SERIES.map(([key, label, color]) => <Bar key={key} dataKey={key} name={label} stackId="status" fill={color} maxBarSize={24} />)}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

function ColumnChart({ data, dataKey, label, color, unit = 'items' }) {
  return (
    <div className="ppc-rechart" style={{ height: 250 }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} accessibilityLayer margin={{ top: 12, right: 16, left: -15, bottom: 5 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" vertical={false} />
          <XAxis dataKey="name" tick={TICK} />
          <YAxis allowDecimals={false} tick={TICK} />
          <Tooltip formatter={(value) => [`${value} ${unit}`, label]} cursor={{ fill: '#f1f5f9' }} />
          <Legend wrapperStyle={{ fontSize: 11 }} />
          <Bar dataKey={dataKey} name={label} fill={color} radius={[4, 4, 0, 0]} maxBarSize={45} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export default function PPCAnalytics({ items, phases, view, updatedAt, onOpenItem, punctuality }) {
  const [expanded, setExpanded] = useState(true);
  const [selection, setSelection] = useState({ aging: null, vendors: null });
  const selectGroup = (kind, entry) => {
    const row = entry?.payload || entry;
    if (row?.name) setSelection((current) => ({ ...current, [kind]: row.name }));
  };
  const drilldown = (kind, groups) => {
    const group = groups.find((row) => row.name === selection[kind]);
    if (!group) return null;
    const ids = new Set(group.orderIds);
    const records = items.filter((item) => ids.has(item.id));
    return <ChartOrders group={group} records={records} phases={phases} kind={kind} onOpenItem={onOpenItem} onClose={() => setSelection((current) => ({ ...current, [kind]: null }))} />;
  };
  const data = useMemo(() => buildPPCAnalytics(items, phases), [items, phases]);
  const vendorDates = data.vendors.filter((vendor) => vendor.ageCount > 0);
  const dateLabel = updatedAt ? new Date(updatedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : 'Waiting for data';
  const panels = {
    customers: (
      <ChartPanel key="customers" title="Customer delivery commitments" subtitle="Open order lines by CDD, not a prediction of on-time delivery. Top 8 customers; all totals below." data={data.customers} columns={STATUS_COLUMNS}>
        <StatusChart data={data.customers} unit="items" />
      </ChartPanel>
    ),
    schedule: (
      <ChartPanel key="schedule" title="Upcoming delivery schedule" subtitle="Open order lines due in the next 28 days, in seven-day windows from today. Backlog and missing CDDs are excluded." data={data.weeks.some((week) => week.items > 0) ? data.weeks : []} columns={[["name", "Days from today"], ["items", "Order lines"], ["pieces", "Ordered pieces"]]} emptyMessage="No open deliveries scheduled in the next 28 days.">
        <ColumnChart data={data.weeks} dataKey="items" label="Open order lines due" color="#2563eb" />
      </ChartPanel>
    ),
    aging: (
      <ChartPanel key="aging" title="Current phase age vs planned allowance" subtitle="Average elapsed vs planned days. Click either bar to see its PO lines." data={data.phaseComparison} columns={[["name", "Current phase"], ["avgComparableDays", "Average current age (days)"], ["avgAllowedDays", "Average allowance (days)"], ["plannedCount", "Compared lines"], ["count", "All lines"], ["overdue", "Phase overdue"]]} emptyMessage="No current-phase records with a known age and planned allowance." onSelect={(row) => selectGroup('aging', row)} selectedName={selection.aging}>
        <div className="ppc-rechart" style={{ height: Math.max(250, Math.min(data.phaseComparison.length, 8) * 38 + 65) }}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data.phaseComparison.slice(0, 8)} layout="vertical" accessibilityLayer margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" horizontal={false} />
              <XAxis type="number" tick={TICK} />
              <YAxis type="category" dataKey="name" width={120} tick={TICK} tickFormatter={shorten} />
              <Tooltip formatter={(value, name) => [`${value} days`, name]} cursor={{ fill: '#f1f5f9' }} />
              <Legend wrapperStyle={{ fontSize: 11 }} />
              <Bar dataKey="avgAllowedDays" name="Planned allowance" fill="#93c5fd" maxBarSize={13} cursor="pointer" onClick={(entry) => selectGroup('aging', entry)} />
              <Bar dataKey="avgComparableDays" name="Current phase age" fill="#7c3aed" maxBarSize={13} cursor="pointer" onClick={(entry) => selectGroup('aging', entry)} />
            </BarChart>
          </ResponsiveContainer>
        </div>
        {drilldown('aging', data.phaseComparison)}
        <p className="ppc-analytics-note">This is ongoing phase age, not completed process lead time. {data.unplannedPhases} lines lack a planned allowance.</p>
      </ChartPanel>
    ),
    vendors: (
      <ChartPanel key="vendors" title="Outsourced-order follow-up" subtitle="Oldest current-phase age by vendor. Click a bar to see the PO lines and oldest job." data={data.vendors} columns={[["name", "Vendor / group"], ["items", "Open lines"], ["maxDays", "Oldest phase age (days)"], ["phaseOverdue", "Phase-overdue lines"], ["cddOverdue", "CDD-overdue lines"], ["owners", "Responsible persons"]]} emptyMessage="No open outsourced-phase items in these records." onSelect={(row) => selectGroup('vendors', row)} selectedName={selection.vendors}>
        {vendorDates.length ? (
          <div className="ppc-rechart" style={{ height: Math.max(230, Math.min(vendorDates.length, 8) * 32 + 55) }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={vendorDates.slice(0, 8)} layout="vertical" accessibilityLayer margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" horizontal={false} />
                <XAxis type="number" allowDecimals={false} tick={TICK} />
                <YAxis type="category" dataKey="name" width={140} tick={TICK} tickFormatter={shorten} />
                <Tooltip formatter={(value) => [`${value} days`, 'Oldest current-phase age']} cursor={{ fill: '#f1f5f9' }} />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Bar dataKey="maxDays" name="Oldest current-phase age (days)" fill="#0891b2" maxBarSize={24} cursor="pointer" onClick={(entry) => selectGroup('vendors', entry)} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        ) : <EmptyChart message="No phase-age dates recorded for these outsourced items." />}
        {drilldown('vendors', data.vendors)}
        <p className="ppc-analytics-note">Days in an outsourced phase are not confirmed days outside the shop. Multi-vendor assignments stay grouped; full counts and owners are in the table.</p>
      </ChartPanel>
    ),
    people: (
      <ChartPanel key="people" title="Active work by responsible person" subtitle="Internal work allocation: active pieces grouped by customer CDD. Top 8 people. Quantities do not measure machine capacity." data={data.people} columns={STATUS_COLUMNS}>
        <StatusChart data={data.people} unit="pcs" />
        <p className="ppc-analytics-note">Ready stock and pieces without a recorded next phase are excluded.</p>
      </ChartPanel>
    ),
  };
  const order = view === 'responsible' ? ['people', 'aging', 'customers', 'schedule', 'vendors'] : ['customers', 'schedule', 'aging', 'vendors'];
  return (
    <section className="ppc-analytics" aria-label="PPC delivery and execution graphs">
      <div className="ppc-analytics-heading">
        <div><h2><BarChart3 size={17} aria-hidden="true" /> PPC Delivery &amp; Execution</h2><p>As of {dateLabel} · {data.openCount} open line items · Selected filters</p></div>
        <button type="button" onClick={() => setExpanded((value) => !value)} aria-expanded={expanded} aria-controls="ppc-analytics-charts">{expanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}{expanded ? 'Hide graphs' : 'Show graphs'}</button>
      </div>
      {expanded && <>
        <div className="ppc-data-coverage" aria-label="PPC record completeness">
          <span><strong>{data.openCount - data.missingCDD}/{data.openCount}</strong> lines with CDD</span>
          <span><strong>{data.openCount - data.missingRoutes}/{data.openCount}</strong> lines with routing</span>
          <span><strong>{data.assignedSteps}/{data.activeSteps}</strong> active steps assigned</span>
        </div>
        {punctuality}
        <div className="ppc-current-work-heading">Current work &amp; delivery outlook</div>
        <div id="ppc-analytics-charts" className="ppc-analytics-grid">{order.map((key) => panels[key])}</div>

      </>}
    </section>
  );
}


function ChartOrders({ group, records, phases, kind, onOpenItem, onClose }) {
  const sorted = [...records].sort((a, b) => (b.days_in_phase ?? -1) - (a.days_in_phase ?? -1));
  return <section className="ppc-chart-orders" aria-label={`${group.name} PO lines`}>
    <div className="ppc-chart-orders-heading"><div><strong>{group.name}</strong><span>{records.length} PO lines{kind === 'aging' ? ' used in these averages' : ''}</span></div><button type="button" onClick={onClose} aria-label={`Close ${group.name} PO lines`}>Close</button></div>
    <div className="ppc-chart-data-scroll"><table>
      <thead><tr><th scope="col">PO / Part</th><th scope="col">Customer</th><th scope="col">Phase</th><th scope="col">Elapsed / Planned</th><th scope="col">Time used</th><th scope="col">Qty done</th><th scope="col">Responsible</th><th scope="col">CDD</th></tr></thead>
      <tbody>{sorted.map((item) => {
        const timing = getPhaseTiming(item);
        const allowance = getPhaseAllowance(item, phases);
        const risk = getPhaseRisk(item);
        const route = (item.phase_routes || []).find((step) => step.phase === item.current_phase);
        const oldest = kind === 'vendors' && Number.isFinite(item.days_in_phase) && item.days_in_phase === group.maxDays;
        return <tr key={item.id} className={oldest ? 'ppc-chart-oldest' : undefined}>
          <td><button type="button" className="ppc-source-link" onClick={() => onOpenItem?.(item.id)}>{item.po_number}{item.line_number ? ` #${item.line_number}` : ''}</button><small>{item.drawing_number} · {item.item_name}</small>{oldest && <span className="ppc-status-badge ppc-status-soon">Oldest job</span>}</td>
          <td>{item.client_name || 'Unassigned'}</td><td>{item.phase_name}</td>
          <td>{item.days_in_phase ?? '—'} / {allowance ?? '—'} days</td>
          <td>{timing.time_used_percent == null ? timing.allocated_days === 0 ? 'Same-day' : 'Not planned' : `${Math.round(timing.time_used_percent)}%`}{risk && <small><span className={`ppc-status-badge ppc-status-${risk.tone}`}>{risk.label}</span></small>}</td>
          <td>{route?.completed_qty ?? item.phase_completed_qty ?? 0}/{item.ordered_qty} pcs</td>
          <td>{route?.responsible_person?.trim() || item.responsible_person?.trim() || 'Unassigned'}</td>
          <td>{item.delivery_date || 'Not set'}</td>
        </tr>;
      })}</tbody>
    </table></div>
  </section>;
}
