import { Fragment, useEffect, useState } from 'react';
import {
  ClipboardList,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Trash2,
  Truck,
  X,
} from 'lucide-react';
import Header from '../components/layout/Header';
import Breadcrumbs from '../components/layout/Breadcrumbs';
import DeliveryChallanModal from '../components/inventory/DeliveryChallanModal';
import { useAuth } from '../context/AuthContext';
import {
  addIncomingInventory,
  createInventoryReceipt,
  deleteInventoryReceipt,
  dispatchInventoryReceipt,
  getAllInventoryReceipts,
  updateInventoryReceipt,
} from '../api/inventory';
import { can } from '../utils/access';

const blankForm = {
  company_name: '',
  challan_number: '',
  part_name: '',
  received_quantity: '',
  vehicle_number: '',
};

const fieldStyle = {
  width: '100%',
  boxSizing: 'border-box',
  padding: '9px 10px',
  border: '1px solid #CBD5E1',
  borderRadius: 7,
  background: '#fff',
  fontSize: 13.5,
};

export default function InventoryManagementPage() {
  const { user } = useAuth();
  const canManageInventory = can(user, 'inventory.manage');

  const [receipts, setReceipts] = useState([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [showForm, setShowForm] = useState(false);
  const [editingReceipt, setEditingReceipt] = useState(null);
  const [editForm, setEditForm] = useState(blankForm);
  const [editSaving, setEditSaving] = useState(false);
  const [form, setForm] = useState(blankForm);
  const [saving, setSaving] = useState(false);

  const [dispatchingReceipt, setDispatchingReceipt] = useState(null);
  const [dispatchQty, setDispatchQty] = useState('');
  const [dispatchSaving, setDispatchSaving] = useState(false);

  const [incomingReceipt, setIncomingReceipt] = useState(null);
  const [incomingQty, setIncomingQty] = useState('');
  const [incomingVehicle, setIncomingVehicle] = useState('');
  const [incomingNotes, setIncomingNotes] = useState('');
  const [incomingSaving, setIncomingSaving] = useState(false);

  const [detailsReceipt, setDetailsReceipt] = useState(null);
  const [challanReceipt, setChallanReceipt] = useState(null);

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const rows = await getAllInventoryReceipts(search ? { search } : {});
      setReceipts(rows);
    } catch (err) {
      setError(err.response?.data?.detail || 'Unable to load inventory receipts.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const totals = receipts.reduce(
    (acc, row) => {
      const received = Number(row.received_quantity || 0);
      const discharged = Number(row.dispatched_quantity || 0);
      const inInventory = Math.max(received - discharged, 0);
      acc.received += received;
      acc.inInventory += inInventory;
      acc.discharged += discharged;
      return acc;
    },
    { received: 0, inInventory: 0, discharged: 0 },
  );

  const openCreateForm = () => {
    setEditingReceipt(null);
    setForm(blankForm);
    setShowForm(true);
    setError('');
  };

  const toggleInlineEdit = (row) => {
    if (editingReceipt?.id === row.id) {
      setEditingReceipt(null);
      return;
    }
    setEditingReceipt(row);
    setEditForm({
      company_name: row.company_name || '',
      challan_number: row.challan_number || '',
      part_name: row.part_name || '',
      received_quantity: String(row.received_quantity || ''),
      vehicle_number: row.vehicle_number || '',
    });
    setError('');
  };

  const handleSaveInlineEdit = async (e) => {
    e.preventDefault();
    if (!editingReceipt) return;
    setEditSaving(true);
    setError('');
    try {
      await updateInventoryReceipt(editingReceipt.id, {
        company_name: editForm.company_name.trim(),
        challan_number: editForm.challan_number.trim(),
        part_name: editForm.part_name.trim(),
        vehicle_number: editForm.vehicle_number.trim(),
      });
      setEditingReceipt(null);
      await load();
    } catch (err) {
      const data = err.response?.data;
      const msg =
        data?.detail ||
        (data && typeof data === 'object' ? Object.values(data).flat().join(' ') : '') ||
        'Unable to update inventory entry.';
      setError(msg);
    } finally {
      setEditSaving(false);
    }
  };

  const handleSaveReceipt = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      const payload = {
        company_name: form.company_name.trim(),
        challan_number: form.challan_number.trim(),
        part_name: form.part_name.trim(),
        vehicle_number: form.vehicle_number.trim(),
        received_quantity: Number(form.received_quantity),
      };
      await createInventoryReceipt(payload);
      setShowForm(false);
      setForm(blankForm);
      await load();
    } catch (err) {
      const data = err.response?.data;
      const msg =
        data?.detail ||
        (data && typeof data === 'object' ? Object.values(data).flat().join(' ') : '') ||
        'Unable to save inventory entry.';
      setError(msg);
    } finally {
      setSaving(false);
    }
  };

  const handleDispatch = async (e) => {
    e.preventDefault();
    if (!dispatchingReceipt) return;
    setDispatchSaving(true);
    setError('');
    try {
      const key =
        typeof crypto !== 'undefined' && crypto.randomUUID
          ? crypto.randomUUID()
          : `disp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      await dispatchInventoryReceipt(dispatchingReceipt.id, Number(dispatchQty), key);
      setDispatchingReceipt(null);
      setDispatchQty('');
      await load();
    } catch (err) {
      const data = err.response?.data;
      const msg =
        data?.quantity?.[0] ||
        data?.detail ||
        'Unable to dispatch parts.';
      setError(msg);
    } finally {
      setDispatchSaving(false);
    }
  };

  const handleAddIncoming = async (e) => {
    e.preventDefault();
    if (!incomingReceipt) return;
    setIncomingSaving(true);
    setError('');
    try {
      const key =
        typeof crypto !== 'undefined' && crypto.randomUUID
          ? crypto.randomUUID()
          : `in-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      await addIncomingInventory(incomingReceipt.id, {
        quantity: Number(incomingQty),
        vehicle_number: incomingVehicle.trim(),
        notes: incomingNotes.trim(),
        idempotency_key: key,
      });
      setIncomingReceipt(null);
      setIncomingQty('');
      setIncomingVehicle('');
      setIncomingNotes('');
      await load();
    } catch (err) {
      const data = err.response?.data;
      setError(data?.quantity?.[0] || data?.detail || 'Unable to add incoming parts.');
    } finally {
      setIncomingSaving(false);
    }
  };

  const handleDelete = async (row) => {
    if (!window.confirm(`Delete challan "${row.challan_number}" for ${row.part_name}?`)) return;
    setError('');
    try {
      await deleteInventoryReceipt(row.id);
      await load();
    } catch (err) {
      setError(err.response?.data?.detail || 'Unable to delete this inventory entry.');
    }
  };

  return (
    <>
      <Header
        title="Inventory Management"
        subtitle="Track parts in inventory, record incoming & discharged quantities, and print vendor delivery challans"
      />

      <div
        className="page-content"
        style={{
          padding: '24px 28px',
          maxWidth: 1400,
          width: '100%',
          minWidth: 0,
          boxSizing: 'border-box',
          margin: '0 auto',
          display: 'flex',
          flexDirection: 'column',
          gap: 18,
        }}
      >
        <Breadcrumbs items={[{ label: 'Store & Dispatch' }, { label: 'Inventory Management' }]} />

        {error && (
          <div
            style={{
              padding: '11px 14px',
              borderRadius: 9,
              border: '1px solid #FECACA',
              background: '#FEF2F2',
              color: '#991B1B',
              fontSize: 13,
              fontWeight: 500,
            }}
          >
            {error}
          </div>
        )}

        {/* Summary Cards */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
            gap: 14,
          }}
        >
          {[
            ['Total Received', totals.received, '#EFF6FF', '#1D4ED8'],
            ['In Inventory (Available)', totals.inInventory, '#F0FDF4', '#15803D'],
            ['Discharged', totals.discharged, '#FFF7ED', '#C2410C'],
          ].map(([label, value, bg, color]) => (
            <div
              key={label}
              style={{
                background: bg,
                border: '1px solid #E2E8F0',
                borderRadius: 12,
                padding: '16px 18px',
              }}
            >
              <div style={{ fontSize: 12.5, fontWeight: 600, color: '#475569' }}>{label}</div>
              <div style={{ fontSize: 26, fontWeight: 700, color, marginTop: 4 }}>{value}</div>
            </div>
          ))}
        </div>

        {/* Toolbar */}
        <div
          style={{
            background: '#fff',
            borderRadius: 12,
            border: '1px solid #E2E8F0',
            padding: '16px 18px',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 12,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flex: '1 1 280px' }}>
            <div style={{ position: 'relative', flex: '1 1 240px', maxWidth: 360 }}>
              <Search
                size={15}
                color="#94A3B8"
                style={{ position: 'absolute', left: 11, top: '50%', transform: 'translateY(-50%)' }}
              />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && load()}
                placeholder="Search company, challan, part, vehicle..."
                style={{ ...fieldStyle, paddingLeft: 34 }}
              />
            </div>
            <button
              type="button"
              onClick={load}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                padding: '9px 13px',
                borderRadius: 8,
                border: '1px solid #CBD5E1',
                background: '#fff',
                color: '#334155',
                fontWeight: 600,
                fontSize: 13,
                cursor: 'pointer',
              }}
            >
              <RefreshCw size={14} />
              Refresh
            </button>
          </div>

          {canManageInventory && (
            <button
              type="button"
              onClick={openCreateForm}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 7,
                padding: '9px 16px',
                borderRadius: 8,
                border: 'none',
                background: '#1D4ED8',
                color: '#fff',
                fontWeight: 600,
                fontSize: 13.5,
                cursor: 'pointer',
              }}
            >
              <Plus size={16} />
              Add Inventory Entry
            </button>
          )}
        </div>

        {/* Create / Edit Entry Form */}
        {showForm && (
          <form
            onSubmit={handleSaveReceipt}
            style={{
              background: '#fff',
              borderRadius: 12,
              border: '1px solid #CBD5E1',
              padding: '18px 20px',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
              <h3 style={{ margin: 0, fontSize: 15.5, fontWeight: 700, color: '#0F172A' }}>
                {editingReceipt ? `Edit Entry — ${editingReceipt.challan_number}` : 'New Inventory Entry'}
              </h3>
              <button
                type="button"
                onClick={() => setShowForm(false)}
                style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#64748B' }}
              >
                <X size={18} />
              </button>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }}>
              <div>
                <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: '#475569', marginBottom: 4 }}>
                  Vendor / Company Name *
                </label>
                <input
                  required
                  value={form.company_name}
                  onChange={(e) => setForm((p) => ({ ...p, company_name: e.target.value }))}
                  placeholder="e.g. ABC Engineering"
                  style={fieldStyle}
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: '#475569', marginBottom: 4 }}>
                  Challan Number *
                </label>
                <input
                  required
                  value={form.challan_number}
                  onChange={(e) => setForm((p) => ({ ...p, challan_number: e.target.value }))}
                  placeholder="e.g. CH-1042"
                  style={fieldStyle}
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: '#475569', marginBottom: 4 }}>
                  Part Name *
                </label>
                <input
                  required
                  value={form.part_name}
                  onChange={(e) => setForm((p) => ({ ...p, part_name: e.target.value }))}
                  placeholder="e.g. Planet Carrier"
                  style={fieldStyle}
                />
              </div>
              {!editingReceipt && (
                <div>
                  <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: '#475569', marginBottom: 4 }}>
                    Quantity Received *
                  </label>
                  <input
                    required
                    type="number"
                    min="1"
                    value={form.received_quantity}
                    onChange={(e) => setForm((p) => ({ ...p, received_quantity: e.target.value }))}
                    placeholder="e.g. 500"
                    style={fieldStyle}
                  />
                </div>
              )}
              <div>
                <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: '#475569', marginBottom: 4 }}>
                  Transport / Vehicle Number
                </label>
                <input
                  value={form.vehicle_number}
                  onChange={(e) => setForm((p) => ({ ...p, vehicle_number: e.target.value }))}
                  placeholder="e.g. MH-09-AB-1234"
                  style={fieldStyle}
                />
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 16 }}>
              <button
                type="button"
                onClick={() => setShowForm(false)}
                style={{
                  padding: '8px 14px',
                  borderRadius: 7,
                  border: '1px solid #CBD5E1',
                  background: '#fff',
                  color: '#334155',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                style={{
                  padding: '8px 16px',
                  borderRadius: 7,
                  border: 'none',
                  background: '#16A34A',
                  color: '#fff',
                  fontWeight: 600,
                  cursor: saving ? 'not-allowed' : 'pointer',
                }}
              >
                {saving ? 'Saving...' : editingReceipt ? 'Update Entry' : 'Save Entry'}
              </button>
            </div>
          </form>
        )}

        {/* Inventory Table */}
        <div
          style={{
            background: '#fff',
            borderRadius: 12,
            border: '1px solid #E2E8F0',
            overflow: 'hidden',
          }}
        >
          {loading ? (
            <div style={{ padding: 28, textAlign: 'center', color: '#64748B', fontSize: 13.5 }}>
              Loading inventory...
            </div>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                <thead>
                  <tr style={{ background: '#F8FAFC', borderBottom: '1px solid #E2E8F0', textAlign: 'left', color: '#475569' }}>
                    <th style={{ padding: '11px 12px' }}>Vendor / Company</th>
                    <th style={{ padding: '11px 12px' }}>Challan No.</th>
                    <th style={{ padding: '11px 12px' }}>Part Name</th>
                    <th style={{ padding: '11px 12px' }}>Received</th>
                    <th style={{ padding: '11px 12px' }}>In Inventory</th>
                    <th style={{ padding: '11px 12px' }}>Discharged</th>
                    <th style={{ padding: '11px 12px' }}>Vehicle / Transport</th>
                    <th style={{ padding: '11px 12px' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {receipts.map((row) => {
                    const inInventory = Math.max(Number(row.received_quantity || 0) - Number(row.dispatched_quantity || 0), 0);
                    const isEditing = editingReceipt?.id === row.id;
                    return (
                      <Fragment key={row.id}>
                      <tr style={{ borderBottom: isEditing ? 'none' : '1px solid #F1F5F9', background: isEditing ? '#F8FAFC' : '#fff' }}>
                        <td style={{ padding: '10px 12px', fontWeight: 600, color: '#0F172A' }}>{row.company_name}</td>
                        <td style={{ padding: '10px 12px', color: '#334155', fontFamily: 'monospace' }}>{row.challan_number}</td>
                        <td style={{ padding: '10px 12px', color: '#0F172A' }}>{row.part_name}</td>
                        <td style={{ padding: '10px 12px', fontWeight: 600, color: '#1D4ED8' }}>{row.received_quantity}</td>
                        <td style={{ padding: '10px 12px', fontWeight: 700, color: '#15803D' }}>{inInventory}</td>
                        <td style={{ padding: '10px 12px', fontWeight: 600, color: '#C2410C' }}>{row.dispatched_quantity}</td>
                        <td style={{ padding: '10px 12px', color: '#475569' }}>{row.vehicle_number || '—'}</td>
                        <td style={{ padding: '10px 12px' }}>
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                            <button
                              type="button"
                              onClick={() => setChallanReceipt(row)}
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 4,
                                padding: '5px 9px',
                                borderRadius: 6,
                                border: '1px solid #CBD5E1',
                                background: '#F8FAFC',
                                color: '#1E293B',
                                fontSize: 12,
                                fontWeight: 600,
                                cursor: 'pointer',
                              }}
                            >
                              <Printer size={13} />
                              Print Challan
                            </button>
                            {canManageInventory && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setIncomingReceipt(row);
                                    setIncomingQty('');
                                    setIncomingVehicle(row.vehicle_number || '');
                                    setIncomingNotes('');
                                  }}
                                  style={{
                                    padding: '5px 9px',
                                    borderRadius: 6,
                                    border: '1px solid #BFDBFE',
                                    background: '#EFF6FF',
                                    color: '#1D4ED8',
                                    fontSize: 12,
                                    fontWeight: 600,
                                    cursor: 'pointer',
                                  }}
                                >
                                  + Incoming
                                </button>
                                <button
                                  type="button"
                                  disabled={inInventory <= 0}
                                  onClick={() => {
                                    setDispatchingReceipt(row);
                                    setDispatchQty('');
                                  }}
                                  style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: 4,
                                    padding: '5px 9px',
                                    borderRadius: 6,
                                    border: '1px solid #FED7AA',
                                    background: inInventory > 0 ? '#FFF7ED' : '#F1F5F9',
                                    color: inInventory > 0 ? '#C2410C' : '#94A3B8',
                                    fontSize: 12,
                                    fontWeight: 600,
                                    cursor: inInventory > 0 ? 'pointer' : 'not-allowed',
                                  }}
                                >
                                  <Truck size={13} />
                                  Discharge
                                </button>
                                <button
                                  type="button"
                                  onClick={() => toggleInlineEdit(row)}
                                  style={{
                                    padding: '5px 9px',
                                    borderRadius: 6,
                                    border: `1px solid ${isEditing ? '#2563EB' : '#E2E8F0'}`,
                                    background: isEditing ? '#EFF6FF' : '#fff',
                                    color: isEditing ? '#1D4ED8' : '#334155',
                                    fontSize: 12,
                                    fontWeight: 600,
                                    cursor: 'pointer',
                                  }}
                                >
                                  {isEditing ? 'Close' : 'Edit'}
                                </button>
                              </>
                            )}
                            <button
                              type="button"
                              onClick={() => setDetailsReceipt(row)}
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 4,
                                padding: '5px 9px',
                                borderRadius: 6,
                                border: '1px solid #E2E8F0',
                                background: '#fff',
                                color: '#334155',
                                fontSize: 12,
                                fontWeight: 600,
                                cursor: 'pointer',
                              }}
                            >
                              <ClipboardList size={13} />
                              History
                            </button>
                            {canManageInventory && !row.dispatched_quantity && !(row.incoming_history || []).length && (
                              <button
                                type="button"
                                onClick={() => handleDelete(row)}
                                title="Delete entry"
                                style={{
                                  padding: '5px 7px',
                                  borderRadius: 6,
                                  border: '1px solid #FECACA',
                                  background: '#FEF2F2',
                                  color: '#B91C1C',
                                  cursor: 'pointer',
                                }}
                              >
                                <Trash2 size={13} />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                      {isEditing && (
                        <tr style={{ borderBottom: '1px solid #CBD5E1', background: '#F8FAFC' }}>
                          <td colSpan={8} style={{ padding: '12px 16px' }}>
                            <form onSubmit={handleSaveInlineEdit}>
                              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>
                                <div>
                                  <label style={{ display: 'block', fontSize: 11.5, fontWeight: 600, color: '#475569', marginBottom: 4 }}>
                                    Vendor / Company Name *
                                  </label>
                                  <input
                                    required
                                    value={editForm.company_name}
                                    onChange={(e) => setEditForm((p) => ({ ...p, company_name: e.target.value }))}
                                    style={fieldStyle}
                                  />
                                </div>
                                <div>
                                  <label style={{ display: 'block', fontSize: 11.5, fontWeight: 600, color: '#475569', marginBottom: 4 }}>
                                    Challan Number *
                                  </label>
                                  <input
                                    required
                                    value={editForm.challan_number}
                                    onChange={(e) => setEditForm((p) => ({ ...p, challan_number: e.target.value }))}
                                    style={fieldStyle}
                                  />
                                </div>
                                <div>
                                  <label style={{ display: 'block', fontSize: 11.5, fontWeight: 600, color: '#475569', marginBottom: 4 }}>
                                    Part Name *
                                  </label>
                                  <input
                                    required
                                    value={editForm.part_name}
                                    onChange={(e) => setEditForm((p) => ({ ...p, part_name: e.target.value }))}
                                    style={fieldStyle}
                                  />
                                </div>
                                <div>
                                  <label style={{ display: 'block', fontSize: 11.5, fontWeight: 600, color: '#475569', marginBottom: 4 }}>
                                    Transport / Vehicle Number
                                  </label>
                                  <input
                                    value={editForm.vehicle_number}
                                    onChange={(e) => setEditForm((p) => ({ ...p, vehicle_number: e.target.value }))}
                                    style={fieldStyle}
                                  />
                                </div>
                              </div>
                              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 10 }}>
                                <button
                                  type="button"
                                  onClick={() => setEditingReceipt(null)}
                                  style={{
                                    padding: '7px 13px',
                                    borderRadius: 7,
                                    border: '1px solid #CBD5E1',
                                    background: '#fff',
                                    color: '#334155',
                                    fontSize: 12.5,
                                    fontWeight: 600,
                                    cursor: 'pointer',
                                  }}
                                >
                                  Cancel
                                </button>
                                <button
                                  type="submit"
                                  disabled={editSaving}
                                  style={{
                                    padding: '7px 15px',
                                    borderRadius: 7,
                                    border: 'none',
                                    background: '#16A34A',
                                    color: '#fff',
                                    fontSize: 12.5,
                                    fontWeight: 600,
                                    cursor: editSaving ? 'not-allowed' : 'pointer',
                                  }}
                                >
                                  {editSaving ? 'Saving...' : 'Save Changes'}
                                </button>
                              </div>
                            </form>
                          </td>
                        </tr>
                      )}
                      </Fragment>
                    );
                  })}
                  {receipts.length === 0 && (
                    <tr>
                      <td colSpan={8} style={{ padding: 28, textAlign: 'center', color: '#94A3B8' }}>
                        No inventory entries found.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Discharge Modal */}
      {dispatchingReceipt && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 23, 42, 0.45)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 16,
            zIndex: 90,
          }}
        >
          <form
            onSubmit={handleDispatch}
            style={{
              width: 'min(420px, 100%)',
              background: '#fff',
              borderRadius: 12,
              padding: 20,
              border: '1px solid #CBD5E1',
            }}
          >
            <h3 style={{ margin: '0 0 6px', fontSize: 16, color: '#0F172A' }}>
              Discharge Parts — {dispatchingReceipt.part_name}
            </h3>
            <p style={{ margin: '0 0 14px', fontSize: 12.5, color: '#64748B' }}>
              Challan: {dispatchingReceipt.challan_number} · Available in inventory:{' '}
              <strong>
                {Math.max(
                  Number(dispatchingReceipt.received_quantity || 0) - Number(dispatchingReceipt.dispatched_quantity || 0),
                  0,
                )}
              </strong>
            </p>
            <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: '#475569', marginBottom: 4 }}>
              Quantity to Discharge *
            </label>
            <input
              required
              type="number"
              min="1"
              max={Math.max(
                Number(dispatchingReceipt.received_quantity || 0) - Number(dispatchingReceipt.dispatched_quantity || 0),
                1,
              )}
              value={dispatchQty}
              onChange={(e) => setDispatchQty(e.target.value)}
              style={fieldStyle}
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 16 }}>
              <button
                type="button"
                onClick={() => setDispatchingReceipt(null)}
                style={{ padding: '8px 14px', borderRadius: 7, border: '1px solid #CBD5E1', background: '#fff', fontWeight: 600, cursor: 'pointer' }}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={dispatchSaving}
                style={{ padding: '8px 16px', borderRadius: 7, border: 'none', background: '#C2410C', color: '#fff', fontWeight: 600, cursor: 'pointer' }}
              >
                {dispatchSaving ? 'Saving...' : 'Confirm Discharge'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Add Incoming Modal */}
      {incomingReceipt && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 23, 42, 0.45)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 16,
            zIndex: 90,
          }}
        >
          <form
            onSubmit={handleAddIncoming}
            style={{
              width: 'min(440px, 100%)',
              background: '#fff',
              borderRadius: 12,
              padding: 20,
              border: '1px solid #CBD5E1',
            }}
          >
            <h3 style={{ margin: '0 0 6px', fontSize: 16, color: '#0F172A' }}>
              Add Incoming Stock — {incomingReceipt.part_name}
            </h3>
            <p style={{ margin: '0 0 14px', fontSize: 12.5, color: '#64748B' }}>
              Challan: {incomingReceipt.challan_number} · Current received: {incomingReceipt.received_quantity}
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div>
                <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: '#475569', marginBottom: 4 }}>
                  Additional Quantity *
                </label>
                <input
                  required
                  type="number"
                  min="1"
                  value={incomingQty}
                  onChange={(e) => setIncomingQty(e.target.value)}
                  style={fieldStyle}
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: '#475569', marginBottom: 4 }}>
                  Vehicle / Transport
                </label>
                <input
                  value={incomingVehicle}
                  onChange={(e) => setIncomingVehicle(e.target.value)}
                  style={fieldStyle}
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: '#475569', marginBottom: 4 }}>
                  Notes
                </label>
                <input
                  value={incomingNotes}
                  onChange={(e) => setIncomingNotes(e.target.value)}
                  style={fieldStyle}
                />
              </div>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 16 }}>
              <button
                type="button"
                onClick={() => setIncomingReceipt(null)}
                style={{ padding: '8px 14px', borderRadius: 7, border: '1px solid #CBD5E1', background: '#fff', fontWeight: 600, cursor: 'pointer' }}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={incomingSaving}
                style={{ padding: '8px 16px', borderRadius: 7, border: 'none', background: '#1D4ED8', color: '#fff', fontWeight: 600, cursor: 'pointer' }}
              >
                {incomingSaving ? 'Saving...' : 'Add Stock'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* History Modal */}
      {detailsReceipt && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 23, 42, 0.45)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 16,
            zIndex: 90,
          }}
        >
          <div
            style={{
              width: 'min(620px, 100%)',
              maxHeight: '85vh',
              overflowY: 'auto',
              background: '#fff',
              borderRadius: 12,
              padding: 20,
              border: '1px solid #CBD5E1',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <h3 style={{ margin: 0, fontSize: 16, color: '#0F172A' }}>
                {detailsReceipt.company_name} · {detailsReceipt.part_name} ({detailsReceipt.challan_number})
              </h3>
              <button
                type="button"
                onClick={() => setDetailsReceipt(null)}
                style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#64748B' }}
              >
                <X size={18} />
              </button>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10, marginBottom: 16 }}>
              <div style={{ background: '#EFF6FF', padding: 10, borderRadius: 8 }}>
                <div style={{ fontSize: 11.5, color: '#475569' }}>Total Received</div>
                <div style={{ fontSize: 18, fontWeight: 700, color: '#1D4ED8' }}>{detailsReceipt.received_quantity}</div>
              </div>
              <div style={{ background: '#F0FDF4', padding: 10, borderRadius: 8 }}>
                <div style={{ fontSize: 11.5, color: '#475569' }}>In Inventory</div>
                <div style={{ fontSize: 18, fontWeight: 700, color: '#15803D' }}>
                  {Math.max(Number(detailsReceipt.received_quantity || 0) - Number(detailsReceipt.dispatched_quantity || 0), 0)}
                </div>
              </div>
              <div style={{ background: '#FFF7ED', padding: 10, borderRadius: 8 }}>
                <div style={{ fontSize: 11.5, color: '#475569' }}>Discharged</div>
                <div style={{ fontSize: 18, fontWeight: 700, color: '#C2410C' }}>{detailsReceipt.dispatched_quantity}</div>
              </div>
            </div>

            <h4 style={{ margin: '0 0 8px', fontSize: 13.5, color: '#0F172A' }}>Incoming History</h4>
            <div style={{ fontSize: 12.5, color: '#475569', marginBottom: 14 }}>
              {(detailsReceipt.incoming_history || []).length === 0 ? (
                <div style={{ padding: '4px 0' }}>
                  Initial receipt: <strong>+{detailsReceipt.received_quantity}</strong> · Received by:{' '}
                  <strong>{detailsReceipt.received_by_name || 'System'}</strong> ·{' '}
                  {detailsReceipt.created_at ? new Date(detailsReceipt.created_at).toLocaleString() : '—'}
                </div>
              ) : (
                detailsReceipt.incoming_history.map((h, idx) => (
                  <div key={h.id || idx} style={{ padding: '5px 0', borderBottom: '1px solid #F1F5F9' }}>
                    <strong>+{h.quantity}</strong> · Received by:{' '}
                    <strong>{h.received_by || 'System'}</strong> · {h.vehicle_number || '—'} ·{' '}
                    {new Date(h.created_at).toLocaleString()}
                  </div>
                ))
              )}
            </div>

            <h4 style={{ margin: '0 0 8px', fontSize: 13.5, color: '#0F172A' }}>Discharge History</h4>
            <div style={{ fontSize: 12.5, color: '#475569' }}>
              {(detailsReceipt.dispatch_history || []).length === 0 ? (
                <div>No parts discharged yet.</div>
              ) : (
                detailsReceipt.dispatch_history.map((d, idx) => (
                  <div key={d.id || idx} style={{ padding: '5px 0', borderBottom: '1px solid #F1F5F9' }}>
                    <strong style={{ color: '#C2410C' }}>-{d.quantity}</strong> · Discharged by:{' '}
                    <strong>{d.dispatched_by || d.dispatched_by_name || 'System'}</strong> ·{' '}
                    {new Date(d.created_at).toLocaleString()}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Print Challan Modal */}
      {challanReceipt && (
        <DeliveryChallanModal receipt={challanReceipt} onClose={() => setChallanReceipt(null)} />
      )}
    </>
  );
}
