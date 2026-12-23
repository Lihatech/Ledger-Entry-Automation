import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import api from '../../api/axios';
import { createPOPhase, deletePOPhase, getPOPhases, updatePOPhase } from '../../api/purchase';

const inputStyle = {
  width: '100%',
  padding: '8px 11px',
  borderRadius: '8px',
  border: '1px solid #CBD5E1',
  fontSize: '13.5px',
  color: '#0F172A',
  background: '#FFFFFF',
  outline: 'none',
  boxSizing: 'border-box',
};

export default function PhasesManagerCard({ onPhasesChanged, onFeedback, onClose, headerAction }) {
  const [phases, setPhases] = useState([]);
  const [usersList, setUsersList] = useState([]);
  const [newPhase, setNewPhase] = useState({
    name: '',
    color: '#2563EB',
    default_lead_days: 3,
    default_is_outsourced: false,
    default_responsible_person: '',
  });
  const [editingPhaseId, setEditingPhaseId] = useState(null);
  const [editPhaseForm, setEditPhaseForm] = useState({
    name: '',
    color: '#2563EB',
    default_lead_days: 3,
    default_is_outsourced: false,
    default_responsible_person: '',
    sort_order: 10,
  });

  const loadPhases = async () => {
    try {
      const [phRes, usrRes] = await Promise.all([
        getPOPhases(),
        api.get('/api/users/').catch(() => ({ data: [] })),
      ]);
      const phList = Array.isArray(phRes.data) ? phRes.data : [];
      const uList = Array.isArray(usrRes.data) ? usrRes.data : usrRes.data?.results || [];
      setPhases(phList);
      setUsersList(uList.filter((u) => u.is_active !== false));
      onPhasesChanged?.(phList);
    } catch {
      onFeedback?.({ type: 'error', text: 'Could not load phases.' });
    }
  };

  useEffect(() => {
    loadPhases();
  }, []);

  const handleCreatePhase = async (e) => {
    e.preventDefault();
    if (!newPhase.name.trim()) return;
    try {
      await createPOPhase({
        name: newPhase.name.trim(),
        color: newPhase.color,
        default_lead_days: Number(newPhase.default_lead_days) || 3,
        default_is_outsourced: Boolean(newPhase.default_is_outsourced),
        default_responsible_person: (newPhase.default_responsible_person || '').trim(),
        sort_order: (phases.length + 1) * 10,
      });
      setNewPhase({ name: '', color: '#2563EB', default_lead_days: 3, default_is_outsourced: false, default_responsible_person: '' });
      onFeedback?.({ type: 'success', text: 'New phase added.' });
      await loadPhases();
    } catch {
      onFeedback?.({ type: 'error', text: 'Could not create phase.' });
    }
  };

  const handleStartEditPhase = (p) => {
    setEditingPhaseId(p.id);
    setEditPhaseForm({
      name: p.name,
      color: p.color || '#2563EB',
      default_lead_days: p.default_lead_days ?? 3,
      default_is_outsourced: Boolean(p.default_is_outsourced),
      default_responsible_person: p.default_responsible_person || '',
      sort_order: p.sort_order ?? 10,
    });
  };

  const handleSaveEditPhase = async (phaseId) => {
    try {
      await updatePOPhase(phaseId, {
        name: editPhaseForm.name.trim(),
        color: editPhaseForm.color,
        default_lead_days: Number(editPhaseForm.default_lead_days) || 0,
        default_is_outsourced: Boolean(editPhaseForm.default_is_outsourced),
        default_responsible_person: (editPhaseForm.default_responsible_person || '').trim(),
        sort_order: Number(editPhaseForm.sort_order) || 10,
      });
      setEditingPhaseId(null);
      onFeedback?.({ type: 'success', text: 'Phase updated.' });
      await loadPhases();
    } catch (err) {
      onFeedback?.({ type: 'error', text: err?.response?.data?.error || 'Could not update phase.' });
    }
  };

  const handleDeletePhase = async (p) => {
    if (!window.confirm(`Delete phase "${p.name}"?`)) return;
    try {
      await deletePOPhase(p.id);
      onFeedback?.({ type: 'success', text: `Deleted phase "${p.name}".` });
      await loadPhases();
    } catch (err) {
      onFeedback?.({ type: 'error', text: err?.response?.data?.error || 'Could not delete phase.' });
    }
  };

  return (
    <div style={{ background: '#FFFFFF', borderRadius: 16, border: '1px solid #E2E8F0', padding: '20px 22px', boxShadow: '0 4px 16px rgba(15,23,42,0.05)', minWidth: 0 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, gap: 10, flexWrap: 'wrap' }}>
        <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: '#0F172A' }}>
          Production &amp; Outsourced Phases
        </h3>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {headerAction}
          {onClose && (
            <button type="button" onClick={onClose} style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 4 }}>
              <X size={18} />
            </button>
          )}
        </div>
      </div>
      <datalist id="po-phases-company-users">
        {usersList.map((u) => (
          <option key={u.id} value={u.username}>
            {u.first_name || u.last_name ? `${u.first_name} ${u.last_name}`.trim() : u.username}
          </option>
        ))}
      </datalist>
      <form onSubmit={handleCreatePhase} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 14, alignItems: 'center' }}>
        <input type="text" required placeholder="New phase name" value={newPhase.name} onChange={(e) => setNewPhase({ ...newPhase, name: e.target.value })} style={{ ...inputStyle, flex: '1 1 160px', minWidth: 140 }} />
        <input type="number" min="0" value={newPhase.default_lead_days} onChange={(e) => setNewPhase({ ...newPhase, default_lead_days: e.target.value })} placeholder="Days" title="Lead days" style={{ ...inputStyle, width: 70 }} />
        <input type="text" list="po-phases-company-users" value={newPhase.default_responsible_person} onChange={(e) => setNewPhase({ ...newPhase, default_responsible_person: e.target.value })} placeholder="Default Resp. Person" style={{ ...inputStyle, flex: '1 1 140px', minWidth: 130 }} />
        <button type="submit" style={{ padding: '8px 14px', borderRadius: 8, border: 'none', background: '#2563EB', color: '#fff', fontWeight: 600, fontSize: 13, cursor: 'pointer', whiteSpace: 'nowrap' }}>
          + Add Phase
        </button>
      </form>
      <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5 }}>
          <thead>
            <tr style={{ borderBottom: '1px solid #E2E8F0', textAlign: 'left', color: '#64748B' }}>
              <th style={{ padding: '8px 6px' }}>Order</th>
              <th style={{ padding: '8px 6px' }}>Phase</th>
              <th style={{ padding: '8px 6px' }}>Days</th>
              <th style={{ padding: '8px 6px' }}>Default Resp.</th>
              <th style={{ padding: '8px 6px' }}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {phases.map((p) => {
              const isEditing = editingPhaseId === p.id;
              return (
                <tr key={p.id} style={{ borderBottom: '1px solid #F1F5F9' }}>
                  <td style={{ padding: '8px 6px', width: 56 }}>
                    {isEditing ? (
                      <input type="number" value={editPhaseForm.sort_order} onChange={(e) => setEditPhaseForm({ ...editPhaseForm, sort_order: e.target.value })} style={{ ...inputStyle, width: 50, padding: '5px 6px', fontSize: 12 }} />
                    ) : p.sort_order}
                  </td>
                  <td style={{ padding: '8px 6px' }}>
                    {isEditing ? (
                      <input type="text" value={editPhaseForm.name} onChange={(e) => setEditPhaseForm({ ...editPhaseForm, name: e.target.value })} style={{ ...inputStyle, width: '100%', minWidth: 95, padding: '5px 6px', fontSize: 12 }} />
                    ) : (
                      <span style={{ display: 'inline-block', padding: '3px 9px', borderRadius: 6, background: '#F1F5F9', color: '#0F172A', border: '1px solid #E2E8F0', fontWeight: 600, whiteSpace: 'nowrap' }}>{p.name}</span>
                    )}
                  </td>
                  <td style={{ padding: '8px 6px', width: 68, whiteSpace: 'nowrap' }}>
                    {isEditing ? (
                      <input type="number" min="0" value={editPhaseForm.default_lead_days} onChange={(e) => setEditPhaseForm({ ...editPhaseForm, default_lead_days: e.target.value })} style={{ ...inputStyle, width: 54, padding: '5px 6px', fontSize: 12 }} />
                    ) : `${p.default_lead_days}d`}
                  </td>
                  <td style={{ padding: '8px 6px' }}>
                    {isEditing ? (
                      <input type="text" list="po-phases-company-users" value={editPhaseForm.default_responsible_person} onChange={(e) => setEditPhaseForm({ ...editPhaseForm, default_responsible_person: e.target.value })} placeholder="Resp." style={{ ...inputStyle, width: '100%', minWidth: 90, padding: '5px 6px', fontSize: 12 }} />
                    ) : (p.default_responsible_person || '—')}
                  </td>
                  <td style={{ padding: '8px 6px', whiteSpace: 'nowrap' }}>
                    {isEditing ? (
                      <div style={{ display: 'flex', gap: 4 }}>
                        <button type="button" onClick={() => handleSaveEditPhase(p.id)} style={{ padding: '4px 8px', borderRadius: 6, border: 'none', background: '#2563EB', color: '#fff', fontSize: 11.5, fontWeight: 600, cursor: 'pointer' }}>Save</button>
                        <button type="button" onClick={() => setEditingPhaseId(null)} style={{ padding: '4px 7px', borderRadius: 6, border: '1px solid #CBD5E1', background: '#fff', fontSize: 11.5, cursor: 'pointer' }}>Cancel</button>
                      </div>
                    ) : (
                      <div style={{ display: 'flex', gap: 4 }}>
                        <button type="button" onClick={() => handleStartEditPhase(p)} style={{ padding: '4px 8px', borderRadius: 6, border: '1px solid #CBD5E1', background: '#fff', fontSize: 11.5, fontWeight: 600, cursor: 'pointer' }}>Edit</button>
                        {!p.is_terminal && p.slug !== 'ready-for-delivery' && (
                          <button type="button" onClick={() => handleDeletePhase(p)} style={{ padding: '4px 7px', borderRadius: 6, border: '1px solid #FECACA', background: '#FEF2F2', color: '#B91C1C', fontSize: 11.5, fontWeight: 600, cursor: 'pointer' }}>Delete</button>
                        )}
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
