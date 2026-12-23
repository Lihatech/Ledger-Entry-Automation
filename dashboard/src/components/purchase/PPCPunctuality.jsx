import { useEffect, useMemo, useState } from 'react';
import { BarChart, Bar, CartesianGrid, Cell, LabelList, LineChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { RefreshCw } from 'lucide-react';
import { getPOPunctuality } from '../../api/purchase';

function initialMonth(offset) {
  const now = new Date();
  const day = new Date(now.getFullYear(), now.getMonth() + offset, 1);
  return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}`;
}
const percent = (value) => value == null ? 'No history' : `${value}%`;
const shortDate = (value) => value ? new Date(`${value}T12:00:00`).toLocaleDateString() : 'Not finished';

export default function PPCPunctuality({ view = 'customer', contextClient = '', contextPerson = '', embedded = false }) {
  const [breakdown, setBreakdown] = useState('person');
  const scope = view === 'customer' ? 'customer' : breakdown;
  const scopeLabel = scope === 'customer' ? 'Customer' : scope === 'person' ? 'Responsible person' : 'Phase';
  const scopePlural = scope === 'customer' ? 'customers' : scope === 'person' ? 'people' : 'phases';
  const source = 'local';
  const [start, setStart] = useState(() => initialMonth(-5));
  const [end, setEnd] = useState(() => initialMonth(0));
  const [minimum, setMinimum] = useState('5');
  const [entities, setEntities] = useState({});
  const [responseState, setResponseState] = useState({ key: null, data: null, error: '' });
  const [refresh, setRefresh] = useState(0);
  const entityKey = [source, scope, contextClient, contextPerson].join('|');
  const entity = entities[entityKey] ?? (scope === 'person' ? contextPerson.trim().toLowerCase() : '');
  const setEntity = (value) => setEntities((previous) => ({ ...previous, [entityKey]: value }));
  const requestKey = [scope, source, start, end, minimum, entity, refresh, contextClient].join('|');
  const loading = responseState.key !== requestKey && Boolean(start && end && start <= end);
  const data = responseState.key === requestKey ? responseState.data : null;
  const error = responseState.key === requestKey ? responseState.error : '';

  useEffect(() => {
    let active = true;
    if (!start || !end || start > end) return;
    const [year, month] = end.split('-').map(Number);
    const lastDay = new Date(year, month, 0).getDate();
    const params = { start: `${start}-01`, end: `${end}-${String(lastDay).padStart(2, '0')}`, source, scope, minimum };
    if (contextClient) params.context_client = contextClient;
    if (entity) params[scope === 'phase' ? 'phase' : scope === 'person' ? 'person' : 'client'] = entity;
    getPOPunctuality(params).then((response) => {
      if (!active) return;
      setResponseState({ key: requestKey, data: response.data, error: '' });
    }).catch((reason) => {
      if (active) setResponseState({ key: requestKey, data: null, error: reason.response?.data?.error || 'Could not load punctuality history. Try refreshing.' });
    });
    return () => { active = false; };
  }, [scope, source, start, end, minimum, entity, refresh, requestKey, contextClient]);

  const choices = useMemo(() => {
    const rows = scope === 'phase' ? responseState.data?.options?.phases : scope === 'person' ? responseState.data?.options?.people : responseState.data?.options?.customers;
    const unique = new Map();
    for (const row of rows || []) {
      const key = scope === 'phase' ? row.phase_key : scope === 'person' ? row.key : row.client_key;
      const name = scope === 'phase' ? row.phase_name : scope === 'person' ? row.name : row.client_name;
      if (key != null) unique.set(String(key), name);
    }
    return [...unique.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [responseState.data?.options, scope]);
  const visibleError = !start || !end || start > end ? 'Choose a valid month range.' : error;
  const summary = data?.[scope];
  const rankings = (scope === 'phase' ? data?.phases : scope === 'person' ? data?.people : data?.customers) || [];
  const selectedName = choices.find(([key]) => key === entity)?.[1] || (scope === 'customer' && contextClient ? choices.find(([key]) => key === contextClient)?.[1] : null);
  const label = scope === 'customer' ? 'Customer commitments' : scope === 'person' ? 'Assigned phase batches' : 'Phase batches';
  const trend = data?.monthly || [];
  const trendHasData = trend.some((row) => row[scope] != null);
  const latest = trend.at(-1)?.[scope];
  const previous = trend.at(-2)?.[scope];
  const change = latest != null && previous != null ? Math.round((latest - previous) * 10) / 10 : null;
  const monthLabel = (value) => new Date(`${value}-01T12:00:00`).toLocaleDateString(undefined, { month: 'short', year: 'numeric' });


  return (
    <section className={`ppc-punctuality${embedded ? ' ppc-punctuality-integrated' : ''}`} aria-label="Punctuality history and rankings" aria-busy={loading}>
      <div className="ppc-punctuality-header">
        <div><h3>{scopeLabel} punctuality</h3><p>{selectedName || `All ${scopePlural}`} <span aria-hidden="true">·</span> {start && end ? `${monthLabel(start)} – ${monthLabel(end)}` : 'Select period'}</p></div>
        <div className="ppc-history-actions">
          <details className="ppc-history-options"><summary>Filters</summary>
      <div className="ppc-history-controls">
        {view === 'responsible' && <label>Breakdown<select value={breakdown} onChange={(event) => setBreakdown(event.target.value)}><option value="person">Responsible people</option><option value="phase">Phases</option></select></label>}
        <label>From month<input type="month" value={start} max={end} onChange={(event) => setStart(event.target.value)} /></label>
        <label>Through month<input type="month" value={end} min={start} onChange={(event) => setEnd(event.target.value)} /></label>
        <label>{scopeLabel} trend<select value={entity} onChange={(event) => setEntity(event.target.value)}><option value="">All {scopePlural}</option>{choices.map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select></label>
        <label>Minimum for ranking<select value={minimum} onChange={(event) => setMinimum(event.target.value)}><option value="5">5 due commitments</option><option value="10">10 due commitments</option><option value="20">20 due commitments</option></select></label>
      </div>
          </details>
          <button type="button" className="ppc-history-refresh" aria-label="Refresh punctuality" title="Refresh punctuality" onClick={() => setRefresh((value) => value + 1)} disabled={loading}><RefreshCw size={15} aria-hidden="true" /></button>
        </div>
      </div>
      {visibleError && <div className="ppc-history-error" role="alert">{visibleError}</div>}
      {!visibleError && data && <>
        <div className="ppc-performance-strip">
          <div className="ppc-performance-primary"><span className="ppc-metric-label">On-time score</span><strong>{summary?.score == null ? '—' : percent(summary.score)}</strong><small>{summary?.due ? `${summary.on_time} of ${summary.due} completed on time` : 'No due history yet'}</small></div>
          <div className={`ppc-performance-metric${change != null ? change >= 0 ? ' is-positive' : ' is-negative' : ''}`}><span className="ppc-metric-label">Monthly change</span><strong>{change == null ? '—' : `${change > 0 ? '+' : ''}${change}`}<small>{change == null ? '' : ' pts'}</small></strong><small>vs. previous month</small></div>
          <div className={`ppc-performance-metric${summary?.pending ? ' is-negative' : ''}`}><span className="ppc-metric-label">Unfinished overdue</span><strong>{summary?.pending ?? '—'}</strong><small>due commitments</small></div>
          <div className="ppc-performance-metric"><span className="ppc-metric-label">Average delay</span><strong>{summary?.avg_delay == null ? '—' : summary.avg_delay}<small>{summary?.avg_delay == null ? '' : ' days'}</small></strong><small>late commitments only</small></div>
        </div>
        <div className="ppc-analytics-grid ppc-history-charts">
          <section className="ppc-analytics-card"><div className="ppc-chart-title"><h3>On-time trend</h3><span>Monthly %</span></div>
            {trendHasData ? <div className="ppc-rechart" style={{ height: 210 }}><ResponsiveContainer width="100%" height="100%"><LineChart data={trend} accessibilityLayer margin={{ top: 10, right: 15, left: -15, bottom: 0 }}><CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" /><XAxis dataKey="month" tick={{ fontSize: 11 }} tickFormatter={(value) => new Date(`${value}-01T12:00:00`).toLocaleDateString(undefined, { month: 'short' })} axisLine={false} tickLine={false} /><YAxis domain={[0, 100]} unit="%" tick={{ fontSize: 11 }} /><Tooltip formatter={(value) => [percent(value), 'On-time completion']} labelFormatter={(month, payload) => `${month} - ${payload?.[0]?.payload?.[`${scope}_due`] ?? 0} due`} /><Line dataKey={scope} name="On-time completion %" type="linear" stroke="#2563eb" strokeWidth={2.5} dot={{ r: 4 }} connectNulls={false} /></LineChart></ResponsiveContainer></div> : <div className="ppc-analytics-empty">No history for this period.</div>}
          </section>
          <section className="ppc-analytics-card"><div className="ppc-chart-title"><h3>{scopeLabel} ranking</h3><span>On time % · Top 8</span></div>
            {rankings.length ? <div className="ppc-rechart" style={{ height: Math.max(180, Math.min(rankings.length, 8) * 27 + 30) }}><ResponsiveContainer width="100%" height="100%"><BarChart data={rankings.slice(0, 8)} layout="vertical" accessibilityLayer margin={{ top: 10, right: 40, left: 0, bottom: 0 }}><CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" horizontal={false} /><XAxis type="number" domain={[0, 100]} unit="%" tick={{ fontSize: 11 }} /><YAxis type="category" dataKey="name" width={120} tick={{ fontSize: 11 }} tickFormatter={(name) => name.length > 19 ? `${name.slice(0, 18)}...` : name} /><Tooltip formatter={(value) => [percent(value), 'On-time completion']} /><Bar dataKey="score" name="On-time completion" maxBarSize={25}>{rankings.slice(0, 8).map((row) => <Cell key={row.key} fill={row.limited ? '#94a3b8' : String(row.key) === entity ? '#1d4ed8' : '#60a5fa'} />)}<LabelList dataKey="score" position="right" formatter={(value) => `${value}%`} style={{ fontSize: 11, fill: '#334155', fontWeight: 600 }} /></Bar></BarChart></ResponsiveContainer></div> : <div className="ppc-analytics-empty">No rankings for this period.</div>}
          </section>
        </div>
        <details className="ppc-integrated-ranking"><summary>Full rankings ({rankings.length})</summary>
        <section className="ppc-analytics-card ppc-history-ranking"><h3>{scopeLabel} ranking and history</h3><p className="ppc-analytics-subtitle">At least {minimum} due commitments are required for a rank. Equal scores and average lateness share a rank. Select a name to inspect its monthly trend.</p><div className="ppc-chart-data-scroll"><table className="ppc-history-table"><thead><tr><th scope="col">Rank</th><th scope="col">{scopeLabel}</th><th scope="col">On time</th><th scope="col">On time / due</th><th scope="col">Unfinished overdue</th><th scope="col">Avg lateness</th></tr></thead><tbody>{rankings.map((row) => <tr key={row.key} className={String(row.key) === entity ? 'selected' : undefined}><td>{row.limited ? <span className="ppc-status-badge ppc-status-neutral">Limited history</span> : `#${row.rank}`}</td><td><button type="button" className="ppc-source-link" onClick={() => setEntity(String(row.key))}>{row.name}</button></td><td>{percent(row.score)}</td><td>{row.on_time}/{row.due}</td><td>{row.pending}</td><td>{row.avg_delay}d</td></tr>)}</tbody></table></div></section>
        </details>
        <details className="ppc-chart-data ppc-source-records"><summary>Completion records ({data.record_count || 0})</summary><div className="ppc-chart-data-scroll"><table><thead><tr><th scope="col">PO</th><th scope="col">Customer / Phase</th><th scope="col">Responsible</th><th scope="col">Original deadline</th><th scope="col">Quantity</th><th scope="col">Recorded completion</th><th scope="col">Status</th><th scope="col">Audit</th></tr></thead><tbody>{(data.records || []).map((row) => <tr key={row.id}><td>{row.po}{row.line ? ` #${row.line}` : ''}</td><td>{row.customer}{row.phase ? ` / ${row.phase}` : ''}</td><td>{row.responsible || 'Unassigned'}</td><td>{shortDate(row.due_date)}</td><td>{row.completed_qty}/{row.required_qty}</td><td>{shortDate(row.completed_date)}</td><td><span className={`ppc-status-badge ppc-status-${row.status === 'On time' ? 'delivered' : 'overdue'}`}>{row.status}</span></td><td><details><summary>{row.events.length} events</summary><ul>{row.events.map((event, index) => <li key={index}>{event.kind.replaceAll('_', ' ')}{event.quantity != null ? `: ${event.quantity} pcs` : ''}{event.from ? `: ${event.from} to ${event.to}; original ${event.original}` : ''} Â· {new Date(event.completed_at || event.recorded_at).toLocaleString()}</li>)}</ul></details></td></tr>)}</tbody></table></div></details>
        <details className="ppc-scoring-notes"><summary>How scores are calculated</summary><p>Scores measure PPC recorded completion, not verified dispatch. Partial quantities do not count as fully on time until the whole commitment is complete. Original deadlines are preserved. {data.baseline_excluded > 0 ? `${data.baseline_excluded} legacy baseline records are excluded because their earlier timing was not observed.` : ''}</p><p>{label} · Deadlines through {shortDate(data.cutoff)}. Today’s unfinished work is counted after the day ends. Rankings compare all {scopePlural} in the selected period, with at least {minimum} due commitments. Monthly change compares the last two months in the selected period.</p></details>
      </>}
      {!data && !visibleError && <div className="ppc-analytics-empty">Loading history...</div>}
    </section>
  );
}
