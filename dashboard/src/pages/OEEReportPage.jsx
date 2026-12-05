import React, { useState, useEffect, useMemo } from 'react';
import { Download, AlertCircle, FileSpreadsheet, BarChart3, Table2, Activity, Clock, PackageCheck, ShieldCheck } from 'lucide-react';
import {
  ResponsiveContainer,
  LineChart,
  Line,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ReferenceLine,
  Cell,
} from 'recharts';
import Header from '../components/layout/Header';
import Breadcrumbs from '../components/layout/Breadcrumbs';
import LoadingSpinner from '../components/common/LoadingSpinner';
import api from '../api/axios';

const DOWNTIME_LABELS = [
  { key: 'st', code: 'ST', label: 'Setup / Tooling', color: '#6366f1' },
  { key: 'nl', code: 'NL', label: 'No Load', color: '#0ea5e9' },
  { key: 'no', code: 'NO', label: 'No Operator', color: '#f59e0b' },
  { key: 'mm', code: 'MM', label: 'Machine Maint.', color: '#ef4444' },
  { key: 'ow', code: 'OW', label: 'Other / Waiting', color: '#8b5cf6' },
  { key: 'pf', code: 'PF', label: 'Power Failure', color: '#64748b' },
];

function getOeeColor(val) {
  if (val >= 85) return '#047857';
  if (val >= 65) return '#d97706';
  return '#dc2626';
}

export default function OEEReportPage() {
  const [machines, setMachines] = useState([]);
  const [loading, setLoading] = useState(true);
  const [fetchingData, setFetchingData] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState('');
  
  const today = new Date();
  const formatISO = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const firstOfMonth = new Date(today.getFullYear(), today.getMonth(), 1);
  const [selectedMachine, setSelectedMachine] = useState('ALL');
  const [selectedShift, setSelectedShift] = useState('ALL');
  const [fromDate, setFromDate] = useState(formatISO(firstOfMonth));
  const [toDate, setToDate] = useState(formatISO(today));
  
  const [reportData, setReportData] = useState(null);
  const [activePage, setActivePage] = useState('graphs'); // 'graphs' | 'table'
  const [showComponents, setShowComponents] = useState(true);

  // Fetch Machines
  useEffect(() => {
    const fetchMachines = async () => {
      try {
        const response = await api.get('/api/machines/');
        const data = response.data.results || response.data;
        setMachines(data);
        if (data.length > 0 && !selectedMachine) {
          setSelectedMachine('ALL');
        }
      } catch (err) {
        console.error('Failed to fetch machines:', err);
        setError('Failed to load machines.');
      } finally {
        setLoading(false);
      }
    };
    fetchMachines();
  }, []);

  // Fetch Report Data when filters change
  useEffect(() => {
    if (!selectedMachine || !fromDate || !toDate) return;
    if (fromDate > toDate) {
      setError('From Date cannot be after To Date.');
      setReportData(null);
      return;
    }

    const controller = new AbortController();

    const fetchReportData = async () => {
      try {
        setFetchingData(true);
        setError('');
        const response = await api.get('/api/analytics/oee-report/data/', {
          params: {
            machine: selectedMachine,
            shift: selectedShift,
            start_date: fromDate,
            end_date: toDate,
          },
          signal: controller.signal
        });
        setReportData(response.data);
      } catch (err) {
        if (err.name === 'CanceledError' || err.code === 'ERR_CANCELED') return;
        console.error('Failed to fetch report data:', err);
        setError(err.response?.data?.error || 'Failed to load OEE report data.');
        setReportData(null);
      } finally {
        if (!controller.signal.aborted) {
          setFetchingData(false);
        }
      }
    };

    fetchReportData();
    return () => controller.abort();
  }, [selectedMachine, selectedShift, fromDate, toDate]);

  const handleDownload = async () => {
    if (!selectedMachine || !fromDate || !toDate) return;

    try {
      setDownloading(true);
      setError('');

      const response = await api.get('/api/analytics/oee-report/export/', {
        params: {
          machine: selectedMachine,
          start_date: fromDate,
          end_date: toDate,
        },
        responseType: 'blob',
      });

      const blob = new Blob([response.data], { 
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' 
      });

      let filename = `OEE_Report_${selectedMachine}_${fromDate}_to_${toDate}.xlsx`;
      const disposition = response.headers['content-disposition'];
      if (disposition && disposition.indexOf('filename=') !== -1) {
        const matches = /filename="([^"]*)"/.exec(disposition);
        if (matches != null && matches[1]) filename = matches[1];
      }

      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', filename);
      document.body.appendChild(link);
      link.click();

      link.parentNode.removeChild(link);
      window.URL.revokeObjectURL(url);
    } catch (err) {
      console.error('Download failed:', err);
      setError('Failed to download report Excel file.');
    } finally {
      setDownloading(false);
    }
  };

  const hasSubmittedReports = reportData?.data?.some(row => row.has_report) || false;

  const analytics = useMemo(() => {
    const rows = (reportData?.data || []).filter(r => r.has_report);
    if (rows.length === 0) return null;

    const avg = (arr, key) =>
      Number((arr.reduce((sum, r) => sum + (Number(r[key]) || 0), 0) / arr.length).toFixed(1));
    const sumOf = (arr, key) =>
      arr.reduce((sum, r) => sum + (Number(r[key]) || 0), 0);

    const formatHMS = (totalMins) => {
      const totalSecs = Math.max(0, Math.round(totalMins * 60));
      const hrs = Math.floor(totalSecs / 3600);
      const mins = Math.floor((totalSecs % 3600) / 60);
      const secs = totalSecs % 60;
      return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    };

    const totalQty = sumOf(rows, 'total_qty');
    const totalRejection = sumOf(rows, 'rejection');
    const totalDowntime = sumOf(rows, 'downtime_losses');
    const speedLossMins = rows.reduce((sum, r) => {
      const op = Number(r.operating_time) || 0;
      const ideal = (Number(r.total_qty) || 0) * (Number(r.cycle_time) || 0);
      return sum + Math.max(0, op - ideal);
    }, 0);
    const plannedProduction = Math.round(rows.reduce((sum, r) => {
      const ct = Number(r.cycle_time) || 0;
      return sum + (ct > 0 ? (Number(r.net_available) || 0) / ct : 0);
    }, 0));
    const oeeVal = avg(rows, 'oee');

    const summary = {
      oee: oeeVal,
      oeeStatus: oeeVal >= 85 ? 'WORLD CLASS' : oeeVal >= 75 ? 'GOOD' : oeeVal >= 60 ? 'AVERAGE' : 'LOW',
      availability: avg(rows, 'availability'),
      performance: avg(rows, 'performance'),
      quality: avg(rows, 'quality_rate'),
      totalQty,
      totalRejection,
      totalDowntime,
      lossTimeHMS: formatHMS(totalDowntime),
      speedLossHMS: formatHMS(speedLossMins),
      rejectRate: totalQty > 0 ? Number(((totalRejection / totalQty) * 100).toFixed(1)) : 0,
      plannedProduction,
      productionPct: plannedProduction > 0 ? Number(((totalQty / plannedProduction) * 100).toFixed(1)) : 0,
      totalOperating: sumOf(rows, 'operating_time'),
      shiftsCount: rows.length,
    };

    const byDayMap = new Map();
    rows.forEach(r => {
      if (!byDayMap.has(r.date)) byDayMap.set(r.date, []);
      byDayMap.get(r.date).push(r);
    });
    const dailyData = Array.from(byDayMap.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, dayRows]) => ({
        date,
        day: date.slice(5),
        oee: avg(dayRows, 'oee'),
        availability: avg(dayRows, 'availability'),
        performance: avg(dayRows, 'performance'),
        quality: avg(dayRows, 'quality_rate'),
        qty: sumOf(dayRows, 'total_qty'),
        rejection: sumOf(dayRows, 'rejection'),
        downtime: sumOf(dayRows, 'downtime_losses'),
      }));

    const rawBreakdown = DOWNTIME_LABELS.map(item => ({
      code: item.code,
      name: `${item.label} (${item.code})`,
      minutes: rows.reduce((sum, r) => sum + (Number(r.downtimes?.[item.key]) || 0), 0),
    })).sort((a, b) => b.minutes - a.minutes);

    const totalBreakdownMins = rawBreakdown.reduce((sum, item) => sum + item.minutes, 0);
    const rankColors = ['#dc2626', '#ea580c', '#f59e0b', '#2563eb', '#8b5cf6', '#64748b'];
    const formatDurationHMS = (totalMins) => {
      const totalSecs = Math.max(0, Math.round(totalMins * 60));
      const hrs = Math.floor(totalSecs / 3600);
      const mins = Math.floor((totalSecs % 3600) / 60);
      const secs = totalSecs % 60;
      return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    };

    const downtimeBreakdown = rawBreakdown.map((item, idx) => ({
      ...item,
      color: rankColors[idx] || '#64748b',
      duration: formatDurationHMS(item.minutes),
      percent: totalBreakdownMins > 0 ? Number(((item.minutes / totalBreakdownMins) * 100).toFixed(1)) : 0,
    }));

    const byMachineMap = new Map();
    rows.forEach(r => {
      const mc = r.machine_code || selectedMachine;
      if (!byMachineMap.has(mc)) byMachineMap.set(mc, []);
      byMachineMap.get(mc).push(r);
    });

    const targetMachineList = selectedMachine === 'ALL'
      ? machines
      : machines.filter(m => m.machine_code === selectedMachine);

    const machineStatusData = targetMachineList.map(m => {
      const mRows = byMachineMap.get(m.machine_code) || [];
      const oee = mRows.length > 0 ? avg(mRows, 'oee') : 0;
      const rawStatus = (m.status || '').toLowerCase();
      let statusLabel = 'IDLE';
      let dotColor = '#d97706';
      if (rawStatus.includes('down') || rawStatus.includes('maint') || rawStatus.includes('break') || rawStatus === 'inactive') {
        statusLabel = 'DOWN';
        dotColor = '#dc2626';
      } else if (oee > 0 || rawStatus.includes('run') || rawStatus.includes('active')) {
        statusLabel = 'RUNNING';
        dotColor = '#16a34a';
      }
      const oeeColor = oee >= 75 ? '#16a34a' : oee > 0 ? '#d97706' : '#dc2626';
      return {
        code: m.machine_code,
        name: m.name || '',
        statusLabel,
        dotColor,
        oee,
        oeeColor,
      };
    });

    return { summary, dailyData, downtimeBreakdown, machineStatusData };
  }, [reportData, machines, selectedMachine]);

  return (
    <>
      <Header
        title="Monthly OEE Excel Report"
        subtitle="View and download Overall Equipment Effectiveness data by machine and month"
      />

      <div className="page-content" style={{ padding: '24px' }}>
        <div style={{ maxWidth: '1400px', margin: '0 auto' }}>
          
          {/* Breadcrumbs and Action */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px' }}>
            <Breadcrumbs items={[
              { label: 'Production Module', to: '/production' },
              { label: 'OEE Reports' }
            ]} />
            
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
              <div style={{
                display: 'inline-flex',
                background: '#F1F5F9',
                padding: '4px',
                borderRadius: '10px',
                border: '1px solid #E2E8F0',
              }}>
                <button
                  type="button"
                  onClick={() => setActivePage('graphs')}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    padding: '8px 14px',
                    borderRadius: '7px',
                    border: 'none',
                    fontSize: '13px',
                    fontWeight: 600,
                    cursor: 'pointer',
                    background: activePage === 'graphs' ? '#FFFFFF' : 'transparent',
                    color: activePage === 'graphs' ? '#1D4ED8' : '#64748B',
                    boxShadow: activePage === 'graphs' ? '0 1px 2px rgba(0,0,0,0.08)' : 'none',
                  }}
                >
                  <BarChart3 size={15} />
                  OEE Graphs
                </button>
                <button
                  type="button"
                  onClick={() => setActivePage('table')}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    padding: '8px 14px',
                    borderRadius: '7px',
                    border: 'none',
                    fontSize: '13px',
                    fontWeight: 600,
                    cursor: 'pointer',
                    background: activePage === 'table' ? '#FFFFFF' : 'transparent',
                    color: activePage === 'table' ? '#1D4ED8' : '#64748B',
                    boxShadow: activePage === 'table' ? '0 1px 2px rgba(0,0,0,0.08)' : 'none',
                  }}
                >
                  <Table2 size={15} />
                  Data Table
                </button>
              </div>

              <button
                onClick={handleDownload}
                disabled={downloading || !selectedMachine || selectedMachine === 'ALL' || !hasSubmittedReports}
                title={selectedMachine === 'ALL' ? 'Select a specific machine to download Excel' : 'Download Excel'}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  padding: '10px 20px',
                  background: (downloading || !selectedMachine || selectedMachine === 'ALL' || !hasSubmittedReports) ? '#9CA3AF' : '#1D4ED8',
                  color: 'white',
                  border: 'none',
                  borderRadius: '8px',
                  fontWeight: 600,
                  cursor: (downloading || !selectedMachine || selectedMachine === 'ALL' || !hasSubmittedReports) ? 'not-allowed' : 'pointer',
                  transition: 'background 0.2s'
                }}
              >
                {downloading ? (
                  <>
                    <LoadingSpinner size={16} color="white" />
                    Generating...
                  </>
                ) : (
                  <>
                    <FileSpreadsheet size={18} />
                    Download Excel
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Filters */}
          <div style={{
            background: 'white',
            borderRadius: '12px',
            padding: '20px',
            border: '1px solid #E5E7EB',
            marginBottom: '24px',
            display: 'flex',
            gap: '24px',
            alignItems: 'flex-end',
            boxShadow: '0 1px 3px 0 rgba(0, 0, 0, 0.1)'
          }}>
            <div style={{ flex: 1, maxWidth: '300px' }}>
              <label style={{ display: 'block', marginBottom: '6px', fontWeight: 600, color: '#374151', fontSize: '14px' }}>
                Machine
              </label>
              {loading ? (
                <div style={{ height: '42px', display: 'flex', alignItems: 'center' }}>
                  <LoadingSpinner size={20} />
                </div>
              ) : (
                <select
                  value={selectedMachine}
                  onChange={(e) => setSelectedMachine(e.target.value)}
                  style={{
                    width: '100%', padding: '10px 12px', borderRadius: '8px',
                    border: '1px solid #D1D5DB', fontSize: '15px', outline: 'none'
                  }}
                >
                  <option value="ALL">All Machines</option>
                  {machines.map(m => (
                    <option key={m.id} value={m.machine_code}>
                      {m.machine_code} {m.name ? `- ${m.name}` : ''}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div style={{ width: '170px' }}>
              <label style={{ display: 'block', marginBottom: '6px', fontWeight: 600, color: '#374151', fontSize: '14px' }}>
                Shift
              </label>
              <select
                value={selectedShift}
                onChange={(e) => setSelectedShift(e.target.value)}
                style={{
                  width: '100%', padding: '10px 12px', borderRadius: '8px',
                  border: '1px solid #D1D5DB', fontSize: '15px', outline: 'none'
                }}
              >
                <option value="ALL">All Shifts</option>
                <option value="I">Shift I</option>
                <option value="II">Shift II</option>
                <option value="III">Shift III</option>
              </select>
            </div>

            <div style={{ width: '190px' }}>
              <label style={{ display: 'block', marginBottom: '6px', fontWeight: 600, color: '#374151', fontSize: '14px' }}>
                From Date
              </label>
              <input
                type="date"
                value={fromDate}
                max={toDate || undefined}
                onChange={(e) => setFromDate(e.target.value)}
                style={{
                  width: '100%', padding: '9px 12px', borderRadius: '8px',
                  border: '1px solid #D1D5DB', fontSize: '14px', outline: 'none',
                  boxSizing: 'border-box',
                }}
              />
            </div>

            <div style={{ width: '190px' }}>
              <label style={{ display: 'block', marginBottom: '6px', fontWeight: 600, color: '#374151', fontSize: '14px' }}>
                To Date
              </label>
              <input
                type="date"
                value={toDate}
                min={fromDate || undefined}
                onChange={(e) => setToDate(e.target.value)}
                style={{
                  width: '100%', padding: '9px 12px', borderRadius: '8px',
                  border: '1px solid #D1D5DB', fontSize: '14px', outline: 'none',
                  boxSizing: 'border-box',
                }}
              />
            </div>
          </div>

          {error && (
            <div style={{ 
              display: 'flex', alignItems: 'center', gap: '8px', 
              background: '#FEF2F2', color: '#B91C1C', 
              padding: '12px', borderRadius: '8px', marginBottom: '20px',
              fontSize: '14px'
            }}>
              <AlertCircle size={18} />
              <span>{error}</span>
            </div>
          )}

          {/* Page 1: Graphs & Insights OR Page 2: Data Table */}
          {fetchingData ? (
            <div style={{
              background: 'white', borderRadius: '12px', border: '1px solid #E5E7EB',
              padding: '60px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '16px'
            }}>
              <LoadingSpinner size={32} />
              <span style={{ color: '#6B7280', fontSize: '14px' }}>Loading OEE data...</span>
            </div>
          ) : !reportData || reportData.data.length === 0 ? (
            <div style={{
              background: 'white', borderRadius: '12px', border: '1px solid #E5E7EB',
              padding: '60px', textAlign: 'center', color: '#6B7280'
            }}>
              <FileSpreadsheet size={48} style={{ margin: '0 auto', marginBottom: '16px', opacity: 0.2 }} />
              <p>No production records found for {fromDate} to {toDate}.</p>
            </div>
          ) : activePage === 'graphs' ? (
            !analytics ? (
              <div style={{
                background: 'white', borderRadius: '12px', border: '1px solid #E5E7EB',
                padding: '60px', textAlign: 'center', color: '#6B7280'
              }}>
                <BarChart3 size={48} style={{ margin: '0 auto', marginBottom: '16px', opacity: 0.2 }} />
                <p>No submitted OEE reports yet for {fromDate} to {toDate}.</p>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
                {/* Top 5-Panel OEE Gauge & KPI Bar (Light Theme) */}
                <div style={{
                  background: '#FFFFFF',
                  borderRadius: '14px',
                  border: '1px solid #E2E8F0',
                  boxShadow: '0 1px 3px rgba(15, 23, 42, 0.06)',
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))',
                  overflow: 'hidden',
                }}>
                  {/* Panel 1: OEE Donut Gauge */}
                  <div style={{
                    padding: '20px 16px',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    borderRight: '1px solid #E2E8F0',
                  }}>
                    <div style={{ fontSize: '12px', fontWeight: 700, color: '#64748B', letterSpacing: '0.06em', textTransform: 'uppercase', marginBottom: '10px' }}>
                      OEE
                    </div>
                    {(() => {
                      const r = 56;
                      const c = 2 * Math.PI * r;
                      const pct = Math.max(0, Math.min(100, analytics.summary.oee));
                      const offset = c - (pct / 100) * c;
                      const ringColor = pct >= 85 ? '#16a34a' : pct >= 75 ? '#65a30d' : pct >= 60 ? '#d97706' : '#dc2626';
                      return (
                        <div style={{ position: 'relative', width: 136, height: 136 }}>
                          <svg width="136" height="136" viewBox="0 0 136 136" style={{ transform: 'rotate(-90deg)' }}>
                            <circle cx="68" cy="68" r={r} fill="none" stroke="#E2E8F0" strokeWidth="12" />
                            <circle
                              cx="68"
                              cy="68"
                              r={r}
                              fill="none"
                              stroke={ringColor}
                              strokeWidth="12"
                              strokeDasharray={c}
                              strokeDashoffset={offset}
                              strokeLinecap="round"
                            />
                          </svg>
                          <div style={{
                            position: 'absolute',
                            inset: 0,
                            display: 'flex',
                            flexDirection: 'column',
                            alignItems: 'center',
                            justifyContent: 'center',
                          }}>
                            <span style={{ fontSize: '24px', fontWeight: 800, color: '#0F172A', lineHeight: 1.1 }}>
                              {analytics.summary.oee}%
                            </span>
                            <span style={{ fontSize: '11px', fontWeight: 700, color: ringColor, letterSpacing: '0.05em', marginTop: '3px' }}>
                              {analytics.summary.oeeStatus}
                            </span>
                          </div>
                        </div>
                      );
                    })()}
                  </div>

                  {/* Panel 2: Availability + Loss Time */}
                  <div style={{
                    padding: '20px 18px',
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    textAlign: 'center',
                    borderRight: '1px solid #E2E8F0',
                  }}>
                    <div>
                      <div style={{ fontSize: '12px', fontWeight: 700, color: '#64748B', letterSpacing: '0.06em', textTransform: 'uppercase' }}>
                        Availability
                      </div>
                      <div style={{ fontSize: '30px', fontWeight: 800, color: '#16a34a', marginTop: '6px', fontVariantNumeric: 'tabular-nums' }}>
                        {analytics.summary.availability}%
                      </div>
                    </div>
                    <div style={{ width: '80%', borderTop: '1px solid #F1F5F9', paddingTop: '12px', marginTop: '12px' }}>
                      <div style={{ fontSize: '11px', fontWeight: 700, color: '#64748B', letterSpacing: '0.05em', textTransform: 'uppercase' }}>
                        Loss Time
                      </div>
                      <div style={{ fontSize: '18px', fontWeight: 700, color: '#2563EB', marginTop: '4px', fontVariantNumeric: 'tabular-nums' }}>
                        {analytics.summary.lossTimeHMS}
                      </div>
                    </div>
                  </div>

                  {/* Panel 3: Performance + Speed Loss */}
                  <div style={{
                    padding: '20px 18px',
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    textAlign: 'center',
                    borderRight: '1px solid #E2E8F0',
                  }}>
                    <div>
                      <div style={{ fontSize: '12px', fontWeight: 700, color: '#64748B', letterSpacing: '0.06em', textTransform: 'uppercase' }}>
                        Performance
                      </div>
                      <div style={{ fontSize: '30px', fontWeight: 800, color: '#d97706', marginTop: '6px', fontVariantNumeric: 'tabular-nums' }}>
                        {analytics.summary.performance}%
                      </div>
                    </div>
                    <div style={{ width: '80%', borderTop: '1px solid #F1F5F9', paddingTop: '12px', marginTop: '12px' }}>
                      <div style={{ fontSize: '11px', fontWeight: 700, color: '#64748B', letterSpacing: '0.05em', textTransform: 'uppercase' }}>
                        Speed Loss
                      </div>
                      <div style={{ fontSize: '18px', fontWeight: 700, color: '#d97706', marginTop: '4px', fontVariantNumeric: 'tabular-nums' }}>
                        {analytics.summary.speedLossHMS}
                      </div>
                    </div>
                  </div>

                  {/* Panel 4: Quality + Reject Rate */}
                  <div style={{
                    padding: '20px 18px',
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    textAlign: 'center',
                    borderRight: '1px solid #E2E8F0',
                  }}>
                    <div>
                      <div style={{ fontSize: '12px', fontWeight: 700, color: '#64748B', letterSpacing: '0.06em', textTransform: 'uppercase' }}>
                        Quality
                      </div>
                      <div style={{ fontSize: '30px', fontWeight: 800, color: '#16a34a', marginTop: '6px', fontVariantNumeric: 'tabular-nums' }}>
                        {analytics.summary.quality}%
                      </div>
                    </div>
                    <div style={{ width: '80%', borderTop: '1px solid #F1F5F9', paddingTop: '12px', marginTop: '12px' }}>
                      <div style={{ fontSize: '11px', fontWeight: 700, color: '#64748B', letterSpacing: '0.05em', textTransform: 'uppercase' }}>
                        Reject Rate
                      </div>
                      <div style={{ fontSize: '18px', fontWeight: 700, color: '#16a34a', marginTop: '4px', fontVariantNumeric: 'tabular-nums' }}>
                        {analytics.summary.rejectRate}%
                      </div>
                    </div>
                  </div>

                  {/* Panel 5: Planned Production vs Actual Production */}
                  <div style={{
                    padding: '20px 18px',
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    textAlign: 'center',
                  }}>
                    <div>
                      <div style={{ fontSize: '11.5px', fontWeight: 700, color: '#64748B', letterSpacing: '0.05em', textTransform: 'uppercase' }}>
                        Planned Production
                      </div>
                      <div style={{ fontSize: '26px', fontWeight: 800, color: '#0F172A', marginTop: '4px', fontVariantNumeric: 'tabular-nums' }}>
                        {analytics.summary.plannedProduction.toLocaleString()}
                      </div>
                    </div>
                    <div style={{ width: '100%', borderTop: '1px solid #F1F5F9', paddingTop: '10px', marginTop: '10px' }}>
                      <div style={{ fontSize: '11px', fontWeight: 700, color: '#64748B', letterSpacing: '0.05em', textTransform: 'uppercase' }}>
                        Actual Production
                      </div>
                      <div style={{ fontSize: '22px', fontWeight: 800, color: '#2563EB', marginTop: '2px', fontVariantNumeric: 'tabular-nums' }}>
                        {analytics.summary.totalQty.toLocaleString()}
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '8px' }}>
                        <div style={{ flex: 1, height: '8px', background: '#E2E8F0', borderRadius: '999px', overflow: 'hidden' }}>
                          <div style={{
                            width: `${Math.min(100, analytics.summary.productionPct)}%`,
                            height: '100%',
                            background: '#2563EB',
                            borderRadius: '999px',
                          }} />
                        </div>
                        <span style={{ fontSize: '12px', fontWeight: 700, color: '#2563EB', fontVariantNumeric: 'tabular-nums' }}>
                          {analytics.summary.productionPct}%
                        </span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Chart 1: Daily OEE & A/P/Q Trend */}
                <div style={{ background: 'white', borderRadius: '12px', padding: '20px', border: '1px solid #E5E7EB' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px', flexWrap: 'wrap', gap: '10px' }}>
                    <div>
                      <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 700, color: '#111827' }}>Daily OEE Trend</h3>
                      <p style={{ margin: '2px 0 0', fontSize: '12.5px', color: '#6B7280' }}>Day-by-day OEE %, Availability, Performance & Quality</p>
                    </div>
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12.5px', color: '#374151', cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={showComponents}
                        onChange={(e) => setShowComponents(e.target.checked)}
                      />
                      Show A / P / Q breakdown lines
                    </label>
                  </div>
                  <div style={{ width: '100%', height: 300 }}>
                    <ResponsiveContainer>
                      <LineChart data={analytics.dailyData} margin={{ top: 10, right: 20, left: 0, bottom: 5 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
                        <XAxis dataKey="day" tick={{ fontSize: 12, fill: '#4B5563' }} />
                        <YAxis domain={[0, 100]} unit="%" tick={{ fontSize: 12, fill: '#4B5563' }} />
                        <Tooltip formatter={(value) => `${value}%`} labelFormatter={(label, payload) => payload?.[0]?.payload?.date || `Day ${label}`} />
                        <Legend />
                        <ReferenceLine y={85} stroke="#047857" strokeDasharray="4 4" label={{ value: 'Target 85%', position: 'right', fill: '#047857', fontSize: 11 }} />
                        <Line type="monotone" dataKey="oee" name="OEE %" stroke="#1D4ED8" strokeWidth={3} dot={{ r: 4 }} activeDot={{ r: 6 }} />
                        {showComponents && (
                          <>
                            <Line type="monotone" dataKey="availability" name="Availability %" stroke="#0ea5e9" strokeWidth={1.8} dot={false} />
                            <Line type="monotone" dataKey="performance" name="Performance %" stroke="#8b5cf6" strokeWidth={1.8} dot={false} />
                            <Line type="monotone" dataKey="quality" name="Quality %" stroke="#10b981" strokeWidth={1.8} dot={false} />
                          </>
                        )}
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                {/* Row of 2 Charts: Downtime Losses + Shift Comparison */}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(420px, 1fr))', gap: '20px' }}>
                  {/* Chart 2: Top Losses (Downtime Breakdown) */}
                  <div style={{ background: 'white', borderRadius: '12px', padding: '20px', border: '1px solid #E5E7EB' }}>
                    <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 700, color: '#111827', letterSpacing: '0.03em', textTransform: 'uppercase' }}>Top Losses</h3>
                    <p style={{ margin: '2px 0 18px', fontSize: '12.5px', color: '#6B7280' }}>Downtime loss breakdown by reason</p>

                    <div style={{
                      display: 'grid',
                      gridTemplateColumns: '1.5fr 0.9fr 1.2fr 0.65fr',
                      gap: '12px',
                      paddingBottom: '10px',
                      borderBottom: '1px solid #E5E7EB',
                      fontSize: '11px',
                      fontWeight: 700,
                      color: '#64748B',
                      letterSpacing: '0.05em',
                      textTransform: 'uppercase',
                    }}>
                      <span>Loss Type</span>
                      <span>Duration</span>
                      <span>Share</span>
                      <span style={{ textAlign: 'right' }}>Percentage</span>
                    </div>

                    <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', marginTop: '14px' }}>
                      {analytics.downtimeBreakdown.map((item) => (
                        <div
                          key={item.code}
                          style={{
                            display: 'grid',
                            gridTemplateColumns: '1.5fr 0.9fr 1.2fr 0.65fr',
                            gap: '12px',
                            alignItems: 'center',
                            fontSize: '13.5px',
                          }}
                        >
                          <span style={{ fontWeight: 600, color: '#1E293B', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {item.name}
                          </span>
                          <span style={{ fontVariantNumeric: 'tabular-nums', color: '#475569', fontWeight: 500 }}>
                            {item.duration}
                          </span>
                          <div style={{ width: '100%', height: '10px', background: '#F1F5F9', borderRadius: '4px', overflow: 'hidden' }}>
                            <div
                              style={{
                                width: `${Math.min(100, item.percent)}%`,
                                height: '100%',
                                background: item.color,
                                borderRadius: '4px',
                                transition: 'width 0.3s ease',
                              }}
                            />
                          </div>
                          <span style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontWeight: 700, color: '#0F172A' }}>
                            {item.percent.toFixed(1)}%
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Card 3: Machine Status */}
                  <div style={{ background: 'white', borderRadius: '12px', padding: '20px', border: '1px solid #E5E7EB' }}>
                    <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 700, color: '#111827', letterSpacing: '0.03em', textTransform: 'uppercase' }}>Machine Status</h3>
                    <p style={{ margin: '2px 0 18px', fontSize: '12.5px', color: '#6B7280' }}>Current status & OEE by machine</p>

                    <div style={{
                      display: 'grid',
                      gridTemplateColumns: '1.3fr 1fr 0.6fr',
                      gap: '12px',
                      paddingBottom: '10px',
                      borderBottom: '1px solid #E5E7EB',
                      fontSize: '11px',
                      fontWeight: 700,
                      color: '#64748B',
                      letterSpacing: '0.05em',
                      textTransform: 'uppercase',
                    }}>
                      <span>Machine</span>
                      <span>Status</span>
                      <span style={{ textAlign: 'right' }}>OEE</span>
                    </div>

                    <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', marginTop: '14px' }}>
                      {analytics.machineStatusData.map((m) => (
                        <div
                          key={m.code}
                          style={{
                            display: 'grid',
                            gridTemplateColumns: '1.3fr 1fr 0.6fr',
                            gap: '12px',
                            alignItems: 'center',
                            fontSize: '13.5px',
                          }}
                        >
                          <span style={{ fontWeight: 600, color: '#1E293B', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {m.code}
                          </span>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', fontWeight: 600, color: '#334155', fontSize: '12.5px', letterSpacing: '0.03em' }}>
                            <span style={{
                              width: '9px',
                              height: '9px',
                              borderRadius: '50%',
                              background: m.dotColor,
                              display: 'inline-block',
                              flexShrink: 0,
                            }} />
                            {m.statusLabel}
                          </span>
                          <span style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontWeight: 700, color: m.oeeColor }}>
                            {m.oee}%
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Chart 4: Production Qty vs Rejection */}
                <div style={{ background: 'white', borderRadius: '12px', padding: '20px', border: '1px solid #E5E7EB' }}>
                  <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 700, color: '#111827' }}>Daily Production Output vs. Rejections</h3>
                  <p style={{ margin: '2px 0 16px', fontSize: '12.5px', color: '#6B7280' }}>Total parts produced compared to rejected parts each day</p>
                  <div style={{ width: '100%', height: 260 }}>
                    <ResponsiveContainer>
                      <BarChart data={analytics.dailyData} margin={{ top: 5, right: 20, left: 0, bottom: 5 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
                        <XAxis dataKey="day" tick={{ fontSize: 12, fill: '#4B5563' }} />
                        <YAxis tick={{ fontSize: 12, fill: '#4B5563' }} />
                        <Tooltip labelFormatter={(label, payload) => payload?.[0]?.payload?.date || `Day ${label}`} />
                        <Legend />
                        <Bar dataKey="qty" name="Total Qty" fill="#3b82f6" radius={[4, 4, 0, 0]} />
                        <Bar dataKey="rejection" name="Rejection Qty" fill="#ef4444" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              </div>
            )
          ) : (
            <div style={{
              background: 'white',
              borderRadius: '12px',
              border: '1px solid #E5E7EB',
              overflow: 'hidden',
              boxShadow: '0 1px 3px 0 rgba(0, 0, 0, 0.1)'
            }}>
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px', whiteSpace: 'nowrap' }}>
                  <thead>
                    <tr style={{ background: '#F9FAFB', borderBottom: '1px solid #E5E7EB', color: '#374151' }}>
                      <th style={{ padding: '12px 16px', textAlign: 'left', fontWeight: 600 }}>Date</th>
                      {selectedMachine === 'ALL' && (
                        <th style={{ padding: '12px 16px', textAlign: 'left', fontWeight: 600 }}>Machine</th>
                      )}
                      <th style={{ padding: '12px 16px', textAlign: 'left', fontWeight: 600 }}>Shift</th>
                      <th style={{ padding: '12px 16px', textAlign: 'right', fontWeight: 600, borderLeft: '1px solid #E5E7EB' }}>Avail. Time<br/>(mins)</th>
                      <th style={{ padding: '12px 16px', textAlign: 'right', fontWeight: 600 }}>Planned DT<br/>(mins)</th>
                      <th style={{ padding: '12px 16px', textAlign: 'right', fontWeight: 600 }}>Net Avail.<br/>(mins)</th>
                      <th style={{ padding: '12px 16px', textAlign: 'right', fontWeight: 600, borderLeft: '1px solid #E5E7EB' }}>DT Losses<br/>(mins)</th>
                      <th style={{ padding: '12px 16px', textAlign: 'right', fontWeight: 600 }}>ST</th>
                      <th style={{ padding: '12px 16px', textAlign: 'right', fontWeight: 600 }}>NL</th>
                      <th style={{ padding: '12px 16px', textAlign: 'right', fontWeight: 600 }}>NO</th>
                      <th style={{ padding: '12px 16px', textAlign: 'right', fontWeight: 600 }}>MM</th>
                      <th style={{ padding: '12px 16px', textAlign: 'right', fontWeight: 600 }}>OW</th>
                      <th style={{ padding: '12px 16px', textAlign: 'right', fontWeight: 600 }}>PF</th>
                      <th style={{ padding: '12px 16px', textAlign: 'right', fontWeight: 600, borderLeft: '1px solid #E5E7EB' }}>Op. Time<br/>(mins)</th>
                      <th style={{ padding: '12px 16px', textAlign: 'right', fontWeight: 600, borderLeft: '1px solid #E5E7EB', color: '#047857' }}>Availability</th>
                      <th style={{ padding: '12px 16px', textAlign: 'right', fontWeight: 600, borderLeft: '1px solid #E5E7EB' }}>Total Qty</th>
                      <th style={{ padding: '12px 16px', textAlign: 'right', fontWeight: 600 }}>Cycle Time<br/>(mins)</th>
                      <th style={{ padding: '12px 16px', textAlign: 'right', fontWeight: 600, borderLeft: '1px solid #E5E7EB', color: '#047857' }}>Performance</th>
                      <th style={{ padding: '12px 16px', textAlign: 'right', fontWeight: 600, borderLeft: '1px solid #E5E7EB' }}>Rejection</th>
                      <th style={{ padding: '12px 16px', textAlign: 'right', fontWeight: 600, borderLeft: '1px solid #E5E7EB', color: '#047857' }}>Quality Rate</th>
                      <th style={{ padding: '12px 16px', textAlign: 'right', fontWeight: 700, borderLeft: '1px solid #E5E7EB', color: '#1D4ED8', background: '#EFF6FF' }}>O.E.E</th>
                    </tr>
                  </thead>
                  <tbody>
                    {reportData.data.map((row, idx, arr) => {
                      const isFirstOfDay = idx === 0 || arr[idx - 1].date !== row.date;
                      const shiftsForDay = arr.filter(r => r.date === row.date).length;
                      
                      return (
                      <tr key={idx} style={{ borderBottom: '1px solid #E5E7EB', background: idx % 2 === 0 ? 'white' : '#F9FAFB' }}>
                        {isFirstOfDay && (
                          <td 
                            rowSpan={shiftsForDay} 
                            style={{ 
                              padding: '10px 16px', 
                              color: '#111827', 
                              verticalAlign: 'middle',
                              borderRight: '1px solid #E5E7EB',
                              background: '#ffffff'
                            }}
                          >
                            {row.date}
                          </td>
                        )}
                        {selectedMachine === 'ALL' && (
                          <td style={{ padding: '10px 16px', color: '#111827', fontWeight: 600 }}>{row.machine_code || '-'}</td>
                        )}
                        <td style={{ padding: '10px 16px', color: '#4B5563' }}>{row.shift}</td>
                        {row.has_report ? (
                          <>
                            <td style={{ padding: '10px 16px', textAlign: 'right', borderLeft: '1px solid #E5E7EB' }}>{row.available_time}</td>
                            <td style={{ padding: '10px 16px', textAlign: 'right' }}>{row.planned_downtime}</td>
                            <td style={{ padding: '10px 16px', textAlign: 'right' }}>{row.net_available}</td>
                            <td style={{ padding: '10px 16px', textAlign: 'right', borderLeft: '1px solid #E5E7EB' }}>{row.downtime_losses}</td>
                            <td style={{ padding: '10px 16px', textAlign: 'right', color: '#6B7280' }}>{row.downtimes?.st || 0}</td>
                            <td style={{ padding: '10px 16px', textAlign: 'right', color: '#6B7280' }}>{row.downtimes?.nl || 0}</td>
                            <td style={{ padding: '10px 16px', textAlign: 'right', color: '#6B7280' }}>{row.downtimes?.no || 0}</td>
                            <td style={{ padding: '10px 16px', textAlign: 'right', color: '#6B7280' }}>{row.downtimes?.mm || 0}</td>
                            <td style={{ padding: '10px 16px', textAlign: 'right', color: '#6B7280' }}>{row.downtimes?.ow || 0}</td>
                            <td style={{ padding: '10px 16px', textAlign: 'right', color: '#6B7280' }}>{row.downtimes?.pf || 0}</td>
                            <td style={{ padding: '10px 16px', textAlign: 'right', borderLeft: '1px solid #E5E7EB' }}>{row.operating_time}</td>
                            <td style={{ padding: '10px 16px', textAlign: 'right', borderLeft: '1px solid #E5E7EB', fontWeight: 500 }}>{row.availability}%</td>
                            <td style={{ padding: '10px 16px', textAlign: 'right', borderLeft: '1px solid #E5E7EB' }}>{row.total_qty}</td>
                            <td style={{ padding: '10px 16px', textAlign: 'right' }}>{row.cycle_time}</td>
                            <td style={{ padding: '10px 16px', textAlign: 'right', borderLeft: '1px solid #E5E7EB', fontWeight: 500 }}>{row.performance}%</td>
                            <td style={{ padding: '10px 16px', textAlign: 'right', borderLeft: '1px solid #E5E7EB' }}>{row.rejection}</td>
                            <td style={{ padding: '10px 16px', textAlign: 'right', borderLeft: '1px solid #E5E7EB', fontWeight: 500 }}>{row.quality_rate}%</td>
                            <td style={{ padding: '10px 16px', textAlign: 'right', borderLeft: '1px solid #E5E7EB', fontWeight: 700, color: '#1D4ED8', background: '#EFF6FF' }}>{row.oee}%</td>
                          </>
                        ) : (
                          <td colSpan={18} style={{ padding: '10px 16px', color: '#92400E', background: '#FFFBEB', fontStyle: 'italic' }}>
                            No report submitted
                          </td>
                        )}
                      </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>
    </>
  );
}
