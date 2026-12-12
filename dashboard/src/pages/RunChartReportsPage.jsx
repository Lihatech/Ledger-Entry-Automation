import { useEffect, useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import Header from '../components/layout/Header';
import Breadcrumbs from '../components/layout/Breadcrumbs';
import api from '../api/axios';

const fmt = (value, digits = 4) => {
  const n = Number(value);
  return Number.isFinite(n) ? n.toFixed(digits).replace(/0+$/, '').replace(/\.$/, '') : '—';
};

function RunChartGraph({ report }) {
  const readings = report.readings || [];
  const lower = Number(report.lower_limit);
  const nominal = Number(report.nominal_value);
  const upper = Number(report.upper_limit);
  const lowerWarning = Number(report.lower_warning_boundary);
  const upperWarning = Number(report.upper_warning_boundary);

  const width = 1000;
  const height = 400;
  const left = 64;
  const right = width - 74;
  const top = 16;
  const bottom = height - 34;
  const plotW = right - left;
  const plotH = bottom - top;
  const cols = Math.max(33, readings.length);

  const specSpan = Math.max(upper - lower, 0.001);
  const graphMin = lower - specSpan * 0.15;
  const graphMax = upper + specSpan * 0.15;
  const clamp = (v) => Math.max(graphMin, Math.min(graphMax, Number(v)));
  const y = (value) => top + ((graphMax - clamp(value)) / (graphMax - graphMin)) * plotH;
  const x = (index) => left + ((index + 0.5) / cols) * plotW;

  const points = readings.map((r, i) => `${x(i)},${y(r.measured_value)}`).join(' ');
  const band = (from, to, color) => (
    <rect x={left} y={y(to)} width={plotW} height={Math.max(0, y(from) - y(to))} fill={color} />
  );

  const zoneBands = [
    { low: upper, high: graphMax, label: 'Red Zone' },
    { low: upperWarning, high: upper, label: 'Yellow Zone' },
    { low: lowerWarning, high: upperWarning, label: 'Green Zone' },
    { low: lower, high: lowerWarning, label: 'Yellow Zone' },
    { low: graphMin, high: lower, label: 'Red Zone' },
  ];

  return (
    <div style={{ overflowX: 'auto', border: '1px solid #CBD5E1', borderRadius: 10, padding: 10, background: '#fff' }}>
      <svg viewBox={`0 0 ${width} ${height}`} style={{ minWidth: 820, width: '100%', height: 'auto', display: 'block' }} role="img" aria-label="Saved run chart graph">
        {/* Stop-light zones */}
        {band(graphMin, lower, '#EF4444')}
        {band(lower, lowerWarning, '#FEF08A')}
        {band(lowerWarning, upperWarning, '#A3D63F')}
        {band(upperWarning, upper, '#FEF08A')}
        {band(upper, graphMax, '#EF4444')}

        {/* 30-row horizontal & 33+-col vertical grid */}
        {Array.from({ length: 31 }, (_, row) => {
          const gy = top + (row / 30) * plotH;
          return <line key={`r-${row}`} x1={left} x2={right} y1={gy} y2={gy} stroke="#334155" strokeWidth="0.45" />;
        })}
        {Array.from({ length: cols + 1 }, (_, col) => {
          const gx = left + (col / cols) * plotW;
          return <line key={`c-${col}`} x1={gx} x2={gx} y1={top} y2={bottom} stroke="#334155" strokeWidth="0.45" />;
        })}

        {/* Limit & Nominal lines */}
        <line x1={left} x2={right} y1={y(upper)} y2={y(upper)} stroke="#DC2626" strokeWidth="1.6" />
        <line x1={left} x2={right} y1={y(nominal)} y2={y(nominal)} stroke="#111827" strokeWidth="1.8" />
        <line x1={left} x2={right} y1={y(lower)} y2={y(lower)} stroke="#DC2626" strokeWidth="1.6" />

        {/* Left axis box with IN MICRONS + 4 zone boundary values */}
        <rect x={4} y={top} width={left - 4} height={plotH} fill="none" stroke="#111827" strokeWidth="1.1" />
        <text x={(4 + left) / 2} y={top + plotH / 2 - 4} textAnchor="middle" fontSize="9" fontWeight="700" fill="#111827">IN</text>
        <text x={(4 + left) / 2} y={top + plotH / 2 + 7} textAnchor="middle" fontSize="9" fontWeight="700" fill="#111827">MICRONS</text>
        {[
          { val: upper, color: '#B91C1C' },
          { val: upperWarning, color: '#B45309' },
          { val: lowerWarning, color: '#B45309' },
          { val: lower, color: '#B91C1C' },
        ].map((b, idx) => (
          <g key={idx}>
            <line x1={left - 5} x2={left} y1={y(b.val)} y2={y(b.val)} stroke={b.color} strokeWidth="1.2" />
            <text x={left - 7} y={y(b.val) + 3.5} textAnchor="end" fontSize="10" fontWeight="700" fill={b.color}>{fmt(b.val)}</text>
          </g>
        ))}

        {/* Bold black connecting line */}
        {readings.length >= 2 && (
          <polyline points={points} fill="none" stroke="#000000" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />
        )}

        {/* Dots + readable value pills */}
        {readings.map((reading, index) => {
          const cx = x(index);
          const cy = y(reading.measured_value);
          const valLabel = fmt(reading.measured_value);
          const pillW = Math.max(24, valLabel.length * 6.5 + 6);
          const labelY = cy - 18 < top ? cy + 16 : cy - 10;
          const dotColor = reading.zone === 'red' ? '#B91C1C' : reading.zone === 'yellow' ? '#D97706' : '#15803D';
          return (
            <g key={reading.reading_id || index}>
              <circle cx={cx} cy={cy} r="4.5" fill={dotColor} stroke="#000000" strokeWidth="1.3" />
              <rect x={cx - pillW / 2} y={labelY - 9} width={pillW} height={12} rx="2" fill="#FFFFFF" opacity="0.92" />
              <text x={cx} y={labelY} textAnchor="middle" fontSize="9.5" fontWeight="700" fill="#0F172A">{valLabel}</text>
            </g>
          );
        })}

        {/* Job No. row with individual column boxes */}
        <rect x={4} y={bottom} width={left - 4} height={24} fill="#F8FAFC" stroke="#111827" strokeWidth="1.1" />
        <text x={(4 + left) / 2} y={bottom + 16} textAnchor="middle" fontSize="10" fontWeight="700" fill="#111827">Job No.</text>
        <rect x={left} y={bottom} width={plotW} height={24} fill="none" stroke="#111827" strokeWidth="1.1" />
        {Array.from({ length: cols }, (_, idx) => {
          const gx = left + (idx / cols) * plotW;
          const pieceNo = idx < readings.length ? readings[idx].piece_number : idx + 1;
          return (
            <g key={`job-${idx}`}>
              {idx > 0 && <line x1={gx} x2={gx} y1={bottom} y2={bottom + 24} stroke="#111827" strokeWidth="0.6" />}
              <text x={x(idx)} y={bottom + 16} textAnchor="middle" fontSize="9.5" fontWeight="700" fill="#111827">{pieceNo}</text>
            </g>
          );
        })}

        {/* Right-side Zone label box */}
        <rect x={right} y={top} width={width - right - 4} height={plotH} fill="none" stroke="#111827" strokeWidth="1.1" />
        <rect x={right} y={bottom} width={width - right - 4} height={24} fill="#F8FAFC" stroke="#111827" strokeWidth="1.1" />
        {[upper, upperWarning, lowerWarning, lower].map((val, idx) => (
          <line key={`zb-${idx}`} x1={right} x2={width - 4} y1={y(val)} y2={y(val)} stroke="#111827" strokeWidth="0.7" />
        ))}
        {zoneBands.map((z, idx) => (
          <text key={`zl-${idx}`} x={(right + width - 4) / 2} y={(y(z.low) + y(z.high)) / 2 + 3.5} textAnchor="middle" fontSize="9.5" fontWeight="700" fill="#111827">
            {z.label}
          </text>
        ))}

        {/* Outer frame */}
        <rect x={4} y={top} width={width - 8} height={plotH + 24} fill="none" stroke="#111827" strokeWidth="1.3" />
      </svg>
    </div>
  );
}

export default function RunChartReportsPage() {
  const [reports, setReports] = useState([]);
  const [selected, setSelected] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filters, setFilters] = useState({ from_date: '', to_date: '', shift: '', search: '' });
  const [downloading, setDownloading] = useState(false);

  const loadReports = async () => {
    setLoading(true);
    setError('');
    try {
      const params = Object.fromEntries(Object.entries(filters).filter(([, value]) => value));
      const response = await api.get('/api/inspections/run-chart/reports/', { params });
      setReports(Array.isArray(response.data) ? response.data : []);
    } catch (err) {
      setError(err.response?.data?.detail || err.response?.data?.error || 'Unable to load completed run charts.');
      setReports([]);
    } finally { setLoading(false); }
  };

  useEffect(() => { loadReports(); }, []);

  const openReport = async (summary) => {
    try {
      const response = await api.get(`/api/inspections/run-chart/reports/${summary.report_id}/`);
      setSelected(response.data);
    } catch (err) {
      setError(err.response?.data?.error || 'Unable to load saved graph readings.');
    }
  };

  const downloadReport = async () => {
    if (!selected || downloading) return;
    setDownloading(true);
    try {
      const response = await api.get(`/api/inspections/run-chart/reports/${selected.report_id}/pdf/`, { responseType: 'blob' });
      const url = window.URL.createObjectURL(response.data);
      const link = document.createElement('a');
      link.href = url;
      link.download = response.headers['content-disposition']?.match(/filename="?([^";]+)"?/i)?.[1]
        || `RunChart_${selected.machine_code}_${selected.report_date}.pdf`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => window.URL.revokeObjectURL(url), 1000);
    } catch (err) {
      setError(err.response?.data?.error || 'Unable to download the run chart report.');
    } finally {
      setDownloading(false);
    }
  };

  const summaryText = useMemo(() => `${reports.length} completed run chart${reports.length === 1 ? '' : 's'}`, [reports.length]);
  return (
    <>
      <Header title="Run Chart Reports" subtitle="Completed shift-wise critical-parameter run charts saved from the mobile app" />
      <div className="page-content bg-gradient-animated" style={{ padding: 24 }}>
        <div style={{ maxWidth: 1200, margin: '0 auto' }}>
          <Breadcrumbs items={[{ label: 'Quality Analyzer', to: '/quality-analyzer' }, { label: 'Run Chart Reports' }]} />
          <section className="card" style={{ padding: 20, marginBottom: 18 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 16, alignItems: 'center', flexWrap: 'wrap' }}>
              <div><h2 style={{ margin: 0, color: '#0F172A' }}>Completed Run Charts</h2><p style={{ color: '#64748B', margin: '6px 0 0' }}>{summaryText}. Historical readings are retained even if a machine is deactivated.</p></div>
              <button className="btn btn-outline" onClick={loadReports}>Refresh</button>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))', gap: 10, marginTop: 16 }}>
              <input type="date" value={filters.from_date} onChange={(e) => setFilters({ ...filters, from_date: e.target.value })} />
              <input type="date" value={filters.to_date} onChange={(e) => setFilters({ ...filters, to_date: e.target.value })} />
              <select value={filters.shift} onChange={(e) => setFilters({ ...filters, shift: e.target.value })}><option value="">All shifts</option><option value="I">Shift I</option><option value="II">Shift II</option><option value="III">Shift III</option></select>
              <input placeholder="Machine, part, operation, parameter..." value={filters.search} onChange={(e) => setFilters({ ...filters, search: e.target.value })} />
              <button className="btn btn-primary" onClick={loadReports}>Apply filters</button>
            </div>
          </section>
          {error && <div className="alert alert-error" style={{ marginBottom: 16 }}>{error}</div>}
          <section className="card" style={{ overflowX: 'auto', padding: 0 }}>
            {loading ? <div style={{ padding: 28 }}>Loading completed run charts…</div> : reports.length === 0 ? <div style={{ padding: 36, textAlign: 'center', color: '#64748B' }}>No completed run charts found.</div> : (
              <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 900 }}>
                <thead><tr>{['Date / Shift', 'Machine', 'Part', 'Operation', 'Critical parameter', 'Operator', 'Readings', ''].map((heading) => <th key={heading} style={{ textAlign: 'left', padding: 14, borderBottom: '1px solid #E2E8F0', color: '#475569', fontSize: 12 }}>{heading}</th>)}</tr></thead>
                <tbody>{reports.map((report) => <tr key={report.report_id}>
                  <td style={{ padding: 14 }}>{report.report_date}<br /><small>Shift {report.shift}</small></td>
                  <td style={{ padding: 14 }}><strong>{report.machine_code}</strong><br /><small>{report.machine_name}</small></td>
                  <td style={{ padding: 14 }}>{report.part_number}<br /><small>{report.part_name}</small></td>
                  <td style={{ padding: 14 }}>{report.operation_name}</td>
                  <td style={{ padding: 14 }}><strong>{report.parameter_name}</strong><br /><small>{report.lower_limit} – {report.upper_limit} {report.unit}</small></td>
                  <td style={{ padding: 14 }}>{report.operator_name}</td>
                  <td style={{ padding: 14 }}>{report.reading_count}</td>
                  <td style={{ padding: 14 }}><button className="btn btn-outline" onClick={() => openReport(report)}>View graph</button></td>
                </tr>)}</tbody>
              </table>
            )}
          </section>
          {selected && <div
            role="presentation"
            onClick={() => setSelected(null)}
            style={{
              position: 'fixed',
              inset: 0,
              zIndex: 1000,
              background: 'rgba(15, 23, 42, 0.58)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: 24,
            }}
          >
            <section
              role="dialog"
              aria-modal="true"
              aria-labelledby="run-chart-dialog-title"
              className="card"
              onClick={(event) => event.stopPropagation()}
              style={{
                width: 'min(1100px, 100%)',
                maxHeight: 'calc(100vh - 48px)',
                overflowY: 'auto',
                padding: 20,
                boxShadow: '0 24px 80px rgba(15, 23, 42, 0.35)',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'start', gap: 12 }}>
                <div>
                  <h2 id="run-chart-dialog-title" style={{ margin: 0 }}>{selected.machine_code} · {selected.parameter_name}</h2>
                  <p style={{ color: '#64748B', margin: '6px 0 0' }}>{selected.part_number} · {selected.operation_name} · Shift {selected.shift} · {selected.report_date} · {selected.operator_name}</p>
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button className="btn btn-outline" onClick={downloadReport} disabled={downloading} title="Download complete PDF run chart report">
                    <Download size={16} /> {downloading ? 'Downloading…' : 'Download PDF'}
                  </button>
                  <button className="btn btn-outline" onClick={() => setSelected(null)}>Close</button>
                </div>
              </div>
              <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap', margin: '18px 0 10px', color: '#475569', fontSize: 13 }}><span>Red: limits / outside limits</span><span>Yellow: limit to midpoint</span><span>Green: midpoint to midpoint</span></div>
              <RunChartGraph report={selected} />
            </section>
          </div>}
        </div>
      </div>
    </>
  );
}
