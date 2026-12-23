import { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Info, RefreshCw, Search } from 'lucide-react';
import { getPOCompletionCards } from '../../api/purchase';
import { compareOrderPriority, getCurrentPhaseRoute, getDeliveryStatus, getPhaseCompletion } from '../../utils/ppcData';
import { selectCompletionEntities } from '../../utils/ppcCompletionCards';

const dateLabel = (value) => value ? new Date(`${value}T12:00:00`).toLocaleDateString('en-GB') : 'Not set';
const prettyPercent = (value) => Number.isFinite(value) ? `${value}%` : '—';

function CompletionGauge({ entity }) {
  const score = Number.isFinite(entity.score) ? Math.min(100, Math.max(0, entity.score)) : null;
  return <aside className="ppc-completion-gauge" aria-label={`${entity.name} due PO completion`}>
    <h4>PO completion</h4>
    <svg viewBox="0 0 200 126" role="img" aria-label={`${entity.name}: ${score == null ? 'No score' : `${score}%`}, ${entity.completed_due_pos} complete out of ${entity.due_pos} due POs`}>
      <path d="M 22 100 A 78 78 0 0 1 178 100" pathLength="100" fill="none" stroke="#e2e8f0" strokeWidth="12" strokeLinecap="round" />
      {score > 0 && <path d="M 22 100 A 78 78 0 0 1 178 100" pathLength="100" fill="none" stroke="#2563eb" strokeWidth="12" strokeLinecap="round" strokeDasharray={`${score} 100`} />}
      <text x="100" y="81" textAnchor="middle" className="ppc-gauge-value">{prettyPercent(score)}</text>
      <text x="100" y="100" textAnchor="middle" className="ppc-gauge-caption">{score == null ? entity.key === '__unassigned' ? 'Owner missing' : 'No due POs' : 'of due POs complete'}</text>
      <text x="17" y="124" textAnchor="middle" className="ppc-gauge-endpoint">0%</text><text x="181" y="124" textAnchor="middle" className="ppc-gauge-endpoint">100%</text>
    </svg>
    <strong>{entity.completed_due_pos} <span>/ {entity.due_pos}</span></strong><small>completed / due POs</small>
    <p>{entity.pending_due_pos} due PO{entity.pending_due_pos === 1 ? '' : 's'} pending</p>
  </aside>;
}

function EntityOrders({ rows, entity, personView, onOpenItem }) {
  const renderRows = (entries) => <table className="ppc-entity-po-table"><thead><tr><th scope="col">PO / Part</th><th scope="col">Qty</th><th scope="col">CDD</th><th scope="col">Phase / Owner</th></tr></thead><tbody>{entries.map((item) => {
    const current = getCurrentPhaseRoute(item);
    const owner = current?.responsible_person?.trim() || item.responsible_person?.trim() || 'Unassigned';
    const assigned = personView ? (item.phase_routes || []).filter((step) => step.responsible_person?.trim().toLowerCase() === entity.key) : [];
    const delivery = getDeliveryStatus(item);
    const completion = getPhaseCompletion(item);
    return <tr key={item.id} className={`ppc-entity-po-row ppc-entity-po-${delivery.tone}`} tabIndex={0} aria-label={`Open ${item.po_number}, line ${item.line_number || '1'}`} onClick={(event) => { if (!event.target.closest('button')) onOpenItem(item.id); }} onKeyDown={(event) => { if (event.target === event.currentTarget && ['Enter', ' '].includes(event.key)) { event.preventDefault(); onOpenItem(item.id); } }}>
      <td><strong>{item.drawing_number}</strong><span>{item.item_name}</span><button type="button" className="ppc-source-link" onClick={() => onOpenItem(item.id)}>{item.po_number}{item.line_number ? ` #${item.line_number}` : ''}</button>{personView && <small>{item.client_name}</small>}</td>
      <td><strong>{item.ordered_qty}</strong>{!item.phase_is_terminal && <small>{completion.completed} done</small>}</td>
      <td><strong>{dateLabel(item.delivery_date)}</strong><small className={`ppc-entity-due-${delivery.tone}`}>{delivery.label}</small></td>
      <td><strong>{personView && assigned.length ? [...new Set(assigned.map((step) => step.phase_name))].join(' / ') : item.phase_name}</strong><span>{personView ? entity.name : owner}</span>{personView && assigned.length > 0 && !assigned.some((step) => step.id === current?.id) && <small>Current: {item.phase_name}</small>}</td>
    </tr>;
  })}</tbody></table>;
  const active = rows.filter((item) => !item.phase_is_terminal);
  const delivered = rows.filter((item) => item.phase_is_terminal);
  return <div className="ppc-entity-card-entries">{active.length ? renderRows(active) : <div className="ppc-entity-no-jobs">No pending entries</div>}{delivered.length > 0 && <details className="ppc-entity-delivered"><summary>Delivered entries ({delivered.length})</summary>{renderRows(delivered)}</details>}</div>;
}

export default function PPCCompletionCards({ items, view, lookup = '', client = '', vendor = '', responsible = '', urgentOnly = false, outsourced = '', onOpenItem }) {
  const [searches, setSearches] = useState({});
  const [sorts, setSorts] = useState({});
  const [pageState, setPageState] = useState({ key: '', page: 1 });
  const [refresh, setRefresh] = useState(0);
  const [dateDraft, setDateDraft] = useState({ start: '', end: '' });
  const [period, setPeriod] = useState({ start: '', end: '' });
  const [dateError, setDateError] = useState('');
  const [resource, setResource] = useState({ key: null, data: null, error: '' });
  const personView = view === 'responsible';
  const label = personView ? 'person' : 'customer';
  const search = searches[view] || '';
  const sort = sorts[view] || 'attention';
  const revision = items.map((item) => `${item.id}:${item.updated_at || ''}:${item.phase_is_terminal}`).join('|');
  const requestKey = JSON.stringify([lookup, client, vendor, responsible, urgentOnly, outsourced, period.start, period.end, revision, refresh]);
  const loading = requestKey !== resource.key;
  const data = resource.key === requestKey ? resource.data : null;
  const error = resource.key === requestKey ? resource.error : '';
  useEffect(() => {
    let active = true;
    getPOCompletionCards({ ...(lookup ? { lookup } : {}), ...(client ? { client } : {}), ...(vendor ? { vendor } : {}),
      ...(responsible ? { responsible } : {}), ...(urgentOnly ? { urgent: 'true' } : {}), ...(outsourced ? { outsourced } : {}), ...(period.start ? { start: period.start } : {}), ...(period.end ? { end: period.end } : {}) }).then((response) => {
      if (active) setResource({ key: requestKey, data: response.data, error: '' });
    }).catch(() => { if (active) setResource({ key: requestKey, data: null, error: 'Could not load completion cards. Please refresh.' }); });
    return () => { active = false; };
  }, [requestKey, lookup, client, vendor, responsible, urgentOnly, outsourced, period.start, period.end]);
  const entities = useMemo(() => selectCompletionEntities((personView ? data?.people : data?.customers) || [], search, sort), [data, personView, search, sort]);
  const key = JSON.stringify([view, search, sort, lookup, client, vendor, responsible, urgentOnly, outsourced, period.start, period.end]);
  const pageCount = Math.max(1, Math.ceil(entities.length / 4));
  const page = Math.min(pageState.key === key ? pageState.page : 1, pageCount);
  const visible = entities.slice((page - 1) * 4, page * 4);
  const rowsById = useMemo(() => new Map((data?.items || []).map((item) => [item.id, item])), [data]);
  return <section className="ppc-completion-section" aria-label={`${label} PO completion cards`} aria-busy={loading}>
    <div className="ppc-completion-heading"><div><h2>{personView ? 'Person-wise PO completion' : 'Customer-wise PO completion'}</h2><p>Completed due POs / total due POs × 100{data?.as_of ? ` · Due through ${dateLabel(data.as_of)}` : ''}{period.start || period.end ? ` · CDD: ${period.start ? dateLabel(period.start) : 'Any date'} – ${period.end ? dateLabel(period.end) : 'Any date'}` : ''}</p></div><div className="ppc-completion-controls"><label className="ppc-completion-search"><Search size={14} aria-hidden="true" /><input type="search" aria-label={`Search ${label} by name`} placeholder={`Search ${label}…`} value={search} onChange={(event) => setSearches((current) => ({ ...current, [view]: event.target.value }))} /></label><select aria-label={`Sort ${label} performance`} value={sort} onChange={(event) => setSorts((current) => ({ ...current, [view]: event.target.value }))}><option value="attention">Needs attention</option><option value="top">Highest completion %</option><option value="low">Lowest completion %</option><option value="due">Most pending due POs</option><option value="name">Name A–Z</option></select><button type="button" className="ppc-completion-refresh" aria-label="Refresh completion cards" onClick={() => setRefresh((value) => value + 1)} disabled={loading}><RefreshCw size={14} /></button></div></div>
    <form className="ppc-completion-date-filter" onSubmit={(event) => {
      event.preventDefault();
      if (dateDraft.start && dateDraft.end && dateDraft.start > dateDraft.end) { setDateError('From date must be on or before To date.'); return; }
      setDateError(''); setPeriod({ ...dateDraft });
    }}>
      <span>CDD range</span>
      <label>From <input type="date" aria-label="CDD from date" value={dateDraft.start} max={dateDraft.end || undefined} onChange={(event) => setDateDraft((current) => ({ ...current, start: event.target.value }))} /></label>
      <label>To <input type="date" aria-label="CDD to date" value={dateDraft.end} min={dateDraft.start || undefined} onChange={(event) => setDateDraft((current) => ({ ...current, end: event.target.value }))} /></label>
      <button type="submit">Apply</button>
      {(dateDraft.start || dateDraft.end || period.start || period.end) && <button type="button" className="ppc-completion-date-clear" onClick={() => { setDateDraft({ start: '', end: '' }); setPeriod({ start: '', end: '' }); setDateError(''); }}>Clear</button>}
      {dateError && <small role="alert">{dateError}</small>}
    </form>
    {error && <p className="ppc-history-error" role="alert">{error}</p>}
    {loading ? <div className="ppc-completion-empty" role="status">Loading {personView ? 'person' : 'customer'} details…</div> : !error && entities.length === 0 ? <div className="ppc-completion-empty">No {personView ? 'people' : 'customers'} match this search and the selected filters.</div> : <div className="ppc-completion-grid">{visible.map((entity) => {
      const rows = entity.item_ids.map((id) => rowsById.get(id)).filter(Boolean).sort(compareOrderPriority);
      return <article className="ppc-entity-pair" key={entity.key}><div className="ppc-entity-detail"><header><h3>{entity.name}</h3><p>{entity.total_pos} PO{entity.total_pos === 1 ? '' : 's'} · {entity.due_pos} due · {entity.future_pos} upcoming{entity.overdue_pending_pos > 0 ? ` · ${entity.overdue_pending_pos} overdue` : ''}{entity.due_today_pending_pos > 0 ? ` · ${entity.due_today_pending_pos} due today` : ''}</p></header><EntityOrders rows={rows} entity={entity} personView={personView} onOpenItem={onOpenItem} /></div><CompletionGauge entity={entity} /></article>;
    })}</div>}
    <div className="ppc-completion-footer"><details><summary><Info size={12} /> How performance is calculated</summary><p>The CDD range filters both the entries and scores by the whole PO’s original final line CDD, including both selected dates. Blank dates mean no limit. A due PO has its final line CDD on or before today. Completion reflects the current recorded status, not a historical snapshot at the To date. The original recorded CDD is used where available. A PO is complete only when every line is Delivered. Completed late POs count as complete; future-due POs are excluded from both sides of the fraction. Each PO counts once per customer or assigned person, even when it has several lines or phases. Needs attention ranks overdue pending POs first, then due-today pending POs, then lowest completion percentage. Entities with no due POs appear last. Person results share the whole PO delivery outcome; they do not score individual phase work.</p></details>{!loading && entities.length > 0 && <div className="ppc-completion-pagination"><span>{(page - 1) * 4 + 1}–{Math.min(page * 4, entities.length)} of {entities.length} {personView ? 'people' : 'customers'}</span><button type="button" aria-label="Previous four cards" disabled={page <= 1} onClick={() => setPageState({ key, page: page - 1 })}><ChevronLeft size={14} /></button><button type="button" aria-label="Next four cards" disabled={page >= pageCount} onClick={() => setPageState({ key, page: page + 1 })}><ChevronRight size={14} /></button></div>}</div>
  </section>;
}
