import { useEffect, useMemo, useState } from 'react';
import { Bar, BarChart, CartesianGrid, Cell, LabelList, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { RefreshCw } from 'lucide-react';
import { getPOPerformance } from '../../api/purchase';
import { buildPendingPerformance } from '../../utils/ppcPerformance';
import PPCDisclosure from './PPCDisclosure';

const COLORS = { green: '#16a34a', yellow: '#eab308', red: '#dc2626', unknown: '#94a3b8' };
const LABELS = { green: 'Healthy', yellow: 'At risk', red: 'Critical', unknown: 'Plan missing' };
const percent = (value) => value == null ? '—' : `${value}%`;
const short = (value) => value.length > 20 ? `${value.slice(0, 19)}…` : value;
const monthAt = (offset) => {
  const now = new Date();
  const value = new Date(now.getFullYear(), now.getMonth() + offset, 1);
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}`;
};
const days = (value) => value == null ? '—' : `${value}d`;

function PeopleChart({ rows, kind, onSelect }) {
  const health = kind === 'health';
  const series = health ? [['healthGreen', 'Healthy POs', 'green'], ['healthYellow', 'At-risk POs', 'yellow'], ['healthRed', 'Critical POs', 'red'], ['healthUnknown', 'Plan missing', 'unknown']]
    : [['green', 'CDD > 7d', 'green'], ['yellow', 'CDD today–7d', 'yellow'], ['red', 'CDD overdue', 'red']];
  return <div style={{ height: Math.max(200, Math.min(rows.length, 8) * 29 + 65) }}><ResponsiveContainer width="100%" height="100%"><BarChart data={rows.slice(0, 8)} layout="vertical" accessibilityLayer margin={{ top: 5, right: 15, left: 0, bottom: 0 }}><CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#e2e8f0" /><XAxis type="number" allowDecimals={false} tick={{ fontSize: 10 }} /><YAxis type="category" dataKey="name" width={115} tick={{ fontSize: 10 }} tickFormatter={short} /><Tooltip formatter={(value, name) => [`${value} ${health ? 'POs' : 'pcs'}`, name]} /><Legend wrapperStyle={{ fontSize: 10 }} />{series.map(([key, name, color]) => <Bar key={key} dataKey={key} name={name} stackId="risk" fill={COLORS[color]} maxBarSize={22} cursor="pointer" onClick={(entry) => onSelect(entry.payload || entry)} />)}</BarChart></ResponsiveContainer></div>;
}

export default function PPCPerformance({ items, phases, view, contextClient = '', contextPerson = '', lookup = '', workLoading, onOpenItem }) {
  const [start, setStart] = useState(() => monthAt(-5));
  const [end, setEnd] = useState(() => monthAt(0));
  const [minimum, setMinimum] = useState('5');
  const [refresh, setRefresh] = useState(0);
  const [resource, setResource] = useState({ key: null, data: null, error: '' });
  const [customer, setCustomer] = useState(null);
  const [phase, setPhase] = useState(null);
  const [person, setPerson] = useState(null);
  const revision = items.map((item) => `${item.id}:${item.updated_at || ''}:${item.phase_is_terminal}:${item.phase_completed_qty}`).join('|');
  const requestKey = JSON.stringify([start, end, minimum, contextClient, contextPerson, lookup, refresh, revision]);
  const validPeriod = Boolean(start && end && start <= end);
  const loading = validPeriod && resource.key !== requestKey;
  const data = resource.key === requestKey ? resource.data : null;
  const error = !validPeriod ? 'Choose a valid history period.' : resource.key === requestKey ? resource.error : '';
  const pending = useMemo(() => buildPendingPerformance(items, phases), [items, phases]);
  useEffect(() => {
    if (!validPeriod) return;
    let active = true;
    const [year, month] = end.split('-').map(Number);
    const params = { start: `${start}-01`, end: `${end}-${String(new Date(year, month, 0).getDate()).padStart(2, '0')}`, minimum,
      ...(contextClient ? { client: contextClient } : {}), ...(contextPerson ? { person: contextPerson } : {}), ...(lookup ? { lookup } : {}) };
    getPOPerformance(params).then((response) => {
      if (active) setResource({ key: requestKey, data: response.data, error: '' });
    }).catch((reason) => {
      if (active) setResource({ key: requestKey, data: null, error: reason.response?.data?.error || 'Could not load performance history.' });
    });
    return () => { active = false; };
  }, [requestKey, start, end, minimum, contextClient, contextPerson, lookup, validPeriod]);
  const selectedCustomer = data?.customers.find((row) => String(row.key) === customer);
  const customerPOs = (data?.completed_pos || []).filter((row) => !selectedCustomer || String(row.client_key) === customer);
  const trend = (data?.monthly || []).map((row) => {
    if (!selectedCustomer) return row;
    const entries = customerPOs.filter((entry) => entry.completed_date.startsWith(row.month));
    return { ...row, completed_pos: entries.length, score: entries.length ? Math.round(entries.filter((entry) => entry.on_time).length / entries.length * 1000) / 10 : null };
  });
  const summary = selectedCustomer || data?.customer;
  const selectedPhase = data?.phases.find((row) => String(row.key) === phase);
  const phaseRecords = (data?.phase_records || []).filter((row) => String(row.phase_key ?? row.name) === phase);
  const selectedPerson = pending.people.find((row) => row.key === person);
  const assignments = pending.assignments.filter((row) => row.personKey === person);
  const unknownCDD = pending.people.reduce((sum, row) => sum + row.unknown, 0);

  return <section className="ppc-punctuality ppc-performance" aria-label="Client performance indicators">
    <div className="ppc-punctuality-header"><div><h3>{view === 'customer' ? 'Customer schedule performance' : 'Person performance health'}</h3><p>{view === 'customer' ? `Delivered whole POs · ${start} to ${end}` : 'Pending assignments · live status'}</p></div><div className="ppc-history-actions"><PPCDisclosure label="History period"><label>From month<input type="month" value={start} max={end} onChange={(event) => setStart(event.target.value)} /></label><label>Through month<input type="month" value={end} min={start} onChange={(event) => setEnd(event.target.value)} /></label><label>Minimum POs for customer rank<select value={minimum} onChange={(event) => setMinimum(event.target.value)}><option value="5">5 completed POs</option><option value="10">10 completed POs</option><option value="20">20 completed POs</option></select></label></PPCDisclosure><button type="button" className="ppc-history-refresh" onClick={() => setRefresh((value) => value + 1)} aria-label="Refresh performance history" disabled={loading}><RefreshCw size={14} /></button></div></div>
    {error && <div className="ppc-history-error" role="alert">{error}</div>}
    {view === 'customer' && <>
      {loading ? <div className="ppc-analytics-empty">Updating completed PO performance…</div> : data && <>
        <div className="ppc-performance-strip"><div className="ppc-performance-primary"><span className="ppc-metric-label">On-time completed POs</span><strong>{percent(summary?.score)}</strong><small>{selectedCustomer?.name || 'All customers'}</small></div><div className="ppc-performance-metric"><span className="ppc-metric-label">Delivered POs</span><strong>{summary?.completed_pos || 0}</strong><small>whole POs, all lines complete</small></div><div className="ppc-performance-metric is-negative"><span className="ppc-metric-label">Delivered late</span><strong>{summary?.late_pos || 0}</strong><small>pending POs excluded</small></div><div className="ppc-performance-metric"><span className="ppc-metric-label">Average delay</span><strong>{days(summary?.avg_delay)}</strong><small>late completed POs only</small></div></div>
        <div className="ppc-analytics-grid ppc-history-charts">
          <section className="ppc-analytics-card"><div className="ppc-chart-title"><h3>Completed PO punctuality</h3><span>By completion month</span></div>{trend.some((row) => row.score != null) ? <div style={{ height: 210 }}><ResponsiveContainer width="100%" height="100%"><LineChart data={trend} accessibilityLayer margin={{ left: -15, right: 15, top: 10 }}><CartesianGrid stroke="#e2e8f0" strokeDasharray="3 3" /><XAxis dataKey="month" tick={{ fontSize: 10 }} /><YAxis domain={[0, 100]} unit="%" tick={{ fontSize: 10 }} /><Tooltip formatter={(value) => [percent(value), 'On time']} labelFormatter={(label, payload) => `${label} · ${payload?.[0]?.payload?.completed_pos || 0} completed POs`} /><Line dataKey="score" stroke="#2563eb" strokeWidth={2.5} dot={{ r: 3 }} connectNulls={false} /></LineChart></ResponsiveContainer></div> : <div className="ppc-analytics-empty">No fully completed POs with recorded history in this period.</div>}</section>
          <section className="ppc-analytics-card"><div className="ppc-chart-title"><h3>Customer performance</h3><span>Click to inspect POs</span></div>{data.customers.length ? <div style={{ height: Math.max(190, Math.min(data.customers.length, 8) * 28 + 35) }}><ResponsiveContainer width="100%" height="100%"><BarChart data={data.customers.slice(0, 8)} layout="vertical" accessibilityLayer margin={{ right: 40, top: 8 }}><CartesianGrid horizontal={false} stroke="#e2e8f0" strokeDasharray="3 3" /><XAxis type="number" domain={[0, 100]} unit="%" tick={{ fontSize: 10 }} /><YAxis type="category" dataKey="name" width={115} tickFormatter={short} tick={{ fontSize: 10 }} /><Tooltip formatter={(value) => [percent(value), 'On-time completed POs']} /><Bar dataKey="score" maxBarSize={23} cursor="pointer" onClick={(entry) => setCustomer(String((entry.payload || entry).key))}>{data.customers.slice(0, 8).map((row) => <Cell key={row.key} fill={row.limited ? '#94a3b8' : '#2563eb'} />)}<LabelList dataKey="score" position="right" formatter={percent} style={{ fontSize: 10 }} /></Bar></BarChart></ResponsiveContainer></div> : <div className="ppc-analytics-empty">Customer comparisons appear after whole POs are delivered.</div>}</section>
        </div>
        <details className="ppc-chart-data"><summary>Customer results and sample counts ({data.customers.length})</summary><div className="ppc-chart-data-scroll"><table><thead><tr><th>Customer</th><th>Rank</th><th>Completed POs</th><th>On time</th><th>Late</th><th>On-time %</th><th>Average delay</th></tr></thead><tbody>{data.customers.map((row) => <tr key={row.key}><td><button type="button" className="ppc-source-link" onClick={() => setCustomer(String(row.key))}>{row.name}</button></td><td>{row.limited ? 'Limited history' : `#${row.rank}`}</td><td>{row.completed_pos}</td><td>{row.on_time_pos}</td><td>{row.late_pos}</td><td>{percent(row.score)}</td><td>{days(row.avg_delay)}</td></tr>)}</tbody></table></div></details>
        {selectedCustomer && <div className="ppc-performance-records"><div className="ppc-performance-record-heading"><strong>{selectedCustomer.name} · completed POs</strong><button type="button" onClick={() => setCustomer(null)}>All customers</button></div><div className="ppc-chart-data-scroll"><table><thead><tr><th>PO</th><th>Lines</th><th>Completion date</th><th>Result</th><th>Delay</th></tr></thead><tbody>{customerPOs.map((row) => <tr key={row.key}><td>{row.item_ids.length === 1 ? <button type="button" className="ppc-source-link" onClick={() => onOpenItem(row.item_ids[0])}>{row.po}</button> : row.po}</td><td>{row.lines}</td><td>{row.completed_date}</td><td>{row.on_time ? 'On time' : 'Late'}</td><td>{days(row.delay_days)}</td></tr>)}</tbody></table></div></div>}
      </>}
    </>}
    {view === 'responsible' && <>{workLoading ? <div className="ppc-analytics-empty">Updating pending assignments…</div> : <>
      <div className="ppc-performance-strip"><div className="ppc-performance-primary"><span className="ppc-metric-label">Pending POs</span><strong>{pending.pending_pos}</strong><small>active production work</small></div><div className="ppc-performance-metric"><span className="ppc-metric-label">Responsible people</span><strong>{pending.people_count}</strong><small>{pending.unassigned_qty ? `${pending.unassigned_qty} pcs unassigned` : 'with active work'}</small></div><div className="ppc-performance-metric is-negative"><span className="ppc-metric-label">People needing attention</span><strong>{pending.red_people}</strong><small>at least one critical PO</small></div><div className="ppc-performance-metric"><span className="ppc-metric-label">Active quantity</span><strong>{pending.active_qty}</strong><small>{pending.ready_qty} ready pcs excluded</small></div></div>
      <div className="ppc-analytics-grid ppc-history-charts"><section className="ppc-analytics-card"><div className="ppc-chart-title"><h3>Pending PO health by person</h3><span>PO count · click for jobs</span></div>{pending.people.length ? <PeopleChart rows={pending.people} kind="health" onSelect={(row) => setPerson(row.key)} /> : <div className="ppc-analytics-empty">No active assignments in these records.</div>}</section><section className="ppc-analytics-card"><div className="ppc-chart-title"><h3>Person-wise CDD quantity</h3><span>Green / Yellow / Red · pcs</span></div>{pending.people.length ? <PeopleChart rows={pending.people} kind="cdd" onSelect={(row) => setPerson(row.key)} /> : <div className="ppc-analytics-empty">No active quantity to classify.</div>}{unknownCDD > 0 && <p className="ppc-analytics-note">{unknownCDD} pcs have no CDD and are excluded from the GYR bars.</p>}</section></div>
      <details className="ppc-chart-data"><summary>Person health and CDD quantities ({pending.people.length})</summary><div className="ppc-chart-data-scroll"><table><thead><tr><th>Person</th><th>Health</th><th>Pending POs</th><th>Active pcs</th><th>Green pcs</th><th>Yellow pcs</th><th>Red pcs</th><th>Missing phase plans</th></tr></thead><tbody>{pending.people.map((row) => <tr key={row.key}><td><button type="button" className="ppc-source-link" onClick={() => setPerson(row.key)}>{row.name}</button></td><td><span className="ppc-health-pill" style={{ color: COLORS[row.indicator], borderColor: COLORS[row.indicator] }}>{LABELS[row.indicator]}</span></td><td>{row.pending_pos}</td><td>{row.qty}</td><td>{row.green}</td><td>{row.yellow}</td><td>{row.red}</td><td>{row.unknownPhaseQty} pcs</td></tr>)}</tbody></table></div></details>
      {selectedPerson && <div className="ppc-performance-records"><div className="ppc-performance-record-heading"><strong>{selectedPerson.name} · pending assignments</strong><button type="button" onClick={() => setPerson(null)}>Close</button></div><div className="ppc-chart-data-scroll"><table><thead><tr><th>PO / Line</th><th>Customer</th><th>Assigned phase</th><th>Active qty</th><th>CDD</th><th>CDD colour</th><th>Phase status</th></tr></thead><tbody>{assignments.map((row) => <tr key={row.key}><td><button type="button" className="ppc-source-link" onClick={() => onOpenItem(row.itemId)}>{row.po}{row.line ? ` #${row.line}` : ''}</button></td><td>{row.customer}</td><td>{row.phase}</td><td>{row.qty}</td><td>{row.deliveryDate || 'Not set'}</td><td style={{ color: COLORS[row.cdd] }}>{row.cdd}</td><td>{row.phaseStatus === 'unplanned' ? 'No recorded phase plan' : row.phaseStatus}</td></tr>)}</tbody></table></div></div>}
    </>}</>}
    <section className="ppc-analytics-card ppc-phase-turnaround"><div className="ppc-chart-title"><h3>Actual phase turnaround vs planned time</h3><span>{start} to {end} · completed batches</span></div>{loading ? <div className="ppc-analytics-empty">Updating completed phase history…</div> : data?.phases.length ? <><div style={{ height: Math.max(220, Math.min(data.phases.length, 8) * 42 + 55) }}><ResponsiveContainer width="100%" height="100%"><BarChart data={data.phases.slice(0, 8)} layout="vertical" accessibilityLayer margin={{ top: 8, right: 16, left: 0, bottom: 0 }}><CartesianGrid horizontal={false} stroke="#e2e8f0" strokeDasharray="3 3" /><XAxis type="number" tick={{ fontSize: 10 }} /><YAxis type="category" dataKey="name" width={120} tickFormatter={short} tick={{ fontSize: 10 }} /><Tooltip formatter={(value, name) => [`${value} days`, name]} /><Legend wrapperStyle={{ fontSize: 10 }} /><Bar dataKey="planned_days" name="Planned" fill="#93c5fd" maxBarSize={13} cursor="pointer" onClick={(entry) => setPhase(String((entry.payload || entry).key))} /><Bar dataKey="actual_days" name="Actual" fill="#7c3aed" maxBarSize={13} cursor="pointer" onClick={(entry) => setPhase(String((entry.payload || entry).key))} /></BarChart></ResponsiveContainer></div><details className="ppc-chart-data"><summary>Phase averages and variance ({data.phases.length})</summary><div className="ppc-chart-data-scroll"><table><thead><tr><th>Phase</th><th>Completed batches</th><th>Planned days</th><th>Actual days</th><th>Difference</th><th>Difference %</th><th>On time %</th></tr></thead><tbody>{data.phases.map((row) => <tr key={row.key}><td><button type="button" className="ppc-source-link" onClick={() => setPhase(String(row.key))}>{row.name}</button></td><td>{row.batches}</td><td>{row.planned_days}</td><td>{row.actual_days}</td><td>{row.variance_days > 0 ? '+' : ''}{row.variance_days}d</td><td>{percent(row.variance_percent)}</td><td>{percent(row.on_time_percent)}</td></tr>)}</tbody></table></div></details></> : <div className="ppc-analytics-empty">Completed phase-entry and completion history is needed for this comparison.</div>}
      {selectedPhase && <div className="ppc-performance-records"><div className="ppc-performance-record-heading"><strong>{selectedPhase.name} · completed batch records</strong><button type="button" onClick={() => setPhase(null)}>Close</button></div><div className="ppc-chart-data-scroll"><table><thead><tr><th>PO / Line</th><th>Customer</th><th>Responsible</th><th>Qty</th><th>Entered</th><th>Planned deadline</th><th>Completed</th><th>Planned / actual</th></tr></thead><tbody>{phaseRecords.map((row) => <tr key={row.id}><td>{row.item_id ? <button type="button" className="ppc-source-link" onClick={() => onOpenItem(row.item_id)}>{row.po}{row.line ? ` #${row.line}` : ''}</button> : `${row.po}${row.line ? ` #${row.line}` : ''}`}</td><td>{row.customer}</td><td>{row.responsible}</td><td>{row.quantity}</td><td>{row.entered_date}</td><td>{row.deadline}</td><td>{row.completed_date}</td><td>{row.planned_days}d / {row.actual_days}d</td></tr>)}</tbody></table></div></div>}
    </section>
  </section>;
}
