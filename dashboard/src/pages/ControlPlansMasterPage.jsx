import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  FileSpreadsheet,
  Loader2,
  Search,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import Header from '../components/layout/Header';
import Breadcrumbs from '../components/layout/Breadcrumbs';
import {
  approveControlPlanImport,
  getMasterMachinesList,
  getMasterParametersList,
  parseControlPlanExcel,
} from '../api/parts';

const MEASUREMENT_TYPES = [
  { value: 'dimensional', label: 'Dimensional' },
  { value: 'visual', label: 'Visual' },
  { value: 'surface', label: 'Surface' },
  { value: 'min_limit', label: 'Min Limit' },
  { value: 'max_limit', label: 'Max Limit' },
  { value: 'weight', label: 'Weight' },
];

export default function ControlPlansMasterPage() {
  const navigate = useNavigate();
  const fileInputRef = useRef(null);

  const [existingParams, setExistingParams] = useState([]);
  const [machines, setMachines] = useState([]);
  const [loadingDir, setLoadingDir] = useState(true);
  const [search, setSearch] = useState('');

  const [isDragging, setIsDragging] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [approving, setApproving] = useState(false);
  const [uploadedFileName, setUploadedFileName] = useState('');

  const [partNumber, setPartNumber] = useState('');
  const [partName, setPartName] = useState('');
  const [bulkMachineId, setBulkMachineId] = useState('');
  const [pendingRows, setPendingRows] = useState([]);
  const [selectedKeys, setSelectedKeys] = useState(new Set());
  const [feedback, setFeedback] = useState(null);

  const loadDirectory = async () => {
    setLoadingDir(true);
    try {
      const [paramsRes, machinesRes] = await Promise.all([
        getMasterParametersList().catch(() => ({ data: [] })),
        getMasterMachinesList().catch(() => ({ data: [] })),
      ]);
      const pList = Array.isArray(paramsRes.data) ? paramsRes.data : paramsRes.data?.results || [];
      const mList = Array.isArray(machinesRes.data) ? machinesRes.data : machinesRes.data?.results || [];
      setExistingParams(pList);
      setMachines(mList);
    } finally {
      setLoadingDir(false);
    }
  };

  useEffect(() => {
    loadDirectory();
  }, []);

  const processFile = async (file) => {
    if (!file) return;
    setParsing(true);
    setFeedback(null);
    setUploadedFileName(file.name);
    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await parseControlPlanExcel(formData);
      const data = res.data || {};
      if (Array.isArray(data.machines) && data.machines.length > 0) {
        setMachines(data.machines);
      }
      setPartNumber(data.part_number || '');
      setPartName(data.part_name || '');
      setBulkMachineId('');

      const rows = (data.rows || []).map((r, i) => ({
        ...r,
        machine_id: r.no_machine_pdi ? 'NO_MACHINE' : r.machine_id,
        _key: `${r.sheet_name || 's'}-${r.row_number || i}-${i}`,
      }));
      setPendingRows(rows);
      setSelectedKeys(new Set(rows.map((r) => r._key)));

      if (rows.length === 0) {
        setFeedback({
          type: 'error',
          text: (data.warnings && data.warnings[0]) || 'No parameters could be extracted from this file.',
        });
      } else {
        setFeedback({
          type: 'success',
          text: `Extracted ${rows.length} parameter(s) across ${data.sheets_parsed?.length || 1} sheet(s) from "${file.name}". Review limits & machines below before approving.`,
        });
      }
    } catch (err) {
      setPendingRows([]);
      setSelectedKeys(new Set());
      setFeedback({
        type: 'error',
        text: err?.response?.data?.error || 'Failed to parse Control Plan Excel file.',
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
    if (file) processFile(file);
  };

  const handleRowChange = (key, field, value) => {
    setPendingRows((prev) =>
      prev.map((row) => (row._key === key ? { ...row, [field]: value } : row))
    );
  };

  const operationGroups = useMemo(() => {
    const map = new Map();
    pendingRows.forEach((r) => {
      const opNo = String(r.operation_number || '').trim();
      const opName = String(r.operation_name || '').trim();
      const opKey = `${opNo}::${opName}`;
      if (!map.has(opKey)) {
        map.set(opKey, {
          opKey,
          operation_number: opNo,
          operation_name: opName,
          keys: [],
          machineIds: new Set(),
        });
      }
      const g = map.get(opKey);
      g.keys.push(r._key);
      g.machineIds.add(r.machine_id ? String(r.machine_id) : '');
    });
    return Array.from(map.values()).map((g) => {
      const selectedCount = g.keys.filter((k) => selectedKeys.has(k)).length;
      const uniqueMids = Array.from(g.machineIds).filter(Boolean);
      return {
        ...g,
        selectedCount,
        allSelected: selectedCount === g.keys.length && g.keys.length > 0,
        machineId: uniqueMids.length === 1 && !g.machineIds.has('') ? uniqueMids[0] : '',
      };
    });
  }, [pendingRows, selectedKeys]);

  const visiblePendingRows = useMemo(() => {
    if (operationGroups.length === 0) return pendingRows;
    const activeOps = new Set(
      operationGroups.filter((g) => g.selectedCount > 0).map((g) => g.opKey)
    );
    return pendingRows.filter((r) => {
      const opKey = `${String(r.operation_number || '').trim()}::${String(r.operation_name || '').trim()}`;
      return activeOps.has(opKey);
    });
  }, [pendingRows, operationGroups]);

  const applyBulkMachine = (machineIdVal) => {
    setBulkMachineId(machineIdVal);
    if (!machineIdVal) return;
    const isNoMachine = machineIdVal === 'NO_MACHINE';
    const mid = isNoMachine ? 'NO_MACHINE' : Number(machineIdVal);
    setPendingRows((prev) =>
      prev.map((r) => (selectedKeys.has(r._key) ? { ...r, machine_id: mid, no_machine_pdi: isNoMachine } : r))
    );
  };

  const toggleOperation = (group) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (group.allSelected) {
        group.keys.forEach((k) => next.delete(k));
      } else {
        group.keys.forEach((k) => next.add(k));
      }
      return next;
    });
  };

  const applyMachineToOperation = (group, machineIdVal) => {
    const isNoMachine = machineIdVal === 'NO_MACHINE';
    const mid = isNoMachine ? 'NO_MACHINE' : (machineIdVal ? Number(machineIdVal) : null);
    const keySet = new Set(group.keys);
    setPendingRows((prev) =>
      prev.map((r) => (keySet.has(r._key) ? { ...r, machine_id: mid, no_machine_pdi: isNoMachine } : r))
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
      const res = await approveControlPlanImport({
        part_number: partNumber,
        part_name: partName,
        parameters: selected.map((r) => ({
          part_number: r.part_number || partNumber,
          part_name: r.part_name || partName,
          operation_number: r.operation_number,
          operation_name: r.operation_name,
          no_machine_pdi: r.machine_id === 'NO_MACHINE' || Boolean(r.no_machine_pdi),
          machine_id: r.machine_id && r.machine_id !== 'NO_MACHINE' ? Number(r.machine_id) : null,
          parameter_name: r.parameter_name,
          measurement_type: r.measurement_type,
          unit: r.unit,
          nominal_value: r.nominal_value,
          lower_limit: r.lower_limit,
          upper_limit: r.upper_limit,
          is_critical: Boolean(r.is_critical),
          measurement_technique: r.measurement_technique,
          sample_size: r.sample_size,
          send_to_operator: Boolean(r.send_to_operator),
          control_method: r.control_method,
        })),
      });
      const created = res.data?.created_count || 0;
      const skipped = res.data?.skipped_duplicates || 0;
      setPendingRows((prev) => prev.filter((r) => !selectedKeys.has(r._key)));
      setSelectedKeys(new Set());
      setFeedback({
        type: 'success',
        text: `Saved ${created} parameter(s) into the database.${skipped ? ` Skipped ${skipped} duplicate(s).` : ''}`,
      });
      await loadDirectory();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err?.response?.data?.error || 'Could not save approved parameters.',
      });
    } finally {
      setApproving(false);
    }
  };

  const filteredExisting = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return existingParams;
    return existingParams.filter((p) =>
      [
        p.part_number,
        p.part_name,
        p.operation_name,
        p.machine_name,
        p.parameter_name,
        p.measurement_technique,
      ]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q))
    );
  }, [existingParams, search]);

  return (
    <>
      <Header
        title="List of Control Plans"
        subtitle="Drop any Control Plan Excel (.xlsx / .xls) to extract parameters, verify limits, assign machines, and approve into database"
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
              { label: 'List of Control Plans' },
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

        {/* Drop Zone Card */}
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
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '16px' }}>
            <div
              style={{
                width: '44px',
                height: '44px',
                borderRadius: '11px',
                background: '#EFF6FF',
                color: '#2563EB',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <FileSpreadsheet size={22} />
            </div>
            <div>
              <h2 style={{ margin: 0, fontSize: '16px', fontWeight: 700, color: '#0F172A' }}>
                Upload Control Plan (.xlsx, .xls)
              </h2>
              <p style={{ margin: '2px 0 0', fontSize: '13px', color: '#64748B' }}>
                Supports single-sheet & multi-sheet Control Plans · Extracts Part, Operation, Machine, Exact Limits & Visual checks for approval
              </p>
            </div>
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
              border: `2px dashed ${isDragging ? '#2563EB' : '#CBD5E1'}`,
              background: isDragging ? '#EFF6FF' : '#F8FAFC',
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
              onChange={(e) => processFile(e.target.files?.[0])}
            />
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '8px' }}>
              {parsing ? (
                <Loader2 size={28} color="#2563EB" className="animate-spin" />
              ) : (
                <UploadCloud size={30} color="#2563EB" />
              )}
              <div style={{ fontSize: '14px', fontWeight: 600, color: '#0F172A' }}>
                {parsing
                  ? `Extracting parameters from "${uploadedFileName}"...`
                  : 'Drop Control Plan Excel (.xlsx / .xls) here, or click to browse'}
              </div>
              <div style={{ fontSize: '12.5px', color: '#64748B' }}>
                Nothing is added to Master Parameters until you review limits and click Approve.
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
                  Pending Approval ({pendingRows.length} extracted · {pendingRows.filter((r) => r.send_to_operator).length} Operator · {pendingRows.filter((r) => !r.send_to_operator).length} Inspector)
                </h3>
                <p style={{ margin: '2px 0 0', fontSize: '12.5px', color: '#64748B' }}>
                  Verify Raw Spec vs. Lower/Upper Limits, assign Machine from List of Machines, then click Approve.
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
                  Approve & Add to Database ({selectedKeys.size})
                </button>
              </div>
            </div>

            {/* Part & Bulk Machine Bar */}
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                gap: '12px',
                padding: '12px 14px',
                borderRadius: '10px',
                background: '#F8FAFC',
                border: '1px solid #E2E8F0',
                marginBottom: '14px',
                alignItems: 'flex-end',
              }}
            >
              <div style={{ flex: '1 1 180px' }}>
                <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 600, color: '#475569', marginBottom: '4px' }}>
                  Part Number *
                </label>
                <input
                  type="text"
                  value={partNumber}
                  onChange={(e) => setPartNumber(e.target.value)}
                  placeholder="e.g. 006520119V1"
                  style={{ width: '100%', boxSizing: 'border-box', padding: '7px 10px', borderRadius: '7px', border: '1px solid #CBD5E1', fontSize: '13px' }}
                />
              </div>
              <div style={{ flex: '2 1 240px' }}>
                <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 600, color: '#475569', marginBottom: '4px' }}>
                  Part Name / Description
                </label>
                <input
                  type="text"
                  value={partName}
                  onChange={(e) => setPartName(e.target.value)}
                  placeholder="e.g. PLANET CARRIER"
                  style={{ width: '100%', boxSizing: 'border-box', padding: '7px 10px', borderRadius: '7px', border: '1px solid #CBD5E1', fontSize: '13px' }}
                />
              </div>
              <div style={{ flex: '1 1 220px' }}>
                <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 600, color: '#475569', marginBottom: '4px' }}>
                  Apply Machine to Selected Rows
                </label>
                <select
                  value={bulkMachineId}
                  onChange={(e) => applyBulkMachine(e.target.value)}
                  style={{ width: '100%', boxSizing: 'border-box', padding: '7px 10px', borderRadius: '7px', border: '1px solid #CBD5E1', fontSize: '13px' }}
                >
                  <option value="">-- Select Machine --</option>
                  {machines.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.machine_code ? `${m.machine_code} — ${m.name || m.machine_name}` : (m.name || m.machine_name)}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Operations Selection & Per-Operation Machine Assignment */}
            {operationGroups.length > 0 && (
              <div
                style={{
                  padding: '12px 14px',
                  borderRadius: '10px',
                  background: '#F8FAFC',
                  border: '1px solid #E2E8F0',
                  marginBottom: '14px',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', marginBottom: '8px' }}>
                  <div style={{ fontSize: '12px', fontWeight: 700, color: '#334155' }}>
                    Operations ({operationGroups.length}) — Tick operations to show &amp; assign a Machine per Operation
                  </div>
                  <button
                    type="button"
                    onClick={toggleSelectAll}
                    style={{
                      padding: '4px 10px',
                      borderRadius: '6px',
                      border: '1px solid #CBD5E1',
                      background: '#FFFFFF',
                      color: '#334155',
                      fontSize: '11.5px',
                      fontWeight: 600,
                      cursor: 'pointer',
                    }}
                  >
                    {selectedKeys.size === pendingRows.length ? 'Untick All' : 'Tick All'}
                  </button>
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                  {operationGroups.map((group) => (
                    <div
                      key={group.opKey}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '8px',
                        padding: '6px 10px',
                        borderRadius: '8px',
                        border: `1px solid ${group.allSelected ? '#93C5FD' : '#CBD5E1'}`,
                        background: group.allSelected ? '#EFF6FF' : '#FFFFFF',
                        fontSize: '12px',
                      }}
                    >
                      <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', cursor: 'pointer', fontWeight: 600, color: '#0F172A' }}>
                        <input
                          type="checkbox"
                          checked={group.allSelected}
                          onChange={() => toggleOperation(group)}
                        />
                        <span>
                          {group.operation_number ? `Op ${group.operation_number}` : 'Op'}
                          {group.operation_name ? ` — ${group.operation_name.slice(0, 26)}${group.operation_name.length > 26 ? '…' : ''}` : ''}
                        </span>
                        <span style={{ fontSize: '11px', color: '#64748B', fontWeight: 500 }}>
                          ({group.selectedCount}/{group.keys.length})
                        </span>
                      </label>
                      <select
                        value={group.machineId}
                        onChange={(e) => applyMachineToOperation(group, e.target.value)}
                        style={{
                          padding: '4px 6px',
                          borderRadius: '6px',
                          border: '1px solid #CBD5E1',
                          fontSize: '11.5px',
                          background: '#FFFFFF',
                          maxWidth: '155px',
                        }}
                      >
                        <option value="">-- Machine --</option>
                        <option value="NO_MACHINE">No Machine (PDI / Final)</option>
                        {machines.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.machine_code ? `${m.machine_code} — ${m.name || m.machine_name}` : (m.name || m.machine_name)}
                          </option>
                        ))}
                      </select>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div style={{ width: '100%', maxWidth: '100%', overflowX: 'auto', paddingBottom: '4px' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px' }}>
                <thead>
                  <tr style={{ background: '#F8FAFC', borderBottom: '1px solid #E2E8F0', textAlign: 'left', color: '#475569' }}>
                    <th style={{ padding: '8px 6px', width: '28px' }}>
                      <input
                        type="checkbox"
                        checked={visiblePendingRows.length > 0 && visiblePendingRows.every((r) => selectedKeys.has(r._key))}
                        onChange={toggleSelectAll}
                      />
                    </th>
                    <th style={{ padding: '8px 4px' }}>Op</th>
                    <th style={{ padding: '8px 4px' }}>Operation Name</th>
                    <th style={{ padding: '8px 4px' }}>Machine (DB)</th>
                    <th style={{ padding: '8px 4px' }}>Parameter</th>
                    <th style={{ padding: '8px 4px' }}>Raw Spec (Excel)</th>
                    <th style={{ padding: '8px 4px' }}>Sample (Size/Freq)</th>
                    <th style={{ padding: '8px 4px', textAlign: 'center', whiteSpace: 'nowrap' }}>Send to Ope.</th>
                    <th style={{ padding: '8px 4px' }}>Type</th>
                    <th style={{ padding: '8px 4px' }}>Unit</th>
                    <th style={{ padding: '8px 4px' }}>Nominal</th>
                    <th style={{ padding: '8px 4px' }}>Lower Limit</th>
                    <th style={{ padding: '8px 4px' }}>Upper Limit</th>
                    <th style={{ padding: '8px 4px', textAlign: 'center' }}>Crit</th>
                  </tr>
                </thead>
                <tbody>
                  {visiblePendingRows.map((row) => (
                    <tr key={row._key} style={{ borderBottom: '1px solid #F1F5F9', background: '#FFFFFF' }}>
                      <td style={{ padding: '5px 6px' }}>
                        <input
                          type="checkbox"
                          checked={selectedKeys.has(row._key)}
                          onChange={() => toggleSelect(row._key)}
                        />
                      </td>
                      <td style={{ padding: '4px' }}>
                        <input
                          type="text"
                          value={row.operation_number || ''}
                          onChange={(e) => handleRowChange(row._key, 'operation_number', e.target.value)}
                          style={{ width: '44px', padding: '4px 6px', borderRadius: '6px', border: '1px solid #CBD5E1', fontSize: '12px' }}
                        />
                      </td>
                      <td style={{ padding: '4px' }}>
                        <input
                          type="text"
                          value={row.operation_name || ''}
                          onChange={(e) => handleRowChange(row._key, 'operation_name', e.target.value)}
                          style={{ width: '100%', minWidth: '130px', boxSizing: 'border-box', padding: '4px 6px', borderRadius: '6px', border: '1px solid #CBD5E1', fontSize: '12px' }}
                        />
                      </td>
                      <td style={{ padding: '4px' }}>
                        <select
                          value={row.machine_id || ''}
                          onChange={(e) => handleRowChange(row._key, 'machine_id', e.target.value)}
                          title={row.machine_raw || ''}
                          style={{ width: '100%', minWidth: '135px', boxSizing: 'border-box', padding: '4px 6px', borderRadius: '6px', border: '1px solid #CBD5E1', fontSize: '12px' }}
                        >
                          <option value="">-- Select Machine --</option>
                          <option value="NO_MACHINE">No Machine (PDI / Final)</option>
                          {machines.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.machine_code ? `${m.machine_code} — ${m.name || m.machine_name}` : (m.name || m.machine_name)}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td style={{ padding: '4px' }}>
                        <input
                          type="text"
                          value={row.parameter_name || ''}
                          onChange={(e) => handleRowChange(row._key, 'parameter_name', e.target.value)}
                          style={{ width: '100%', minWidth: '130px', boxSizing: 'border-box', padding: '4px 6px', borderRadius: '6px', border: '1px solid #CBD5E1', fontSize: '12px' }}
                        />
                      </td>
                      <td style={{ padding: '4px', maxWidth: '140px' }}>
                        <span
                          title={row.raw_spec || ''}
                          style={{
                            display: 'inline-block',
                            padding: '3px 7px',
                            borderRadius: '6px',
                            background: '#F1F5F9',
                            color: '#334155',
                            fontSize: '11.5px',
                            fontFamily: 'monospace',
                            maxWidth: '135px',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {row.raw_spec || '—'}
                        </span>
                      </td>
                      <td style={{ padding: '4px' }}>
                        <input
                          type="text"
                          value={row.sample_size || ''}
                          onChange={(e) => handleRowChange(row._key, 'sample_size', e.target.value)}
                          placeholder="Size / Freq"
                          style={{ width: '100%', minWidth: '105px', boxSizing: 'border-box', padding: '4px 6px', borderRadius: '6px', border: '1px solid #CBD5E1', fontSize: '12px' }}
                        />
                      </td>
                      <td style={{ padding: '4px', textAlign: 'center' }}>
                        <input
                          type="checkbox"
                          checked={Boolean(row.send_to_operator)}
                          onChange={(e) => handleRowChange(row._key, 'send_to_operator', e.target.checked)}
                          title={row.send_to_operator ? 'Allocated to Operator (Hourly)' : 'Allocated to Inspector'}
                        />
                      </td>
                      <td style={{ padding: '4px' }}>
                        <select
                          value={row.measurement_type || 'dimensional'}
                          onChange={(e) => handleRowChange(row._key, 'measurement_type', e.target.value)}
                          style={{ padding: '4px 6px', borderRadius: '6px', border: '1px solid #CBD5E1', fontSize: '12px' }}
                        >
                          {MEASUREMENT_TYPES.map((t) => (
                            <option key={t.value} value={t.value}>
                              {t.label}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td style={{ padding: '4px' }}>
                        <input
                          type="text"
                          value={row.unit || ''}
                          onChange={(e) => handleRowChange(row._key, 'unit', e.target.value)}
                          style={{ width: '54px', padding: '4px 6px', borderRadius: '6px', border: '1px solid #CBD5E1', fontSize: '12px' }}
                        />
                      </td>
                      <td style={{ padding: '4px' }}>
                        <input
                          type="text"
                          value={row.nominal_value ?? ''}
                          onChange={(e) => handleRowChange(row._key, 'nominal_value', e.target.value)}
                          style={{ width: '74px', padding: '4px 6px', borderRadius: '6px', border: '1px solid #CBD5E1', fontSize: '12px' }}
                        />
                      </td>
                      <td style={{ padding: '4px' }}>
                        <input
                          type="text"
                          value={row.lower_limit ?? ''}
                          onChange={(e) => handleRowChange(row._key, 'lower_limit', e.target.value)}
                          style={{ width: '78px', padding: '4px 6px', borderRadius: '6px', border: '1px solid #CBD5E1', fontSize: '12px' }}
                        />
                      </td>
                      <td style={{ padding: '4px' }}>
                        <input
                          type="text"
                          value={row.upper_limit ?? ''}
                          onChange={(e) => handleRowChange(row._key, 'upper_limit', e.target.value)}
                          style={{ width: '78px', padding: '4px 6px', borderRadius: '6px', border: '1px solid #CBD5E1', fontSize: '12px' }}
                        />
                      </td>
                      <td style={{ padding: '4px', textAlign: 'center' }}>
                        <input
                          type="checkbox"
                          checked={Boolean(row.is_critical)}
                          onChange={(e) => handleRowChange(row._key, 'is_critical', e.target.checked)}
                        />
                      </td>
                    </tr>
                  ))}
                  {visiblePendingRows.length === 0 && (
                    <tr>
                      <td colSpan={14} style={{ padding: '24px', textAlign: 'center', color: '#64748B', fontSize: '13px' }}>
                        No operations ticked. Tick an operation above to view its parameters.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Existing Master Parameters Directory */}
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
            <h3 style={{ margin: 0, fontSize: '15.5px', fontWeight: 700, color: '#0F172A' }}>
              Saved Master Parameters ({filteredExisting.length})
            </h3>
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
                placeholder="Search part, operation, parameter..."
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
              Loading saved parameters...
            </div>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12.5px' }}>
                <thead>
                  <tr style={{ background: '#F8FAFC', borderBottom: '1px solid #E2E8F0', textAlign: 'left', color: '#475569' }}>
                    <th style={{ padding: '10px 10px' }}>Part</th>
                    <th style={{ padding: '10px 10px' }}>Operation</th>
                    <th style={{ padding: '10px 10px' }}>Machine</th>
                    <th style={{ padding: '10px 10px' }}>Parameter</th>
                    <th style={{ padding: '10px 10px' }}>Type</th>
                    <th style={{ padding: '10px 10px' }}>Nominal</th>
                    <th style={{ padding: '10px 10px' }}>Limits</th>
                    <th style={{ padding: '10px 10px' }}>Sample (Size/Freq)</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredExisting.slice(0, 100).map((p) => (
                    <tr key={p.id} style={{ borderBottom: '1px solid #F1F5F9' }}>
                      <td style={{ padding: '9px 10px', fontWeight: 600, color: '#0F172A' }}>
                        {p.part_number || '—'}
                      </td>
                      <td style={{ padding: '9px 10px', color: '#334155' }}>
                        {p.operation_number ? `Op ${p.operation_number}${p.operation_name ? ` — ${p.operation_name}` : ''}` : (p.operation_name || '—')}
                      </td>
                      <td style={{ padding: '9px 10px', color: '#334155' }}>{p.machine_name || '—'}</td>
                      <td style={{ padding: '9px 10px', color: '#0F172A', fontWeight: 500 }}>{p.parameter_name}</td>
                      <td style={{ padding: '9px 10px', textTransform: 'capitalize', color: '#475569' }}>
                        {String(p.measurement_type || '').replace(/_/g, ' ')}
                      </td>
                      <td style={{ padding: '9px 10px', color: '#334155' }}>
                        {p.nominal_value} {p.unit}
                      </td>
                      <td style={{ padding: '9px 10px', color: '#334155', fontFamily: 'monospace' }}>
                        {p.lower_limit} – {p.upper_limit}
                      </td>
                      <td style={{ padding: '9px 10px', color: '#334155' }}>
                        {p.sample_size || '—'}
                      </td>
                    </tr>
                  ))}
                  {filteredExisting.length === 0 && (
                    <tr>
                      <td colSpan={8} style={{ padding: '24px', textAlign: 'center', color: '#94A3B8' }}>
                        No parameters found.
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
