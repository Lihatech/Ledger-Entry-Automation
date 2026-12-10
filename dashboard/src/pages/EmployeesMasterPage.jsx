import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Loader2,
  Search,
  Trash2,
  UploadCloud,
  Users,
  AlertCircle,
} from 'lucide-react';
import Header from '../components/layout/Header';
import Breadcrumbs from '../components/layout/Breadcrumbs';
import {
  approveEmployeeImport,
  downloadEmployeeTemplate,
  getPlants,
  getRoles,
  getUsers,
  parseEmployeeExcel,
} from '../api/users';

export default function EmployeesMasterPage() {
  const navigate = useNavigate();
  const fileInputRef = useRef(null);

  const [employees, setEmployees] = useState([]);
  const [roles, setRoles] = useState([]);
  const [plants, setPlants] = useState([]);
  const [loadingDir, setLoadingDir] = useState(true);
  const [search, setSearch] = useState('');

  const [isDragging, setIsDragging] = useState(false);
  const [downloadingTpl, setDownloadingTpl] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [approving, setApproving] = useState(false);
  const [uploadedFileName, setUploadedFileName] = useState('');

  const [pendingRows, setPendingRows] = useState([]);
  const [selectedKeys, setSelectedKeys] = useState(new Set());
  const [feedback, setFeedback] = useState(null); // { type: 'success' | 'error', text: string }

  const loadDirectory = async () => {
    setLoadingDir(true);
    try {
      const [usersRes, rolesRes, plantsRes] = await Promise.all([
        getUsers(),
        getRoles().catch(() => ({ data: [] })),
        getPlants().catch(() => ({ data: [] })),
      ]);
      const uList = Array.isArray(usersRes.data) ? usersRes.data : usersRes.data?.results || [];
      const rList = Array.isArray(rolesRes.data) ? rolesRes.data : rolesRes.data?.results || [];
      const pList = Array.isArray(plantsRes.data) ? plantsRes.data : plantsRes.data?.results || [];
      setEmployees(uList);
      setRoles(rList);
      setPlants(pList);
    } catch {
      setFeedback({ type: 'error', text: 'Failed to load current employees directory.' });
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
      const res = await downloadEmployeeTemplate();
      const blob = new Blob([res.data], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'employee_onboarding_template.xlsx';
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err?.response?.data?.error || 'Could not download Excel template.',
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
      const res = await parseEmployeeExcel(formData);
      const rows = (res.data?.rows || []).map((r, i) => ({
        ...r,
        _key: `${r.row_number || i}-${i}`,
      }));
      setPendingRows(rows);
      const validKeys = new Set(rows.filter((r) => r.is_valid).map((r) => r._key));
      setSelectedKeys(validKeys);
      setFeedback({
        type: res.data?.error_count > 0 ? 'error' : 'success',
        text: `Extracted ${rows.length} row(s) from "${file.name}": ${res.data?.valid_count || 0} ready, ${res.data?.error_count || 0} with issues.`,
      });
    } catch (err) {
      setPendingRows([]);
      setSelectedKeys(new Set());
      setFeedback({
        type: 'error',
        text: err?.response?.data?.error || 'Failed to parse the uploaded Excel file.',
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
      prev.map((row) => {
        if (row._key !== key) return row;
        const updated = { ...row, [field]: value };
        if (field === 'plant') {
          const found = plants.find((p) => String(p.id) === String(value));
          updated.plant_name = found ? found.name : '';
        }
        return updated;
      })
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
      const payload = selected.map((r) => ({
        row_number: r.row_number,
        first_name: r.first_name,
        last_name: r.last_name,
        username: r.username,
        employee_id: r.employee_id,
        email: r.email,
        phone: r.phone,
        role: r.role,
        plant: r.plant_name || r.plant || '',
        password: r.password,
      }));
      const res = await approveEmployeeImport(payload);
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
        text: `Approved and added ${createdCount} employee(s) to the database.${failed.length ? ` ${failed.length} row(s) still need fixes.` : ''}`,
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
        text: err?.response?.data?.error || 'Could not approve selected employees.',
      });
    } finally {
      setApproving(false);
    }
  };

  const filteredEmployees = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return employees;
    return employees.filter((u) =>
      [u.employee_id, u.first_name, u.last_name, u.username, u.email, u.role, u.plant_name]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q))
    );
  }, [employees, search]);

  const roleOptions = useMemo(() => {
    if (roles.length > 0) return roles.map((r) => ({ value: r.slug, label: r.name }));
    return [
      { value: 'operator', label: 'Operator' },
      { value: 'supervisor', label: 'Supervisor' },
      { value: 'inspector', label: 'Inspector' },
      { value: 'quality_engineer', label: 'Quality Engineer' },
      { value: 'calibrator', label: 'Calibrator' },
      { value: 'admin', label: 'Admin' },
    ];
  }, [roles]);

  return (
    <>
      <Header
        title="List of Employees"
        subtitle="Download Excel onboarding template, upload filled sheets, and approve new employees into the database"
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
              { label: 'List of Employees' },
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
                  background: '#ECFEFF',
                  color: '#0891B2',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <FileSpreadsheet size={22} />
              </div>
              <div>
                <h2 style={{ margin: 0, fontSize: '16px', fontWeight: 700, color: '#0F172A' }}>
                  Bulk Employee Onboarding via Excel
                </h2>
                <p style={{ margin: '2px 0 0', fontSize: '13px', color: '#64748B' }}>
                  1. Download template & send it to employees to fill · 2. Drop filled Excel here · 3. Review & approve into database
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
                border: '1px solid #0891B2',
                background: '#ECFEFF',
                color: '#0E7490',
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
              border: `2px dashed ${isDragging ? '#0891B2' : '#CBD5E1'}`,
              background: isDragging ? '#F0FDFA' : '#F8FAFC',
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
              accept=".xlsx,.xlsm"
              style={{ display: 'none' }}
              onChange={(e) => processExcelFile(e.target.files?.[0])}
            />
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '8px' }}>
              {parsing ? (
                <Loader2 size={28} color="#0891B2" className="animate-spin" />
              ) : (
                <UploadCloud size={30} color="#0891B2" />
              )}
              <div style={{ fontSize: '14px', fontWeight: 600, color: '#0F172A' }}>
                {parsing
                  ? `Extracting employee details from "${uploadedFileName}"...`
                  : 'Drop filled Excel (.xlsx) here, or click to browse'}
              </div>
              <div style={{ fontSize: '12.5px', color: '#64748B' }}>
                Extracted rows will appear below for review and approval before being saved to the database.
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
                  Edit any field inline if needed, select the rows you want to onboard, then click Approve.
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
                    <th style={{ padding: '8px 4px' }}>First Name</th>
                    <th style={{ padding: '8px 4px' }}>Last Name</th>
                    <th style={{ padding: '8px 4px' }}>Emp ID</th>
                    <th style={{ padding: '8px 4px' }}>Username</th>
                    <th style={{ padding: '8px 4px' }}>Email</th>
                    <th style={{ padding: '8px 4px' }}>Phone</th>
                    <th style={{ padding: '8px 4px' }}>Role</th>
                    <th style={{ padding: '8px 4px' }}>Plant</th>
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
                              whiteSpace: 'nowrap',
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
                      {[
                        { field: 'first_name', minW: '76px' },
                        { field: 'last_name', minW: '76px' },
                        { field: 'employee_id', minW: '80px' },
                        { field: 'username', minW: '100px' },
                        { field: 'email', minW: '140px' },
                        { field: 'phone', minW: '94px' },
                      ].map(({ field, minW }) => (
                        <td key={field} style={{ padding: '5px 4px' }}>
                          <input
                            type="text"
                            value={row[field] || ''}
                            onChange={(e) => handleRowChange(row._key, field, e.target.value)}
                            style={{
                              width: '100%',
                              minWidth: minW,
                              boxSizing: 'border-box',
                              padding: '5px 6px',
                              borderRadius: '6px',
                              border: '1px solid #CBD5E1',
                              fontSize: '12px',
                            }}
                          />
                        </td>
                      ))}
                      <td style={{ padding: '5px 4px' }}>
                        <select
                          value={row.role || 'operator'}
                          onChange={(e) => handleRowChange(row._key, 'role', e.target.value)}
                          style={{
                            width: '100%',
                            minWidth: '112px',
                            boxSizing: 'border-box',
                            padding: '5px 6px',
                            borderRadius: '6px',
                            border: '1px solid #CBD5E1',
                            fontSize: '12px',
                          }}
                        >
                          {roleOptions.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td style={{ padding: '5px 4px' }}>
                        <select
                          value={row.plant || ''}
                          onChange={(e) => handleRowChange(row._key, 'plant', e.target.value)}
                          style={{
                            width: '100%',
                            minWidth: '130px',
                            boxSizing: 'border-box',
                            padding: '5px 6px',
                            borderRadius: '6px',
                            border: '1px solid #CBD5E1',
                            fontSize: '12px',
                          }}
                        >
                          <option value="">-- None --</option>
                          {plants.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name}
                            </option>
                          ))}
                        </select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Current Employees Directory */}
        <div
          style={{
            background: '#FFFFFF',
            borderRadius: '14px',
            border: '1px solid #E2E8F0',
            padding: '20px 24px',
            boxShadow: '0 1px 3px rgba(15, 23, 42, 0.04)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px', marginBottom: '16px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <Users size={19} color="#0891B2" />
              <h3 style={{ margin: 0, fontSize: '15.5px', fontWeight: 700, color: '#0F172A' }}>
                Current Employees ({filteredEmployees.length})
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
                placeholder="Search by name, ID, role, plant..."
                style={{
                  width: '100%',
                  padding: '8px 12px 8px 34px',
                  borderRadius: '8px',
                  border: '1px solid #CBD5E1',
                  fontSize: '13px',
                }}
              />
            </div>
          </div>

          {loadingDir ? (
            <div style={{ padding: '28px', textAlign: 'center', color: '#64748B', fontSize: '13.5px' }}>
              Loading employees...
            </div>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
                <thead>
                  <tr style={{ background: '#F8FAFC', borderBottom: '1px solid #E2E8F0', textAlign: 'left', color: '#475569' }}>
                    <th style={{ padding: '10px 12px' }}>Employee ID</th>
                    <th style={{ padding: '10px 12px' }}>Name</th>
                    <th style={{ padding: '10px 12px' }}>Username / Email</th>
                    <th style={{ padding: '10px 12px' }}>Role</th>
                    <th style={{ padding: '10px 12px' }}>Plant</th>
                    <th style={{ padding: '10px 12px' }}>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredEmployees.map((u) => (
                    <tr key={u.id} style={{ borderBottom: '1px solid #F1F5F9' }}>
                      <td style={{ padding: '10px 12px', fontWeight: 600, color: '#0F172A' }}>
                        {u.employee_id || '—'}
                      </td>
                      <td style={{ padding: '10px 12px', color: '#0F172A' }}>
                        {[u.first_name, u.last_name].filter(Boolean).join(' ') || u.username}
                      </td>
                      <td style={{ padding: '10px 12px', color: '#475569' }}>
                        <div>{u.username}</div>
                        {u.email && <div style={{ fontSize: '11.5px', color: '#94A3B8' }}>{u.email}</div>}
                      </td>
                      <td style={{ padding: '10px 12px', textTransform: 'capitalize', color: '#334155' }}>
                        {String(u.role || '').replace(/_/g, ' ')}
                      </td>
                      <td style={{ padding: '10px 12px', color: '#334155' }}>{u.plant_name || '—'}</td>
                      <td style={{ padding: '10px 12px' }}>
                        <span
                          style={{
                            display: 'inline-block',
                            padding: '2px 9px',
                            borderRadius: '999px',
                            fontSize: '11.5px',
                            fontWeight: 600,
                            background: u.is_active ? '#DCFCE7' : '#F1F5F9',
                            color: u.is_active ? '#166534' : '#64748B',
                          }}
                        >
                          {u.is_active ? 'Active' : 'Inactive'}
                        </span>
                      </td>
                    </tr>
                  ))}
                  {filteredEmployees.length === 0 && (
                    <tr>
                      <td colSpan={6} style={{ padding: '24px', textAlign: 'center', color: '#94A3B8' }}>
                        No employees found.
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
