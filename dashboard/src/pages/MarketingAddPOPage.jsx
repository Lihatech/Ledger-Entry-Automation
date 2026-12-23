import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import Header from '../components/layout/Header';
import Breadcrumbs from '../components/layout/Breadcrumbs';
import POOrderModal from '../components/purchase/POOrderModal';
import PhasesManagerCard from '../components/purchase/PhasesManagerCard';
import { useAuth } from '../context/AuthContext';
import { canOpenPath } from '../utils/access';
import { getPOItems } from '../api/purchase';
import { AlertCircle, ArrowLeft, CheckCircle2, History, Loader2, Sliders, X } from 'lucide-react';

export default function MarketingAddPOPage() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [feedback, setFeedback] = useState(null);
  const [phasesList, setPhasesList] = useState(null);
  const [activeView, setActiveView] = useState('form'); // 'form' | 'history' | 'phases'
  const [historyLoading, setHistoryLoading] = useState(false);
  const [completedPOs, setCompletedPOs] = useState([]);
  const [historySearch, setHistorySearch] = useState('');
  const [selectedLogPO, setSelectedLogPO] = useState(null);

  const canOpenPOManager = canOpenPath(user, '/store/po-manager');

  const openHistoryView = async () => {
    setActiveView('history');
    setHistoryLoading(true);
    try {
      const res = await getPOItems({ urgency: 'delivered' });
      setCompletedPOs(Array.isArray(res.data) ? res.data : []);
    } catch {
      setCompletedPOs([]);
    } finally {
      setHistoryLoading(false);
    }
  };

  return (
    <>
      <Header
        title="Add Purchase Order"
        subtitle="Create a new client Purchase Order, phase route, and responsible assignments"
      />

      <div className="page-content bg-gradient-animated" style={{ padding: '24px' }}>
        <div style={{ maxWidth: '920px', margin: '0 auto' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 12 }}>
            <Breadcrumbs items={[{ label: 'Marketing', path: '/marketing' }, { label: 'Add Purchase Order' }]} />
            <button
              type="button"
              onClick={() => navigate('/marketing')}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                padding: '7px 14px',
                borderRadius: 8,
                border: '1px solid #CBD5E1',
                background: '#FFFFFF',
                color: '#0F172A',
                fontSize: 13,
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              <ArrowLeft size={15} /> Back to Marketing
            </button>
          </div>

          {feedback && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                padding: '12px 16px',
                borderRadius: 12,
                marginBottom: 16,
                background: feedback.type === 'success' ? '#F0FDF4' : '#FEF2F2',
                border: `1px solid ${feedback.type === 'success' ? '#BBF7D0' : '#FECACA'}`,
                color: feedback.type === 'success' ? '#166534' : '#991B1B',
                fontSize: 13.5,
                fontWeight: 600,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                {feedback.type === 'success' ? <CheckCircle2 size={18} /> : <AlertCircle size={18} />}
                <span>{feedback.text}</span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                {feedback.type === 'success' && canOpenPOManager && (
                  <button
                    type="button"
                    onClick={() => navigate('/store/po-manager')}
                    style={{
                      padding: '5px 12px',
                      borderRadius: 8,
                      border: '1px solid #86EFAC',
                      background: '#fff',
                      color: '#15803D',
                      fontSize: 12.5,
                      fontWeight: 700,
                      cursor: 'pointer',
                    }}
                  >
                    View in PO Manager →
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setFeedback(null)}
                  style={{ border: 'none', background: 'none', color: 'inherit', fontWeight: 700, cursor: 'pointer', fontSize: 14 }}
                >
                  ×
                </button>
              </div>
            </div>
          )}

          {activeView === 'form' ? (
            <POOrderModal
              isOpen={true}
              inline={true}
              phases={phasesList || undefined}
              headerExtra={
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <button
                    type="button"
                    onClick={openHistoryView}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 6,
                      padding: '6px 12px',
                      borderRadius: 8,
                      border: '1px solid #CBD5E1',
                      background: '#FFFFFF',
                      color: '#0F172A',
                      fontSize: 12.5,
                      fontWeight: 600,
                      cursor: 'pointer',
                      boxShadow: '0 1px 2px rgba(15,23,42,0.05)',
                    }}
                  >
                    <History size={14} color="#475569" /> History
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveView('phases')}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 6,
                      padding: '6px 12px',
                      borderRadius: 8,
                      border: '1px solid #CBD5E1',
                      background: '#FFFFFF',
                      color: '#0F172A',
                      fontSize: 12.5,
                      fontWeight: 600,
                      cursor: 'pointer',
                      boxShadow: '0 1px 2px rgba(15,23,42,0.05)',
                    }}
                  >
                    <Sliders size={14} color="#2563EB" /> Manage Phases
                  </button>
                </div>
              }
              onClose={() => navigate('/marketing')}
              onSaved={(text) => {
                setFeedback({ type: 'success', text });
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              onError={(text) => {
                setFeedback({ type: 'error', text });
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
            />
          ) : activeView === 'phases' ? (
            <PhasesManagerCard
              onPhasesChanged={(list) => setPhasesList(list)}
              onFeedback={(fb) => setFeedback(fb)}
              headerAction={
                <button
                  type="button"
                  onClick={() => setActiveView('form')}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    padding: '6px 12px',
                    borderRadius: 8,
                    border: '1px solid #CBD5E1',
                    background: '#FFFFFF',
                    color: '#0F172A',
                    fontSize: 12.5,
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  <ArrowLeft size={14} /> Back to New PO
                </button>
              }
            />
          ) : (
            <div style={{ background: '#fff', borderRadius: 16, border: '1px solid #E2E8F0', boxShadow: '0 4px 16px rgba(15,23,42,0.05)', overflow: 'hidden' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '16px 22px', borderBottom: '1px solid #E2E8F0', flexWrap: 'wrap', gap: 10 }}>
                <div>
                  <h3 style={{ margin: 0, fontSize: 16.5, fontWeight: 700, color: '#0F172A', display: 'flex', alignItems: 'center', gap: 7 }}>
                    <History size={17} color="#2563EB" /> Completed PO History ({completedPOs.length})
                  </h3>
                  <div style={{ fontSize: 11.5, color: '#64748B', marginTop: 2 }}>Historical Purchase Orders marked Delivered</div>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveView('form')}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    padding: '6px 12px',
                    borderRadius: 8,
                    border: '1px solid #CBD5E1',
                    background: '#FFFFFF',
                    color: '#0F172A',
                    fontSize: 12.5,
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  <ArrowLeft size={14} /> Back to New PO
                </button>
              </div>

              <div style={{ padding: '12px 22px', borderBottom: '1px solid #F1F5F9' }}>
                <input
                  type="text"
                  value={historySearch}
                  onChange={(e) => setHistorySearch(e.target.value)}
                  placeholder="Filter by PO No., client, drawing no., or item..."
                  style={{ width: '100%', padding: '8px 12px', borderRadius: 8, border: '1px solid #CBD5E1', fontSize: 13, boxSizing: 'border-box', outline: 'none' }}
                />
              </div>

              <div style={{ padding: '14px 22px 22px' }}>
                {historyLoading ? (
                  <div style={{ padding: 32, textAlign: 'center', color: '#64748B', fontSize: 13 }}>
                    <Loader2 size={18} className="animate-spin" /> Loading completed POs...
                  </div>
                ) : activeView === 'phases' ? (
            <PhasesManagerCard
              onPhasesChanged={(list) => setPhasesList(list)}
              onFeedback={(fb) => setFeedback(fb)}
              headerAction={
                <button
                  type="button"
                  onClick={() => setActiveView('form')}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    padding: '6px 12px',
                    borderRadius: 8,
                    border: '1px solid #CBD5E1',
                    background: '#FFFFFF',
                    color: '#0F172A',
                    fontSize: 12.5,
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  <ArrowLeft size={14} /> Back to New PO
                </button>
              }
            />
          ) : (() => {
                  const q = historySearch.trim().toLowerCase();
                  const filtered = q
                    ? completedPOs.filter((po) =>
                        [po.po_number, po.client_name, po.drawing_number, po.item_name, po.vendor_name, po.responsible_person]
                          .join(' ')
                          .toLowerCase()
                          .includes(q)
                      )
                    : completedPOs;
                  if (filtered.length === 0) {
                    return (
                      <div style={{ padding: 32, textAlign: 'center', color: '#64748B', fontSize: 13 }}>
                        No completed POs found.
                      </div>
                    );
                  }
                  return (
                    <div style={{ border: '1px solid #E2E8F0', borderRadius: 12, overflowX: 'auto' }}>
                      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5 }}>
                        <thead>
                          <tr style={{ background: '#F8FAFC', borderBottom: '1px solid #E2E8F0', textAlign: 'left', color: '#64748B', fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.03em' }}>
                            <th style={{ padding: '10px 8px', textAlign: 'center', width: 34 }}>U</th>
                            <th style={{ padding: '10px 8px' }}>PO / Line</th>
                            <th style={{ padding: '10px 8px' }}>Client</th>
                            <th style={{ padding: '10px 8px' }}>Drawing &amp; Item</th>
                            <th style={{ padding: '10px 8px' }}>Total Qty</th>
                            <th style={{ padding: '10px 8px' }}>Delivery Date</th>
                            <th style={{ padding: '10px 8px' }}>Phase / Status</th>
                            <th style={{ padding: '10px 8px' }}>Vendor</th>
                            <th style={{ padding: '10px 8px' }}>Resp.</th>
                            <th style={{ padding: '10px 8px', textAlign: 'right' }}>Actions</th>
                          </tr>
                        </thead>
                        <tbody>
                          {filtered.map((po) => {
                            const dt = po.delivery_date ? po.delivery_date.split('-').reverse().join('/') : '—';
                            const pct = po.ordered_qty > 0 ? Math.min(100, Math.round(((po.received_qty || 0) / po.ordered_qty) * 100)) : 100;
                            return (
                              <tr key={po.id} style={{ borderBottom: '1px solid #F1F5F9', background: '#fff' }}>
                                <td style={{ padding: '11px 8px', textAlign: 'center' }}>
                                  {po.is_urgent ? (
                                    <span style={{ display: 'inline-block', padding: '2px 7px', borderRadius: 6, background: '#FEE2E2', color: '#B91C1C', fontWeight: 800, fontSize: 11 }}>U</span>
                                  ) : activeView === 'phases' ? (
            <PhasesManagerCard
              onPhasesChanged={(list) => setPhasesList(list)}
              onFeedback={(fb) => setFeedback(fb)}
              headerAction={
                <button
                  type="button"
                  onClick={() => setActiveView('form')}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    padding: '6px 12px',
                    borderRadius: 8,
                    border: '1px solid #CBD5E1',
                    background: '#FFFFFF',
                    color: '#0F172A',
                    fontSize: 12.5,
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  <ArrowLeft size={14} /> Back to New PO
                </button>
              }
            />
          ) : (
                                    <span style={{ color: '#94A3B8' }}>—</span>
                                  )}
                                </td>
                                <td style={{ padding: '11px 8px', whiteSpace: 'nowrap' }}>
                                  <div style={{ fontWeight: 800, color: '#0F172A' }}>{po.po_number}</div>
                                  {po.line_number && <div style={{ fontSize: 11.5, color: '#64748B' }}>#{po.line_number}</div>}
                                </td>
                                <td style={{ padding: '11px 8px', fontWeight: 600, color: '#0F172A' }}>{po.client_name}</td>
                                <td style={{ padding: '11px 8px' }}>
                                  <div style={{ fontWeight: 700, color: '#0F172A' }}>{po.drawing_number}</div>
                                  <div style={{ fontSize: 11.5, color: '#64748B' }}>{po.item_name}</div>
                                </td>
                                <td style={{ padding: '11px 8px', whiteSpace: 'nowrap' }}>
                                  <div style={{ fontWeight: 700, color: '#0F172A' }}>{po.received_qty} / {po.ordered_qty}</div>
                                  <div style={{ height: 5, borderRadius: 4, background: '#E2E8F0', marginTop: 4, overflow: 'hidden', width: 70 }}>
                                    <div style={{ width: `${pct}%`, height: '100%', background: '#16A34A' }} />
                                  </div>
                                </td>
                                <td style={{ padding: '11px 8px', whiteSpace: 'nowrap' }}>
                                  <div style={{ fontWeight: 600, color: '#0F172A' }}>{dt}</div>
                                  <span style={{ display: 'inline-block', marginTop: 3, padding: '1px 8px', borderRadius: 99, background: '#DCFCE7', border: '1px solid #BBF7D0', color: '#15803D', fontSize: 10.5, fontWeight: 700 }}>
                                    Delivered
                                  </span>
                                </td>
                                <td style={{ padding: '11px 8px', whiteSpace: 'nowrap' }}>
                                  <span style={{ display: 'inline-block', padding: '3px 9px', borderRadius: 7, background: '#F1F5F9', border: '1px solid #E2E8F0', color: '#0F172A', fontSize: 11.5, fontWeight: 700 }}>
                                    {po.phase_name || 'Delivered'}
                                  </span>
                                </td>
                                <td style={{ padding: '11px 8px', color: '#334155' }}>{po.vendor_name || 'In-House'}</td>
                                <td style={{ padding: '11px 8px', color: '#334155', fontWeight: 600 }}>{po.responsible_person || '—'}</td>
                                <td style={{ padding: '11px 8px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                                  <button
                                    type="button"
                                    onClick={() => setSelectedLogPO(po)}
                                    title="View Phase History"
                                    style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '5px 8px', borderRadius: 7, border: '1px solid #CBD5E1', background: '#fff', color: '#0F172A', fontSize: 11.5, fontWeight: 600, cursor: 'pointer' }}
                                  >
                                    <History size={13} /> Log
                                  </button>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  );
                })()}
              </div>
            </div>
          )}
        </div>
      </div>

      {selectedLogPO && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1010, padding: 16 }}>
          <div style={{ background: '#fff', borderRadius: 14, maxWidth: 520, width: '100%', maxHeight: '80vh', overflow: 'hidden', display: 'flex', flexDirection: 'column', boxShadow: '0 20px 45px rgba(15,23,42,0.25)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '14px 20px', borderBottom: '1px solid #E2E8F0' }}>
              <h3 style={{ margin: 0, fontSize: 15.5, fontWeight: 700 }}>
                Phase History — PO {selectedLogPO.po_number}{selectedLogPO.line_number ? ` #${selectedLogPO.line_number}` : ''}
              </h3>
              <button type="button" onClick={() => setSelectedLogPO(null)} style={{ background: 'none', border: 'none', cursor: 'pointer' }}><X size={18} /></button>
            </div>
            <div style={{ overflowY: 'auto', padding: '14px 20px', display: 'flex', flexDirection: 'column', gap: 8 }}>
              {(selectedLogPO.logs || []).map((log) => (
                <div key={log.id} style={{ padding: '10px 12px', borderRadius: 9, border: '1px solid #E2E8F0', background: '#F8FAFC', fontSize: 12.5 }}>
                  <div style={{ fontWeight: 700, color: '#0F172A' }}>
                    {log.from_phase_name ? `${log.from_phase_name} → ${log.to_phase_name}` : log.to_phase_name}
                    {log.qty_received_delta > 0 ? ` (+${log.qty_received_delta} pcs)` : ''}
                  </div>
                  {log.remarks && <div style={{ color: '#334155', marginTop: 2 }}>{log.remarks}</div>}
                  <div style={{ color: '#64748B', fontSize: 11, marginTop: 4 }}>
                    {log.vendor_name ? `Vendor: ${log.vendor_name} · ` : ''}
                    {log.responsible_person ? `Resp: ${log.responsible_person} · ` : ''}
                    {log.changed_by_name ? `${log.changed_by_name} · ` : ''}
                    {log.changed_at ? new Date(log.changed_at).toLocaleString() : ''}
                  </div>
                </div>
              ))}
              {(selectedLogPO.logs || []).length === 0 && (
                <div style={{ padding: 20, textAlign: 'center', color: '#64748B', fontSize: 13 }}>No phase logs recorded.</div>
              )}
            </div>
          </div>
        </div>
      )}

    </>
  );
}
