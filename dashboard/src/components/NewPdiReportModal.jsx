import { useEffect, useMemo, useState } from 'react';
import { Plus, X, CheckCircle2, AlertCircle } from 'lucide-react';
import {
  getPdiFinalOptions,
  createPdiReport,
  savePdiReading,
  submitPdiReport,
} from '../api/analytics';

const thStyle = {
  border: '1px solid #CBD5E1',
  padding: '8px 10px',
  fontSize: 12,
  fontWeight: 700,
  backgroundColor: '#F8FAFC',
  color: '#0F172A',
  textAlign: 'center',
};

const tdStyle = {
  border: '1px solid #CBD5E1',
  padding: '6px 8px',
  fontSize: 12,
  color: '#0F172A',
};

function todayIso() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function isVisualParam(param) {
  const mt = (param?.measurement_type || '').toLowerCase();
  return mt === 'visual' || mt === 'pass_fail' || mt === 'attribute';
}

export default function NewPdiReportModal({ onClose, onCreated }) {
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [companies, setCompanies] = useState([]);
  const [parts, setParts] = useState([]);

  const [companyName, setCompanyName] = useState('');
  const [customCompany, setCustomCompany] = useState('');
  const [selectedPartId, setSelectedPartId] = useState('');
  const [selectedTemplateId, setSelectedTemplateId] = useState('');
  const [reportDate, setReportDate] = useState(todayIso());
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [suppliedQty, setSuppliedQty] = useState('');
  const [readings, setReadings] = useState({});

  useEffect(() => {
    let active = true;
    setLoading(true);
    getPdiFinalOptions()
      .then((res) => {
        if (!active) return;
        const comps = res.data?.companies || [];
        const pts = res.data?.parts || [];
        setCompanies(comps);
        setParts(pts);
        if (comps.length > 0) setCompanyName(comps[0]);
        else setCompanyName('__custom__');
        if (pts.length > 0) {
          setSelectedPartId(String(pts[0].id));
          if (pts[0].templates?.length > 0) {
            setSelectedTemplateId(String(pts[0].templates[0].id));
          }
        }
      })
      .catch((err) => {
        if (!active) return;
        setError(err?.response?.data?.error || 'Failed to load Final Inspection parts and companies.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const selectedPart = useMemo(
    () => parts.find((p) => String(p.id) === String(selectedPartId)) || null,
    [parts, selectedPartId]
  );

  const templates = useMemo(() => selectedPart?.templates || [], [selectedPart]);

  const selectedTemplate = useMemo(
    () => templates.find((t) => String(t.id) === String(selectedTemplateId)) || templates[0] || null,
    [templates, selectedTemplateId]
  );

  const parameters = useMemo(() => selectedTemplate?.parameters || [], [selectedTemplate]);

  useEffect(() => {
    if (!selectedPart) return;
    if (selectedPart.templates?.length > 0) {
      const exists = selectedPart.templates.some((t) => String(t.id) === String(selectedTemplateId));
      if (!exists) {
        setSelectedTemplateId(String(selectedPart.templates[0].id));
      }
    } else {
      setSelectedTemplateId('');
    }
  }, [selectedPart, selectedTemplateId]);

  useEffect(() => {
    const initial = {};
    parameters.forEach((param) => {
      const visual = isVisualParam(param);
      initial[param.id] = {
        1: visual ? 'pass' : '',
        2: visual ? 'pass' : '',
        3: visual ? 'pass' : '',
        4: visual ? 'pass' : '',
        5: visual ? 'pass' : '',
        remarks: '',
      };
    });
    setReadings(initial);
  }, [selectedTemplate?.id, parameters]);

  const handleReadingChange = (paramId, field, value) => {
    setReadings((prev) => ({
      ...prev,
      [paramId]: {
        ...(prev[paramId] || {}),
        [field]: value,
      },
    }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    const resolvedCompany = companyName === '__custom__' ? customCompany.trim() : companyName.trim();
    if (!resolvedCompany) {
      setError('Please select or enter a Company Name.');
      return;
    }
    if (!selectedPart || !selectedTemplate) {
      setError('Please select a Part with Final Inspection parameters.');
      return;
    }
    if (parameters.length === 0) {
      setError('Selected Final Inspection operation has no parameters.');
      return;
    }

    for (const param of parameters) {
      const row = readings[param.id] || {};
      const visual = isVisualParam(param);
      for (const sample of [1, 2, 3, 4, 5]) {
        const val = String(row[sample] ?? '').trim();
        if (!val) {
          setError(`Please fill all 5 samples (X1-X5) for "${param.parameter_name}".`);
          return;
        }
        if (!visual && Number.isNaN(Number(val))) {
          setError(`Sample X${sample} for "${param.parameter_name}" must be a valid number.`);
          return;
        }
      }
    }

    setSubmitting(true);
    try {
      const createRes = await createPdiReport({
        machine_id: selectedTemplate.machine_id || selectedPart.machine_id || undefined,
        template_id: selectedTemplate.id,
        report_date: reportDate,
        customer_name: resolvedCompany,
        invoice_number: invoiceNumber.trim(),
        supplied_quantity: suppliedQty === '' ? 0 : Number(suppliedQty),
      });
      const report = createRes.data;
      const reportId = report.report_id || report.id;

      for (const param of parameters) {
        const row = readings[param.id] || {};
        const visual = isVisualParam(param);
        for (const sample of [1, 2, 3, 4, 5]) {
          const val = String(row[sample] ?? '').trim();
          const payload = {
            parameter_id: param.id,
            sample_number: sample,
            remarks: sample === 1 ? (row.remarks || '').trim() : '',
          };
          if (visual) {
            payload.judgement = val.toLowerCase();
            payload.value_text = val.toUpperCase();
          } else {
            payload.numeric_value = val;
            payload.value_text = val;
          }
          await savePdiReading(reportId, payload);
        }
      }

      const submitRes = await submitPdiReport(reportId);
      onCreated(submitRes.data);
    } catch (err) {
      setError(err?.response?.data?.error || 'Failed to save and submit PDI report.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="presentation"
      onClick={onClose}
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
          width: 'min(1180px, 100%)',
          maxHeight: 'calc(100vh - 40px)',
          overflowY: 'auto',
          background: '#FFFFFF',
          borderRadius: 12,
          padding: 22,
          boxShadow: '0 24px 80px rgba(15, 23, 42, 0.35)',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 18, fontWeight: 700, color: '#0F172A' }}>
              New Pre-Dispatch Inspection (PDI) Report
            </h2>
            <p style={{ margin: '4px 0 0', fontSize: 12, color: '#64748B' }}>
              Select Company Name and Part to load Final Inspection parameters directly.
            </p>
          </div>
          <button
            type="button"
            className="btn btn-outline"
            onClick={onClose}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '6px 12px' }}
          >
            <X size={15} /> Close
          </button>
        </div>

        {error && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              padding: '10px 12px',
              marginBottom: 14,
              borderRadius: 8,
              background: '#FEF2F2',
              border: '1px solid #FECACA',
              color: '#B91C1C',
              fontSize: 13,
            }}
          >
            <AlertCircle size={16} />
            <span>{error}</span>
          </div>
        )}

        {loading ? (
          <div style={{ padding: 40, textAlign: 'center', color: '#64748B' }}>
            Loading Final Inspection options…
          </div>
        ) : parts.length === 0 ? (
          <div style={{ padding: 32, textAlign: 'center', color: '#64748B', background: '#F8FAFC', borderRadius: 8 }}>
            No Final Inspection parameters found in database. Upload and approve a Control Plan with
            <strong> No Machine (PDI / Final)</strong> assigned to Final Inspection operations first.
          </div>
        ) : (
          <form onSubmit={handleSubmit}>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
                gap: 12,
                marginBottom: 18,
                padding: 14,
                background: '#F8FAFC',
                borderRadius: 8,
                border: '1px solid #E2E8F0',
              }}
            >
              <div>
                <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: '#334155', marginBottom: 4 }}>
                  Company Name *
                </label>
                <select
                  className="form-control"
                  value={companyName}
                  onChange={(e) => setCompanyName(e.target.value)}
                  style={{ width: '100%' }}
                >
                  {companies.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                  <option value="__custom__">+ Enter other company…</option>
                </select>
                {companyName === '__custom__' && (
                  <input
                    type="text"
                    className="form-control"
                    placeholder="Enter company name"
                    value={customCompany}
                    onChange={(e) => setCustomCompany(e.target.value)}
                    style={{ width: '100%', marginTop: 6 }}
                  />
                )}
              </div>

              <div>
                <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: '#334155', marginBottom: 4 }}>
                  Part *
                </label>
                <select
                  className="form-control"
                  value={selectedPartId}
                  onChange={(e) => setSelectedPartId(e.target.value)}
                  style={{ width: '100%' }}
                >
                  {parts.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.part_number} — {p.part_name}
                    </option>
                  ))}
                </select>
              </div>

              {templates.length > 1 && (
                <div>
                  <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: '#334155', marginBottom: 4 }}>
                    Final Inspection Operation *
                  </label>
                  <select
                    className="form-control"
                    value={selectedTemplate?.id || ''}
                    onChange={(e) => setSelectedTemplateId(e.target.value)}
                    style={{ width: '100%' }}
                  >
                    {templates.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.operation_number ? `Op ${t.operation_number} — ` : ''}{t.name} ({t.parameter_count})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: '#334155', marginBottom: 4 }}>
                  Report Date *
                </label>
                <input
                  type="date"
                  className="form-control"
                  value={reportDate}
                  onChange={(e) => setReportDate(e.target.value)}
                  style={{ width: '100%' }}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: '#334155', marginBottom: 4 }}>
                  Invoice No.
                </label>
                <input
                  type="text"
                  className="form-control"
                  placeholder="Optional"
                  value={invoiceNumber}
                  onChange={(e) => setInvoiceNumber(e.target.value)}
                  style={{ width: '100%' }}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: '#334155', marginBottom: 4 }}>
                  Total Lot / Supplied Qty
                </label>
                <input
                  type="number"
                  min="0"
                  className="form-control"
                  placeholder="0"
                  value={suppliedQty}
                  onChange={(e) => setSuppliedQty(e.target.value)}
                  style={{ width: '100%' }}
                />
              </div>
            </div>

            <div style={{ overflowX: 'auto', marginBottom: 18 }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 960 }}>
                <thead>
                  <tr>
                    <th rowSpan={2} style={{ ...thStyle, width: 46 }}>Sr</th>
                    <th rowSpan={2} style={{ ...thStyle, textAlign: 'left', minWidth: 180 }}>Parameter</th>
                    <th rowSpan={2} style={{ ...thStyle, width: 64 }}>SC/CC</th>
                    <th rowSpan={2} style={{ ...thStyle, minWidth: 130 }}>Specification</th>
                    <th rowSpan={2} style={{ ...thStyle, minWidth: 110 }}>Gauge / Method</th>
                    <th colSpan={5} style={thStyle}>Observations (X1 – X5)</th>
                    <th rowSpan={2} style={{ ...thStyle, minWidth: 120 }}>Remarks</th>
                  </tr>
                  <tr>
                    {[1, 2, 3, 4, 5].map((n) => (
                      <th key={n} style={{ ...thStyle, width: 88, backgroundColor: '#F1F5F9' }}>X{n}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {parameters.map((param, idx) => {
                    const visual = isVisualParam(param);
                    const row = readings[param.id] || {};
                    return (
                      <tr key={param.id}>
                        <td style={{ ...tdStyle, textAlign: 'center' }}>{idx + 1}</td>
                        <td style={tdStyle}>
                          <div style={{ fontWeight: 600 }}>{param.parameter_name}</div>
                          <div style={{ fontSize: 11, color: '#64748B' }}>{param.parameter_code}</div>
                        </td>
                        <td style={{ ...tdStyle, textAlign: 'center' }}>
                          {param.sc_cc || (param.is_critical ? 'CC' : '—')}
                        </td>
                        <td style={{ ...tdStyle, textAlign: 'center' }}>
                          {param.specification || (
                            param.lower_limit != null && param.upper_limit != null
                              ? `${param.lower_limit} – ${param.upper_limit}${param.unit ? ` ${param.unit}` : ''}`
                              : '—'
                          )}
                        </td>
                        <td style={{ ...tdStyle, textAlign: 'center' }}>{param.inspection_method || '—'}</td>
                        {[1, 2, 3, 4, 5].map((sample) => {
                          const val = row[sample] ?? '';
                          const numVal = Number(val);
                          const hasBounds = !visual && val !== '' && !Number.isNaN(numVal)
                            && param.lower_limit != null && param.upper_limit != null;
                          const outOfSpec = hasBounds && (
                            numVal < Number(param.lower_limit) || numVal > Number(param.upper_limit)
                          );
                          return (
                            <td key={sample} style={tdStyle}>
                              {visual ? (
                                <select
                                  value={val || 'pass'}
                                  onChange={(e) => handleReadingChange(param.id, sample, e.target.value)}
                                  style={{
                                    width: '100%',
                                    padding: '4px 6px',
                                    borderRadius: 4,
                                    border: '1px solid #CBD5E1',
                                    fontSize: 12,
                                    backgroundColor: val === 'fail' ? '#FEF2F2' : '#FFFFFF',
                                    color: val === 'fail' ? '#B91C1C' : '#0F172A',
                                  }}
                                >
                                  <option value="pass">PASS</option>
                                  <option value="fail">FAIL</option>
                                  <option value="na">N/A</option>
                                </select>
                              ) : (
                                <input
                                  type="number"
                                  step="any"
                                  value={val}
                                  onChange={(e) => handleReadingChange(param.id, sample, e.target.value)}
                                  placeholder={`X${sample}`}
                                  style={{
                                    width: '100%',
                                    padding: '4px 6px',
                                    borderRadius: 4,
                                    border: outOfSpec ? '1px solid #EF4444' : '1px solid #CBD5E1',
                                    backgroundColor: outOfSpec ? '#FEF2F2' : '#FFFFFF',
                                    color: outOfSpec ? '#B91C1C' : '#0F172A',
                                    fontSize: 12,
                                    textAlign: 'center',
                                  }}
                                />
                              )}
                            </td>
                          );
                        })}
                        <td style={tdStyle}>
                          <input
                            type="text"
                            value={row.remarks || ''}
                            onChange={(e) => handleReadingChange(param.id, 'remarks', e.target.value)}
                            placeholder="OK / notes"
                            style={{
                              width: '100%',
                              padding: '4px 6px',
                              borderRadius: 4,
                              border: '1px solid #CBD5E1',
                              fontSize: 12,
                            }}
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
              <button type="button" className="btn btn-outline" onClick={onClose} disabled={submitting}>
                Cancel
              </button>
              <button
                type="submit"
                className="btn btn-primary"
                disabled={submitting}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
              >
                <CheckCircle2 size={16} />
                {submitting ? 'Saving & Submitting…' : 'Save & Submit PDI Report'}
              </button>
            </div>
          </form>
        )}
      </section>
    </div>
  );
}
