import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Loader2,
  Ruler,
  Search,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import Header from '../components/layout/Header';
import Breadcrumbs from '../components/layout/Breadcrumbs';
import {
  approveInstrumentImport,
  downloadInstrumentTemplate,
  getCalibrationEquipment,
  parseInstrumentExcel,
} from '../api/calibration';

const INSTRUMENT_TYPES = [
  'Vernier Caliper',
  'Micrometer',
  'Bore Dial Gauge',
  'Plug Gauge',
  'Thread Plug Gauge',
  'Ring Gauge',
  'Snap Gauge',
  'Height Gauge',
  'Depth Gauge',
  'Dial Indicator',
  'Surface Roughness Tester',
  'Hardness Tester',
  'CMM',
  'Feeler Gauge',
  'Slip Gauge',
  'Pressure Gauge',
  'Other',
];

export default function InstrumentsMasterPage() {
  const navigate = useNavigate();
  const fileInputRef = useRef(null);

  const [equipment, setEquipment] = useState([]);
  const [loadingDir, setLoadingDir] = useState(true);
  const [search, setSearch] = useState('');

  const [isDragging, setIsDragging] = useState(false);
  const [downloadingTpl, setDownloadingTpl] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [approving, setApproving] = useState(false);
  const [uploadedFileName, setUploadedFileName] = useState('');

  const [pendingRows, setPendingRows] = useState([]);
  const [selectedKeys, setSelectedKeys] = useState(new Set());
  const [feedback, setFeedback] = useState(null);

  const loadDirectory = async () => {
    setLoadingDir(true);
    try {
      const res = await getCalibrationEquipment();
      const list = Array.isArray(res.data) ? res.data : res.data?.results || [];
      setEquipment(list);
    } catch {
      setFeedback({ type: 'error', text: 'Failed to load instruments & gauges from Calibration module.' });
    } finally {
      setLoadingDir(false);
    }
  };

  useEffect(() => {
    loadDirectory();
  }, []);

  const handleDownloadTemplate = async () => {
    setDownloadingTpl(true);
    setFeedback(null);
    try {
      const res = await downloadInstrumentTemplate();
      const blob = new Blob([res.data], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'instruments_gauges_template.xlsx';
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err?.response?.data?.error || err?.response?.data?.detail || 'Could not download Excel template.',
      });
    } finally {
      setDownloadingTpl(false);
    }
  };

  const processExcelFile = async (file) => {
    if (!file) return;
    setParsing(true);
    setFeedback(null);
    setUploadedFileName(file.name);
    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await parseInstrumentExcel(formData);
      const rows = (res.data?.rows || []).map((r, i) => ({
        ...r,
        _key: `${r.row_number || i}-${i}`,
      }));
      setPendingRows(rows);
      setSelectedKeys(new Set(rows.filter((r) => r.is_valid).map((r) => r._key)));
      setFeedback({
        type: res.data?.error_count > 0 ? 'error' : 'success',
        text: `Extracted ${rows.length} instrument/gauge row(s) from "${file.name}": ${res.data?.valid_count || 0} ready, ${res.data?.error_count || 0} with issues.`,
      });
    } catch (err) {
      setPendingRows([]);
      setSelectedKeys(new Set());
      setFeedback({
        type: 'error',
        text: err?.response?.data?.error || err?.response?.data?.detail || 'Failed to parse the uploaded Excel file.',
      });
    } finally {
      setParsing(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleDrop = (e) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer?.files?.[0];
    if (file) processExcelFile(file);
  };

  const handleRowChange = (key, field, value) => {
    setPendingRows((prev) =>
      prev.map((row) => (row._key === key ? { ...row, [field]: value } : row))
    );
  };

  const toggleSelect = (key) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (selectedKeys.size === pendingRows.length) {
      setSelectedKeys(new Set());
    } else {
      setSelectedKeys(new Set(pendingRows.map((r) => r._key)));
    }
  };

  const handleApproveSelected = async () => {
    const selected = pendingRows.filter((r) => selectedKeys.has(r._key));
    if (selected.length === 0) return;

    setApproving(true);
    setFeedback(null);
    try {
      const res = await approveInstrumentImport(selected);
      const createdCount = res.data?.created_count || 0;
      const failed = res.data?.failed || [];

      if (failed.length > 0) {
        const failedByRow = new Map(failed.map((f) => [f.row_number, f]));
        setPendingRows((prev) =>
          prev
            .filter((r) => !selectedKeys.has(r._key) || failedByRow.has(r.row_number))
            .map((r) => (failedByRow.has(r.row_number) ? { ...r, ...failedByRow.get(r.row_number) } : r))
        );
        setSelectedKeys(new Set());
      } else {
        setPendingRows((prev) => prev.filter((r) => !selectedKeys.has(r._key)));
        setSelectedKeys(new Set());
      }

      setFeedback({
        type: 'success',
        text: `Approved and added ${createdCount} instrument/gauge(s) to the Calibration module.${failed.length ? ` ${failed.length} row(s) still need fixes.` : ''}`,
      });
      await loadDirectory();
    } catch (err) {
      const failed = err?.response?.data?.failed || [];
      if (failed.length > 0) {
        const failedByRow = new Map(failed.map((f) => [f.row_number, f]));
        setPendingRows((prev) =>
          prev.map((r) => (failedByRow.has(r.row_number) ? { ...r, ...failedByRow.get(r.row_number) } : r))
        );
      }
      setFeedback({
        type: 'error',
        text: err?.response?.data?.error || err?.response?.data?.detail || 'Could not approve selected instruments.',
      });
    } finally {
      setApproving(false);
    }
  };

  const filteredEquipment = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return equipment;
    return equipment.filter((e) =>
      [e.equipment_id, e.equipment_name, e.equipment_type, e.manufacturer, e.department, e.location]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q))
    );
  }, [equipment, search]);

  return (
    <>
      <Header
        title="List of Instruments & Gauges"
        subtitle="Download Excel template, upload filled instrument lists, and approve them directly into the Calibration module"
      />

      <div
        className="page-content"
        style={{
          padding: '24px 28px',
          maxWidth: '1400px',
          width: '100%',
          minWidth: 0,
          boxSizing: 'border-box',
          margin: '0 auto',
          display: 'flex',
          flexDirection: 'column',
          gap: '20px',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px' }}>
          <Breadcrumbs
            items={[
              { label: 'Master Database', to: '/master-database' },
              { label: 'List of Instruments & Gauges' },
            ]}
          />
          <button
            type="button"
            onClick={() => navigate('/master-database')}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              padding: '8px 14px',
              borderRadius: '8px',
              border: '1px solid #E2E8F0',
              background: '#FFFFFF',
              color: '#334155',
              fontSize: '13px',
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            <ArrowLeft size={15} />
            Back to Master Database
          </button>
        </div>

        {feedback && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '10px',
              padding: '12px 16px',
              borderRadius: '10px',
              border: `1px solid ${feedback.type === 'success' ? '#BBF7D0' : '#FECACA'}`,
              background: feedback.type === 'success' ? '#F0FDF4' : '#FEF2F2',
              color: feedback.type === 'success' ? '#166534' : '#991B1B',
              fontSize: '13.5px',
              fontWeight: 500,
            }}
          >
            {feedback.type === 'success' ? <CheckCircle2 size={18} /> : <AlertCircle size={18} />}
            <span>{feedback.text}</span>
          </div>
        )}

        {/* Excel Template & Drop Zone Card */}
        <div
          style={{
            background: '#FFFFFF',
            borderRadius: '14px',
            border: '1px solid #E2E8F0',
            padding: '22px 24px',
            width: '100%',
            minWidth: 0,
            boxSizing: 'border-box',
            boxShadow: '0 1px 3px rgba(15, 23, 42, 0.04)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '14px', marginBottom: '18px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
              <div
                style={{
                  width: '44px',
                  height: '44px',
                  borderRadius: '11px',
                  background: '#FEF3C7',
                  color: '#D97706',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <FileSpreadsheet size={22} />
              </div>
              <div>
                <h2 style={{ margin: 0, fontSize: '16px', fontWeight: 700, color: '#0F172A' }}>
                  Bulk Instruments & Gauges Onboarding via Excel
                </h2>
                <p style={{ margin: '2px 0 0', fontSize: '13px', color: '#64748B' }}>
                  1. Download template · 2. Drop filled Excel here · 3. Review & approve into Calibration module
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={handleDownloadTemplate}
              disabled={downloadingTpl}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '8px',
                padding: '10px 16px',
                borderRadius: '9px',
                border: '1px solid #D97706',
                background: '#FEF3C7',
                color: '#92400E',
                fontSize: '13.5px',
                fontWeight: 600,
                cursor: downloadingTpl ? 'not-allowed' : 'pointer',
              }}
            >
              {downloadingTpl ? <Loader2 size={16} className="animate-spin" /> : <Download size={16} />}
              Download Excel Template
            </button>
          </div>

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            onClick={() => fileInputRef.current?.click()}
            style={{
              border: `2px dashed ${isDragging ? '#D97706' : '#CBD5E1'}`,
              background: isDragging ? '#FFFBEB' : '#F8FAFC',
              borderRadius: '12px',
              padding: '28px 20px',
              textAlign: 'center',
              cursor: 'pointer',
              transition: 'all 0.15s ease',
            }}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.xlsm,.xls"
              style={{ display: 'none' }}
              onChange={(e) => processExcelFile(e.target.files?.[0])}
            />
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '8px' }}>
              {parsing ? (
                <Loader2 size={28} color="#D97706" className="animate-spin" />
              ) : (
                <UploadCloud size={30} color="#D97706" />
              )}
              <div style={{ fontSize: '14px', fontWeight: 600, color: '#0F172A' }}>
                {parsing
                  ? `Extracting instruments & gauges from "${uploadedFileName}"...`
                  : 'Drop filled Excel (.xlsx / .xls) here, or click to browse'}
              </div>
              <div style={{ fontSize: '12.5px', color: '#64748B' }}>
                Approved rows are automatically registered in the Calibration module with history cards & due dates.
              </div>
            </div>
          </div>
        </div>

        {/* Pending Approval Table */}
        {pendingRows.length > 0 && (
          <div
            style={{
              background: '#FFFFFF',
              borderRadius: '14px',
              border: '1px solid #CBD5E1',
              padding: '20px 22px',
              width: '100%',
              minWidth: 0,
              boxSizing: 'border-box',
              boxShadow: '0 2px 6px rgba(15, 23, 42, 0.05)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px', marginBottom: '14px' }}>
              <div>
                <h3 style={{ margin: 0, fontSize: '15.5px', fontWeight: 700, color: '#0F172A' }}>
                  Pending Approval ({pendingRows.length} extracted)
                </h3>
                <p style={{ margin: '2px 0 0', fontSize: '12.5px', color: '#64748B' }}>
                  Edit any field inline if needed, select rows, then click Approve to add them to Calibration.
                </p>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <button
                  type="button"
                  onClick={() => {
                    setPendingRows([]);
                    setSelectedKeys(new Set());
                  }}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    padding: '8px 13px',
                    borderRadius: '8px',
                    border: '1px solid #E2E8F0',
                    background: '#FFFFFF',
                    color: '#475569',
                    fontSize: '13px',
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  <Trash2 size={14} />
                  Clear
                </button>
                <button
                  type="button"
                  disabled={approving || selectedKeys.size === 0}
                  onClick={handleApproveSelected}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '7px',
                    padding: '9px 16px',
                    borderRadius: '8px',
                    border: 'none',
                    background: approving || selectedKeys.size === 0 ? '#94A3B8' : '#16A34A',
                    color: '#FFFFFF',
                    fontSize: '13.5px',
                    fontWeight: 600,
                    cursor: approving || selectedKeys.size === 0 ? 'not-allowed' : 'pointer',
                  }}
                >
                  {approving ? <Loader2 size={15} className="animate-spin" /> : <CheckCircle2 size={15} />}
                  Approve & Add to Calibration ({selectedKeys.size})
                </button>
              </div>
            </div>

            <div style={{ width: '100%', maxWidth: '100%', overflowX: 'auto', paddingBottom: '4px' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px' }}>
                <thead>
                  <tr style={{ background: '#F8FAFC', borderBottom: '1px solid #E2E8F0', textAlign: 'left', color: '#475569' }}>
                    <th style={{ padding: '8px 6px', width: '28px' }}>
                      <input
                        type="checkbox"
                        checked={pendingRows.length > 0 && selectedKeys.size === pendingRows.length}
                        onChange={toggleSelectAll}
                      />
                    </th>
                    <th style={{ padding: '8px 6px' }}>Status</th>
                    <th style={{ padding: '8px 4px' }}>Equip ID</th>
                    <th style={{ padding: '8px 4px' }}>Name</th>
                    <th style={{ padding: '8px 4px' }}>Type</th>
                    <th style={{ padding: '8px 4px' }}>Make</th>
                    <th style={{ padding: '8px 4px' }}>Range</th>
                    <th style={{ padding: '8px 4px' }}>Least Count</th>
                    <th style={{ padding: '8px 4px' }}>Location</th>
                    <th style={{ padding: '8px 4px' }}>Freq (d)</th>
                    <th style={{ padding: '8px 4px' }}>Last Cal</th>
                  </tr>
                </thead>
                <tbody>
                  {pendingRows.map((row) => (
                    <tr
                      key={row._key}
                      style={{
                        borderBottom: '1px solid #F1F5F9',
                        background: row.is_valid ? '#FFFFFF' : '#FFFBFB',
                      }}
                    >
                      <td style={{ padding: '6px' }}>
                        <input
                          type="checkbox"
                          checked={selectedKeys.has(row._key)}
                          onChange={() => toggleSelect(row._key)}
                        />
                      </td>
                      <td style={{ padding: '6px', minWidth: '68px' }}>
                        {row.is_valid ? (
                          <span
                            style={{
                              display: 'inline-block',
                              padding: '2px 8px',
                              borderRadius: '999px',
                              background: '#DCFCE7',
                              color: '#166534',
                              fontWeight: 600,
                              fontSize: '11px',
                            }}
                          >
                            Ready
                          </span>
                        ) : (
                          <div style={{ minWidth: '130px' }}>
                            <span
                              style={{
                                display: 'inline-block',
                                padding: '2px 8px',
                                borderRadius: '999px',
                                background: '#FEE2E2',
                                color: '#991B1B',
                                fontWeight: 600,
                                fontSize: '11px',
                              }}
                            >
                              Needs Fix
                            </span>
                            <div style={{ fontSize: '11px', color: '#B91C1C', marginTop: '3px' }}>
                              {(row.errors || []).join(' ')}
                            </div>
                          </div>
                        )}
                      </td>
                      <td style={{ padding: '4px' }}>
                        <input
                          type="text"
                          value={row.equipment_id || ''}
                          onChange={(e) => handleRowChange(row._key, 'equipment_id', e.target.value)}
                          style={{ width: '84px', padding: '4px 6px', borderRadius: '6px', border: '1px solid #CBD5E1', fontSize: '12px' }}
                        />
                      </td>
                      <td style={{ padding: '4px' }}>
                        <input
                          type="text"
                          value={row.equipment_name || ''}
                          onChange={(e) => handleRowChange(row._key, 'equipment_name', e.target.value)}
                          style={{ width: '100%', minWidth: '135px', boxSizing: 'border-box', padding: '4px 6px', borderRadius: '6px', border: '1px solid #CBD5E1', fontSize: '12px' }}
                        />
                      </td>
                      <td style={{ padding: '4px' }}>
                        <select
                          value={INSTRUMENT_TYPES.includes(row.equipment_type) ? row.equipment_type : 'Other'}
                          onChange={(e) => handleRowChange(row._key, 'equipment_type', e.target.value)}
                          style={{ width: '100%', minWidth: '120px', boxSizing: 'border-box', padding: '4px 6px', borderRadius: '6px', border: '1px solid #CBD5E1', fontSize: '12px' }}
                        >
                          {INSTRUMENT_TYPES.map((t) => (
                            <option key={t} value={t}>
                              {t}
                            </option>
                          ))}
                        </select>
                      </td>
                      {[
                        { field: 'manufacturer', minW: '86px' },
                        { field: 'range_size', minW: '80px' },
                        { field: 'least_count', minW: '72px' },
                        { field: 'location', minW: '100px' },
                      ].map(({ field, minW }) => (
                        <td key={field} style={{ padding: '4px' }}>
                          <input
                            type="text"
                            value={row[field] || ''}
                            onChange={(e) => handleRowChange(row._key, field, e.target.value)}
                            style={{ width: '100%', minWidth: minW, boxSizing: 'border-box', padding: '4px 6px', borderRadius: '6px', border: '1px solid #CBD5E1', fontSize: '12px' }}
                          />
                        </td>
                      ))}
                      <td style={{ padding: '4px' }}>
                        <input
                          type="number"
                          min="1"
                          value={row.calibration_frequency_days ?? 365}
                          onChange={(e) => handleRowChange(row._key, 'calibration_frequency_days', e.target.value)}
                          style={{ width: '64px', padding: '4px 6px', borderRadius: '6px', border: '1px solid #CBD5E1', fontSize: '12px' }}
                        />
                      </td>
                      <td style={{ padding: '4px' }}>
                        <input
                          type="date"
                          value={row.last_calibration_date || ''}
                          onChange={(e) => handleRowChange(row._key, 'last_calibration_date', e.target.value)}
                          style={{ padding: '4px 6px', borderRadius: '6px', border: '1px solid #CBD5E1', fontSize: '12px' }}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Current Calibration Instruments & Gauges Directory */}
        <div
          style={{
            background: '#FFFFFF',
            borderRadius: '14px',
            border: '1px solid #E2E8F0',
            padding: '20px 24px',
            width: '100%',
            minWidth: 0,
            boxSizing: 'border-box',
            boxShadow: '0 1px 3px rgba(15, 23, 42, 0.04)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px', marginBottom: '16px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <Ruler size={19} color="#D97706" />
              <h3 style={{ margin: 0, fontSize: '15.5px', fontWeight: 700, color: '#0F172A' }}>
                Registered Instruments & Gauges ({filteredEquipment.length})
              </h3>
            </div>
            <div style={{ position: 'relative', width: '280px', maxWidth: '100%' }}>
              <Search
                size={15}
                color="#94A3B8"
                style={{ position: 'absolute', left: '11px', top: '50%', transform: 'translateY(-50%)' }}
              />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search ID, name, type, location..."
                style={{
                  width: '100%',
                  boxSizing: 'border-box',
                  padding: '8px 12px 8px 34px',
                  borderRadius: '8px',
                  border: '1px solid #CBD5E1',
                  fontSize: '13px',
                }}
              />
            </div>
          </div>

          {loadingDir ? (
            <div style={{ padding: '24px', textAlign: 'center', color: '#64748B', fontSize: '13.5px' }}>
              Loading instruments & gauges...
            </div>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
                <thead>
                  <tr style={{ background: '#F8FAFC', borderBottom: '1px solid #E2E8F0', textAlign: 'left', color: '#475569' }}>
                    <th style={{ padding: '10px 10px' }}>Equip ID</th>
                    <th style={{ padding: '10px 10px' }}>Name</th>
                    <th style={{ padding: '10px 10px' }}>Type</th>
                    <th style={{ padding: '10px 10px' }}>Range / Least Count</th>
                    <th style={{ padding: '10px 10px' }}>Dept / Location</th>
                    <th style={{ padding: '10px 10px' }}>Frequency</th>
                    <th style={{ padding: '10px 10px' }}>Next Due</th>
                    <th style={{ padding: '10px 10px' }}>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredEquipment.map((eq) => (
                    <tr key={eq.id} style={{ borderBottom: '1px solid #F1F5F9' }}>
                      <td style={{ padding: '10px', fontWeight: 600, color: '#0F172A' }}>{eq.equipment_id}</td>
                      <td style={{ padding: '10px', color: '#0F172A' }}>
                        <div>{eq.equipment_name}</div>
                        {eq.manufacturer && (
                          <div style={{ fontSize: '11.5px', color: '#94A3B8' }}>{eq.manufacturer}</div>
                        )}
                      </td>
                      <td style={{ padding: '10px', color: '#334155' }}>{eq.equipment_type}</td>
                      <td style={{ padding: '10px', color: '#334155' }}>
                        {[eq.range_size, eq.least_count].filter(Boolean).join(' · ') || '—'}
                      </td>
                      <td style={{ padding: '10px', color: '#334155' }}>
                        {[eq.department, eq.location].filter(Boolean).join(' / ') || '—'}
                      </td>
                      <td style={{ padding: '10px', color: '#334155' }}>{eq.calibration_frequency_days} days</td>
                      <td style={{ padding: '10px', color: '#334155', fontFamily: 'monospace' }}>
                        {eq.next_calibration_date}
                      </td>
                      <td style={{ padding: '10px' }}>
                        <span
                          style={{
                            display: 'inline-block',
                            padding: '2px 9px',
                            borderRadius: '999px',
                            fontSize: '11.5px',
                            fontWeight: 600,
                            background: eq.status === 'Valid' ? '#DCFCE7' : eq.status === 'Overdue' ? '#FEE2E2' : '#FEF3C7',
                            color: eq.status === 'Valid' ? '#166534' : eq.status === 'Overdue' ? '#991B1B' : '#92400E',
                          }}
                        >
                          {eq.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                  {filteredEquipment.length === 0 && (
                    <tr>
                      <td colSpan={8} style={{ padding: '24px', textAlign: 'center', color: '#94A3B8' }}>
                        No instruments or gauges found.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </>
  );
}
