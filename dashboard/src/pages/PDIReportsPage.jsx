import React, { useEffect, useRef, useState } from 'react';
import { ClipboardCheck, RefreshCw, Eye, FileSpreadsheet, X, Plus } from 'lucide-react';
import Header from '../components/layout/Header';
import Breadcrumbs from '../components/layout/Breadcrumbs';
import NewPdiReportModal from '../components/NewPdiReportModal';
import { downloadPdiReportExcel, getPdiReport, getPdiReports } from '../api/analytics';

const statusLabels = {
  draft: 'Draft',
  in_progress: 'In Progress',
  submitted: 'Submitted',
  approved: 'Approved',
  rejected: 'Rejected',
};

const thCell = {
  border: '1px solid #0F172A',
  padding: '6px 8px',
  backgroundColor: '#E0F2FE',
  color: '#0F172A',
  fontWeight: 700,
  fontSize: 12,
  textAlign: 'center',
};

const tdCell = {
  border: '1px solid #0F172A',
  padding: '6px 8px',
  color: '#0F172A',
  fontSize: 12,
};

export default function PDIReportsPage() {
  const [reports, setReports] = useState([]);
  const [date, setDate] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [showNewModal, setShowNewModal] = useState(false);
  const requestVersion = useRef(0);

  const load = async () => {
    const version = ++requestVersion.current;
    setLoading(true);
    setError('');
    try {
      const response = await getPdiReports({ ...(date ? { date } : {}), page });
      if (version !== requestVersion.current) return;
      setReports(response.data?.results || response.data || []);
      setHasMore(Boolean(response.data?.has_more));
    } catch (err) {
      if (version !== requestVersion.current) return;
      setError(err.response?.data?.detail || err.response?.data?.error || 'Unable to load PDI reports.');
    } finally {
      if (version === requestVersion.current) setLoading(false);
    }
  };

  useEffect(() => { load(); }, [date, page]);

  const openReportModal = async (report) => {
    setDetailLoading(true);
    setDetail(report);
    try {
      const response = await getPdiReport(report.report_id);
      setDetail(response.data);
    } catch (err) {
      setError(err.response?.data?.detail || err.response?.data?.error || 'Unable to load PDI report details.');
    } finally {
      setDetailLoading(false);
    }
  };

  const handleDownloadExcel = async () => {
    if (!detail || downloading) return;
    setDownloading(true);
    try {
      const response = await downloadPdiReportExcel(detail.report_id);
      const url = window.URL.createObjectURL(response.data);
      const link = document.createElement('a');
      link.href = url;
      link.download = response.headers['content-disposition']?.match(/filename="?([^";]+)"?/i)?.[1]
        || `PDI_Report_${detail.report_number}_${detail.report_date}.xlsx`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => window.URL.revokeObjectURL(url), 1000);
    } catch (err) {
      setError(err.response?.data?.error || 'Unable to download Excel report.');
    } finally {
      setDownloading(false);
    }
  };

  const inspectorName = detail ? (detail.submitted_by || detail.created_by || '—') : '—';
  const companyDisplay = detail ? (detail.company_name || detail.factory_name || '—') : '—';
  const factoryBanner = detail ? (detail.factory_name || detail.company_name || 'PRE-DISPATCH') : 'PRE-DISPATCH';
  const snapshotRows = detail?.parameter_snapshot || [];

  return (
    <>
      <Header title="PDI Reports" />
      <div className="page-content bg-gradient-animated" style={{ padding: '24px' }}>
        <div style={{ maxWidth: '1200px', margin: '0 auto' }}>
          <Breadcrumbs items={[{ label: 'Quality Analyzer', to: '/quality-analyzer' }, { label: 'PDI Reports' }]} />
          <div className="card" style={{ padding: 24, borderRadius: 16 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
              <div>
                <h2 style={{ margin: 0, display: 'flex', gap: 8, alignItems: 'center' }}><ClipboardCheck size={22} /> Pre-Dispatch Inspection Reports</h2>
                <p style={{ color: '#64748B', marginBottom: 0 }}>Submitted mobile reports with five inspected jobs for every parameter.</p>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <input type="date" value={date} onChange={(event) => { setDate(event.target.value); setPage(1); }} style={{ padding: '10px 12px', border: '1px solid #CBD5E1', borderRadius: 8 }} />
                <button className="btn btn-secondary" onClick={load} disabled={loading}><RefreshCw size={16} /></button>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => setShowNewModal(true)}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                >
                  <Plus size={16} /> New PDI Report
                </button>
              </div>
            </div>
            {error && <div style={{ marginTop: 16, color: '#B91C1C' }}>{error}</div>}
            {loading ? <p style={{ marginTop: 24 }}>Loading PDI reports…</p> : reports.length === 0 ? <p style={{ marginTop: 24, color: '#64748B' }}>No PDI reports found.</p> : (
              <div style={{ marginTop: 24, display: 'grid', gap: 12 }}>
                {reports.map((report) => (
                  <div key={report.report_id} style={{ border: '1px solid #E2E8F0', borderRadius: 12, background: '#fff', padding: 16, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
                    <div>
                      <strong>{report.report_number}</strong>
                      <div style={{ color: '#475569', marginTop: 6 }}>{report.machine_code} · {report.part_number} ({report.part_name}) · {report.operation_name}</div>
                    </div>
                    <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
                      <span>{report.report_date}</span>
                      <span style={{ color: report.overall_judgement === 'fail' ? '#B91C1C' : report.overall_judgement === 'pass' ? '#047857' : '#B45309', fontWeight: 700 }}>
                        {report.overall_judgement?.toUpperCase()}
                      </span>
                      <span>{statusLabels[report.status] || report.status}</span>
                      <button
                        type="button"
                        className="btn btn-outline"
                        onClick={() => openReportModal(report)}
                        style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '6px 12px' }}
                      >
                        <Eye size={15} /> View
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
            {!loading && (page > 1 || hasMore) && (
              <div style={{ marginTop: 16, display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button className="btn btn-secondary" disabled={page === 1} onClick={() => setPage((value) => value - 1)}>Previous</button>
                <span style={{ padding: '8px 4px' }}>Page {page}</span>
                <button className="btn btn-secondary" disabled={!hasMore} onClick={() => setPage((value) => value + 1)}>Next</button>
              </div>
            )}
          </div>
        </div>
      </div>

      {detail && (
        <div
          role="presentation"
          onClick={() => setDetail(null)}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 1000,
            background: 'rgba(15, 23, 42, 0.58)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 20,
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            onClick={(event) => event.stopPropagation()}
            style={{
              width: 'min(1120px, 100%)',
              maxHeight: 'calc(100vh - 40px)',
              overflowY: 'auto',
              background: '#FFFFFF',
              borderRadius: 12,
              padding: 20,
              boxShadow: '0 24px 80px rgba(15, 23, 42, 0.35)',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginBottom: 14, flexWrap: 'wrap' }}>
              <div style={{ fontWeight: 700, fontSize: 15, color: '#0F172A' }}>
                {detail.report_number} · {detail.part_number}
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  onClick={handleDownloadExcel}
                  disabled={downloading || detailLoading}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    padding: '7px 14px',
                    borderRadius: 6,
                    border: '1px solid #86EFAC',
                    background: '#F0FDF4',
                    color: '#166534',
                    fontWeight: 700,
                    fontSize: 12,
                    cursor: downloading ? 'not-allowed' : 'pointer',
                  }}
                >
                  <FileSpreadsheet size={15} /> {downloading ? 'Downloading…' : 'Download Excel (.xlsx)'}
                </button>
                <button
                  type="button"
                  className="btn btn-outline"
                  onClick={() => setDetail(null)}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '7px 12px' }}
                >
                  <X size={15} /> Close
                </button>
              </div>
            </div>

            {detailLoading ? (
              <div style={{ padding: 40, textAlign: 'center', color: '#64748B' }}>Loading report format…</div>
            ) : (
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 920 }}>
                  <tbody>
                    <tr>
                      <td colSpan={2} rowSpan={2} style={{ ...thCell, fontSize: 12 }}>
                        {factoryBanner.toUpperCase()}
                      </td>
                      <td colSpan={7} rowSpan={2} style={{ ...thCell, fontSize: 16 }}>
                        PRE-DISPATCH INSPECTION REPORT
                      </td>
                      <td colSpan={2} style={{ ...thCell, textAlign: 'left', fontSize: 11 }}>
                        Format No.:- QA/FR-06
                      </td>
                    </tr>
                    <tr>
                      <td colSpan={2} style={{ ...thCell, textAlign: 'left', fontSize: 11, fontWeight: 500 }}>
                        Rev. No.-00/01.07.2024
                      </td>
                    </tr>
                    <tr>
                      <td colSpan={4} style={{ ...tdCell, fontWeight: 700 }}>
                        Company Name:- {companyDisplay}
                      </td>
                      <td colSpan={7} style={tdCell}>
                        Machine:- {detail.machine_code} ({detail.machine_name}) &nbsp;|&nbsp; Operation:- {detail.operation_name}
                      </td>
                    </tr>
                    <tr>
                      <td colSpan={4} style={{ ...tdCell, fontWeight: 700 }}>
                        Date:- {detail.report_date}
                      </td>
                      <td colSpan={1} style={tdCell}>
                        Heat No. :- —
                      </td>
                      <td colSpan={6} style={{ ...tdCell, fontWeight: 700 }}>
                        Part Name &amp; No.:- {detail.part_name} ({detail.part_number})
                      </td>
                    </tr>
                    <tr>
                      <th rowSpan={2} style={thCell}>Sr No</th>
                      <th rowSpan={2} style={thCell}>Description of Parameter</th>
                      <th rowSpan={2} style={thCell}>SC/CC</th>
                      <th rowSpan={2} style={thCell}>Specification</th>
                      <th rowSpan={2} style={thCell}>TYPE OF GAUGE &amp; TOOL</th>
                      <th colSpan={5} style={thCell}>SIPL Observations</th>
                      <th rowSpan={2} style={thCell}>Remarks</th>
                    </tr>
                    <tr>
                      {[1, 2, 3, 4, 5].map((n) => (
                        <th key={n} style={{ ...thCell, backgroundColor: '#F1F5F9', width: 58 }}>{n}</th>
                      ))}
                    </tr>
                    {snapshotRows.map((parameter, index) => {
                      const readings = detail.readings || [];
                      const rowRemarks = [];
                      const obsCells = [1, 2, 3, 4, 5].map((sample) => {
                        const r = readings.find((item) => item.parameter_id === parameter.id && item.sample_number === sample);
                        if (r?.remarks) rowRemarks.push(r.remarks);
                        const displayVal = r ? (r.value_text || r.numeric_value || r.judgement?.toUpperCase()) : '—';
                        return { sample, displayVal, isFail: r?.judgement === 'fail' };
                      });
                      const anyFail = obsCells.some((c) => c.isFail);
                      return (
                        <tr key={parameter.id || index}>
                          <td style={{ ...tdCell, textAlign: 'center' }}>{index + 1}</td>
                          <td style={tdCell}>{parameter.parameter_code} - {parameter.parameter_name}</td>
                          <td style={{ ...tdCell, textAlign: 'center' }}>{parameter.sc_cc || (parameter.is_critical ? 'CC' : '-')}</td>
                          <td style={{ ...tdCell, textAlign: 'center' }}>{parameter.specification || '-'}</td>
                          <td style={{ ...tdCell, textAlign: 'center' }}>{parameter.inspection_method || '-'}</td>
                          {obsCells.map((obs) => (
                            <td
                              key={obs.sample}
                              style={{
                                ...tdCell,
                                textAlign: 'center',
                                fontWeight: 600,
                                color: obs.isFail ? '#B91C1C' : '#0F172A',
                              }}
                            >
                              {obs.displayVal}
                            </td>
                          ))}
                          <td style={{ ...tdCell, textAlign: 'center', fontWeight: 600, color: anyFail ? '#B91C1C' : '#166534' }}>
                            {rowRemarks.length ? rowRemarks.join('; ') : anyFail ? 'FAIL' : 'OK'}
                          </td>
                        </tr>
                      );
                    })}
                    <tr>
                      <td colSpan={4} style={{ ...tdCell, fontWeight: 700 }}>
                        Inspection by: {inspectorName}
                      </td>
                      <td colSpan={3} style={{ ...tdCell, fontWeight: 700 }}>
                        Total lot size: {detail.supplied_quantity ?? 0}
                      </td>
                      <td colSpan={4} style={{ ...tdCell, fontWeight: 700 }}>
                        Approved by: {detail.approved_by || '____________________'}
                      </td>
                    </tr>
                    <tr>
                      <td colSpan={4} style={tdCell}>
                        Report No.: {detail.report_number}
                      </td>
                      <td colSpan={7} style={{ ...tdCell, fontWeight: 700 }}>
                        Invoice No.: {detail.invoice_number || '—'}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}
      {showNewModal && (
        <NewPdiReportModal
          onClose={() => setShowNewModal(false)}
          onCreated={(createdReport) => {
            setShowNewModal(false);
            load();
            if (createdReport) {
              setDetail(createdReport);
            }
          }}
        />
      )}
    </>
  );
}
