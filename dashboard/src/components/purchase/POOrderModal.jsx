import React, { useEffect, useState } from 'react';
import { CheckCircle2, ExternalLink, GripVertical, Trash2, Upload, X } from 'lucide-react';
import api from '../../api/axios';
import { createDrawing, getDrawings } from '../../api/parts';
import {
  createPOClient,
  createPOItem,
  createPOPhase,
  createPOVendor,
  deletePOItem,
  getPOClients,
  getPOPhases,
  getPOVendors,
  updatePOItem,
} from '../../api/purchase';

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

export default function POOrderModal({
  isOpen,
  onClose,
  onSaved,
  onError,
  editingItem = null,
  inline = false,
  headerExtra = null,
  clients: propClients,
  vendors: propVendors,
  phases: propPhases,
  usersList: propUsers,
  onVendorCreated,
}) {
  const [clients, setClients] = useState(propClients || []);
  const [vendors, setVendors] = useState(propVendors || []);
  const [phases, setPhases] = useState(propPhases || []);
  const [usersList, setUsersList] = useState(propUsers || []);
  const [saving, setSaving] = useState(false);

  const [orderForm, setOrderForm] = useState({
    po_number: '',
    line_number: '',
    client: '',
    new_client_name: '',
    is_urgent: false,
    drawing_number: '',
    item_name: '',
    ordered_qty: 10,
    received_qty: 0,
    phase_completed_qty: 0,
    delivery_date: '',
    requires_painting: false,
    current_phase: '',
    phase_deadline: '',
    is_outsourced: false,
    vendor: '',
    new_vendor_name: '',
    responsible_person: '',
    tally_voucher_no: '',
    notes: '',
  });
  const [orderRouteSteps, setOrderRouteSteps] = useState([]);
  const [dragRouteIdx, setDragRouteIdx] = useState(null);
  const [dragVendorChip, setDragVendorChip] = useState(null);
  const [addingVendorStepIdx, setAddingVendorStepIdx] = useState(null);
  const [newRouteVendorName, setNewRouteVendorName] = useState('');
  const [dbDrawings, setDbDrawings] = useState([]);
  const [showDrawingDropdown, setShowDrawingDropdown] = useState(false);
  const [drawingFile, setDrawingFile] = useState(null);

  useEffect(() => {
    if (propClients) setClients(propClients);
  }, [propClients]);
  useEffect(() => {
    if (propVendors) setVendors(propVendors);
  }, [propVendors]);
  useEffect(() => {
    if (!propPhases) return;
    setPhases(propPhases);
    if (!editingItem && isOpen) {
      const nonTerminal = propPhases.filter(
        (p) => !p.is_terminal && p.slug !== 'ready-for-delivery' && !p.name.toLowerCase().includes('ready for delivery')
      );
      setOrderRouteSteps((prev) => {
        const prevMap = new Map(prev.map((s) => [s.phase, s]));
        return nonTerminal.map((p) => {
          const old = prevMap.get(p.id);
          return old
            ? {
                ...old,
                name: p.name,
                lead_days: p.default_lead_days ?? old.lead_days ?? 3,
                responsible_person: old.responsible_person || p.default_responsible_person || '',
              }
            : {
                phase: p.id,
                name: p.name,
                lead_days: p.default_lead_days ?? 3,
                selected: p.slug !== 'painting' && !p.name.toLowerCase().includes('paint'),
                vendors: [],
                responsible_person: p.default_responsible_person || '',
              };
        });
      });
    }
  }, [propPhases]);
  useEffect(() => {
    if (propUsers) setUsersList(propUsers);
  }, [propUsers]);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    const ensureData = async () => {
      let cList = propClients;
      let vList = propVendors;
      let pList = propPhases;
      let uList = propUsers;
      if (!cList || !vList || !pList || !uList) {
        const [cliRes, venRes, phRes, usrRes] = await Promise.all([
          cList ? Promise.resolve({ data: cList }) : getPOClients().catch(() => ({ data: [] })),
          vList ? Promise.resolve({ data: vList }) : getPOVendors().catch(() => ({ data: [] })),
          pList ? Promise.resolve({ data: pList }) : getPOPhases().catch(() => ({ data: [] })),
          uList ? Promise.resolve({ data: uList }) : api.get('/api/users/').catch(() => ({ data: [] })),
        ]);
        if (cancelled) return;
        cList = Array.isArray(cliRes.data) ? cliRes.data : [];
        vList = Array.isArray(venRes.data) ? venRes.data : [];
        pList = Array.isArray(phRes.data) ? phRes.data : [];
        const rawU = Array.isArray(usrRes.data) ? usrRes.data : usrRes.data?.results || [];
        uList = rawU.filter((u) => u.is_active !== false);
        setClients(cList);
        setVendors(vList);
        setPhases(pList);
        setUsersList(uList);
      }

      getDrawings()
        .then((drwRes) => {
          if (cancelled) return;
          const rawDrw = Array.isArray(drwRes.data) ? drwRes.data : drwRes.data?.results || [];
          setDbDrawings(rawDrw);
        })
        .catch(() => {
          if (!cancelled) setDbDrawings([]);
        });

      const nonTerminal = (pList || []).filter(
        (p) => !p.is_terminal && p.slug !== 'ready-for-delivery' && !p.name.toLowerCase().includes('ready for delivery')
      );
      setAddingVendorStepIdx(null);
      setNewRouteVendorName('');
      setDrawingFile(null);
      setShowDrawingDropdown(false);

      if (editingItem) {
        setOrderForm({
          po_number: editingItem.po_number || '',
          line_number: editingItem.line_number || '',
          client: editingItem.client ? String(editingItem.client) : '',
          new_client_name: '',
          is_urgent: Boolean(editingItem.is_urgent),
          drawing_number: editingItem.drawing_number || '',
          item_name: editingItem.item_name || '',
          ordered_qty: editingItem.ordered_qty || 1,
          received_qty: editingItem.received_qty || 0,
          phase_completed_qty: editingItem.phase_completed_qty || 0,
          delivery_date: editingItem.delivery_date || '',
          requires_painting: Boolean(editingItem.requires_painting),
          current_phase: editingItem.current_phase ? String(editingItem.current_phase) : '',
          phase_deadline: editingItem.phase_deadline || '',
          is_outsourced: Boolean(editingItem.is_outsourced),
          vendor: editingItem.vendor ? String(editingItem.vendor) : '',
          new_vendor_name: '',
          responsible_person: editingItem.responsible_person || '',
          tally_voucher_no: editingItem.tally_voucher_no || '',
          notes: editingItem.notes || '',
        });
        const routesByPhase = new Map();
        for (const r of (editingItem.phase_routes || [])) {
          if (!routesByPhase.has(r.phase)) {
            routesByPhase.set(r.phase, []);
          }
          routesByPhase.get(r.phase).push(r);
        }
        const hasRoutes = routesByPhase.size > 0;
        const orderedPhases = hasRoutes
          ? [
              ...Array.from(routesByPhase.keys())
                .map((pid) => nonTerminal.find((p) => p.id === pid))
                .filter(Boolean),
              ...nonTerminal.filter((p) => !routesByPhase.has(p.id)),
            ]
          : nonTerminal;
        setOrderRouteSteps(
          orderedPhases.map((p) => {
            const savedList = routesByPhase.get(p.id) || [];
            const firstSaved = savedList[0];
            const savedVendors = [];
            for (const r of savedList) {
              const ids = r?.vendors?.length
                ? r.vendors.map(String)
                : r?.vendor
                  ? [String(r.vendor)]
                  : [];
              for (const id of ids) {
                if (!savedVendors.includes(id)) savedVendors.push(id);
              }
            }
            return {
              phase: p.id,
              name: p.name,
              lead_days: firstSaved?.lead_days ?? p.default_lead_days ?? 3,
              selected: hasRoutes ? savedList.length > 0 : p.id === editingItem.current_phase,
              vendors: savedVendors,
              responsible_person: firstSaved?.responsible_person ?? p.default_responsible_person ?? '',
            };
          })
        );
      } else {
        const defaultDate = new Date();
        defaultDate.setDate(defaultDate.getDate() + 30);
        setOrderForm({
          po_number: '',
          line_number: '',
          client: cList[0]?.id ? String(cList[0].id) : '__new__',
          new_client_name: '',
          is_urgent: false,
          drawing_number: '',
          item_name: '',
          ordered_qty: 10,
          received_qty: 0,
          phase_completed_qty: 0,
          delivery_date: defaultDate.toISOString().slice(0, 10),
          requires_painting: false,
          current_phase: pList[0]?.id ? String(pList[0].id) : '',
          phase_deadline: '',
          is_outsourced: pList[0]?.default_is_outsourced || false,
          vendor: '',
          new_vendor_name: '',
          responsible_person: '',
          tally_voucher_no: '',
          notes: '',
        });
        setOrderRouteSteps(
          nonTerminal.map((p) => ({
            phase: p.id,
            name: p.name,
            lead_days: p.default_lead_days ?? 3,
            selected: p.slug !== 'painting' && !p.name.toLowerCase().includes('paint'),
            vendors: [],
            responsible_person: p.default_responsible_person || '',
          }))
        );
      }
    };
    ensureData();
    return () => {
      cancelled = true;
    };
  }, [isOpen, editingItem]);

  if (!isOpen) return null;

  const handleSaveOrder = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      let clientId = orderForm.client;
      if (clientId === '__new__' || (!clientId && orderForm.new_client_name.trim())) {
        const res = await createPOClient({ name: orderForm.new_client_name.trim() });
        clientId = res.data.id;
        setClients((prev) => [...prev.filter((c) => c.id !== res.data.id), res.data].sort((a, b) => a.name.localeCompare(b.name)));
      }

      const selectedRoute = orderRouteSteps
        .filter((s) => s.selected)
        .map((s) => {
          const vendorIds = (s.vendors || []).map(Number).filter(Boolean);
          return {
            phase: s.phase,
            vendor: vendorIds[0] || null,
            vendors: vendorIds,
            lead_days: s.lead_days !== '' && s.lead_days !== null && s.lead_days !== undefined ? Number(s.lead_days) : null,
            responsible_person: (s.responsible_person || '').trim(),
          };
        });

      if (!editingItem && selectedRoute.length === 0) {
        onError?.('Please select at least one phase for this PO item.');
        setSaving(false);
        return;
      }

      // If user attached a new drawing file and it's not already in DrawingDocument, upload it to Drawing Management
      if (drawingFile && orderForm.drawing_number.trim()) {
        const drwNo = orderForm.drawing_number.trim();
        const existingDrw = dbDrawings.find((d) => (d.drawing_number || '').toLowerCase() === drwNo.toLowerCase());
        if (!existingDrw) {
          const fd = new FormData();
          fd.append('drawing_number', drwNo);
          fd.append('title', orderForm.item_name.trim() || drwNo);
          fd.append('description', `Uploaded from PO ${orderForm.po_number.trim()}`);
          fd.append('doc_type', 'customer');
          fd.append('current_revision', 'Rev A');
          fd.append('revision_code', 'Rev A');
          fd.append('change_type', 'initial');
          fd.append('change_notes', 'Uploaded during PO creation');
          fd.append('file', drawingFile);
          const drwRes = await createDrawing(fd);
          if (drwRes?.data) {
            setDbDrawings((prev) => [drwRes.data, ...prev]);
          }
          setDrawingFile(null);
        }
      }

      if (editingItem) {
        let vendorId = orderForm.vendor || null;
        if (vendorId === '__new__' && orderForm.new_vendor_name.trim()) {
          const res = await createPOVendor({ name: orderForm.new_vendor_name.trim() });
          vendorId = res.data.id;
        } else if (vendorId === '__new__') {
          vendorId = null;
        }

        const payload = {
          po_number: orderForm.po_number.trim(),
          line_number: orderForm.line_number.trim(),
          client: Number(clientId),
          is_urgent: Boolean(orderForm.is_urgent),
          drawing_number: orderForm.drawing_number.trim(),
          item_name: orderForm.item_name.trim(),
          ordered_qty: Number(orderForm.ordered_qty) || 1,
          received_qty: Number(orderForm.received_qty) || 0,
          phase_completed_qty: Number(orderForm.phase_completed_qty) || 0,
          delivery_date: orderForm.delivery_date,
          requires_painting: Boolean(orderForm.requires_painting),
          current_phase: Number(orderForm.current_phase),
          ...(orderForm.phase_deadline ? { phase_deadline: orderForm.phase_deadline } : {}),
          is_outsourced: Boolean(orderForm.is_outsourced),
          vendor: vendorId ? Number(vendorId) : null,
          responsible_person: orderForm.responsible_person.trim(),
          tally_voucher_no: orderForm.tally_voucher_no.trim(),
          notes: orderForm.notes.trim(),
          ...(selectedRoute.length > 0 ? { route_steps: selectedRoute } : {}),
        };
        await updatePOItem(editingItem.id, payload);
        onSaved?.(`Updated PO ${payload.po_number}.`);
      } else {
        const payload = {
          po_number: orderForm.po_number.trim(),
          line_number: orderForm.line_number.trim(),
          client: Number(clientId),
          is_urgent: Boolean(orderForm.is_urgent),
          drawing_number: orderForm.drawing_number.trim(),
          item_name: orderForm.item_name.trim(),
          ordered_qty: Number(orderForm.ordered_qty) || 1,
          delivery_date: orderForm.delivery_date,
          tally_voucher_no: orderForm.tally_voucher_no.trim(),
          notes: orderForm.notes.trim(),
          route_steps: selectedRoute,
        };
        await createPOItem(payload);
        onSaved?.(`Added PO ${payload.po_number} to PO Manager.`);
        if (inline) {
          const defaultDate = new Date();
          defaultDate.setDate(defaultDate.getDate() + 30);
          const nonTerminal = phases.filter(
            (p) => !p.is_terminal && p.slug !== 'ready-for-delivery' && !p.name.toLowerCase().includes('ready for delivery')
          );
          setOrderForm({
            po_number: '',
            line_number: '',
            client: '',
            new_client_name: '',
            is_urgent: false,
            drawing_number: '',
            item_name: '',
            ordered_qty: '',
            received_qty: 0,
            phase_completed_qty: 0,
            delivery_date: defaultDate.toISOString().slice(0, 10),
            requires_painting: false,
            current_phase: '',
            phase_deadline: '',
            is_outsourced: false,
            vendor: '',
            new_vendor_name: '',
            responsible_person: '',
            tally_voucher_no: '',
            notes: '',
          });
          setDrawingFile(null);
          setShowDrawingDropdown(false);
          setAddingVendorStepIdx(null);
          setNewRouteVendorName('');
          setOrderRouteSteps(
            nonTerminal.map((p) => ({
              phase: p.id,
              name: p.name,
              lead_days: p.default_lead_days ?? 3,
              selected: p.slug !== 'painting' && !p.name.toLowerCase().includes('paint'),
              vendors: [],
              responsible_person: p.default_responsible_person || '',
            }))
          );
        }
      }
      if (!inline) {
        onClose?.();
      }
    } catch (err) {
      onError?.(err?.response?.data?.error || 'Could not save PO item.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteOrder = async () => {
    if (!editingItem) return;
    if (!window.confirm(`Delete PO ${editingItem.po_number} (${editingItem.drawing_number})? This cannot be undone.`)) return;
    try {
      await deletePOItem(editingItem.id);
      onSaved?.(`Deleted PO ${editingItem.po_number} (${editingItem.drawing_number}).`);
      onClose();
    } catch (err) {
      onError?.(err?.response?.data?.error || 'Could not delete PO item.');
    }
  };

  const cardBody = (
    <>
      <datalist id="po-modal-company-users">
        {usersList.map((u) => (
          <option key={u.id} value={u.username}>
            {u.first_name || u.last_name ? `${u.first_name} ${u.last_name}`.trim() : u.username}
          </option>
        ))}
      </datalist>
      <div
        style={
          inline
            ? { background: '#fff', borderRadius: 16, border: '1px solid #E2E8F0', width: '100%', boxShadow: '0 4px 16px rgba(15,23,42,0.05)' }
            : { background: '#fff', borderRadius: 14, maxWidth: 660, width: '100%', maxHeight: '90vh', overflow: 'hidden', display: 'flex', flexDirection: 'column', boxShadow: '0 20px 45px rgba(15,23,42,0.2)' }
        }
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '18px 24px 12px', borderBottom: '1px solid #F1F5F9', flexShrink: 0 }}>
          <h3 style={{ margin: 0, fontSize: 17, fontWeight: 700 }}>{editingItem ? `Edit PO ${editingItem.po_number}` : 'New Purchase Order Item'}</h3>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {headerExtra}
            {!inline && (
              <button type="button" onClick={onClose} style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 4 }}><X size={18} /></button>
            )}
          </div>
        </div>
        <form onSubmit={handleSaveOrder} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, ...(inline ? {} : { overflowY: 'auto' }), padding: '16px 24px 22px' }}>
          <div>
            <label style={{ fontSize: 12, fontWeight: 600 }}>P.O. No. *</label>
            <input type="text" required value={orderForm.po_number} onChange={(e) => setOrderForm({ ...orderForm, po_number: e.target.value })} style={inputStyle} />
          </div>
          <div>
            <label style={{ fontSize: 12, fontWeight: 600 }}>Line No.</label>
            <input type="text" value={orderForm.line_number} onChange={(e) => setOrderForm({ ...orderForm, line_number: e.target.value })} style={inputStyle} />
          </div>
          <div>
            <label style={{ fontSize: 12, fontWeight: 600 }}>Client / Party *</label>
            <select required value={orderForm.client} onChange={(e) => setOrderForm({ ...orderForm, client: e.target.value })} style={inputStyle}>
              <option value="">Select client...</option>
              {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              <option value="__new__">+ Add New Client</option>
            </select>
            {orderForm.client === '__new__' && (
              <input type="text" required placeholder="Enter new client name" value={orderForm.new_client_name} onChange={(e) => setOrderForm({ ...orderForm, new_client_name: e.target.value })} style={{ ...inputStyle, marginTop: 6 }} />
            )}
          </div>
          <div>
            <label style={{ fontSize: 12, fontWeight: 600 }}>Delivery Date *</label>
            <input type="date" required value={orderForm.delivery_date} onChange={(e) => setOrderForm({ ...orderForm, delivery_date: e.target.value })} style={inputStyle} />
          </div>
          <div>
            <label style={{ fontSize: 12, fontWeight: 600 }}>Diagram / Drawing No. *</label>
            {(() => {
              const q = (orderForm.drawing_number || '').trim().toLowerCase();
              const combined = dbDrawings.map((d) => ({
                key: `drw-${d.id}`,
                drawing_number: d.drawing_number,
                label: d.title || d.part_name || '',
                revision: d.current_revision || 'Rev A',
                file_url: d.latest_version?.file_url || null,
                source: 'Drawing Management',
              }));
              const matches = q
                ? combined.filter(
                    (c) =>
                      (c.drawing_number || '').toLowerCase().includes(q) ||
                      (c.label || '').toLowerCase().includes(q)
                  )
                : combined;
              const exactMatch = combined.find((c) => (c.drawing_number || '').toLowerCase() === q);

              return (
                <>
                  <div style={{ position: 'relative' }}>
                    <input
                      type="text"
                      required
                      value={orderForm.drawing_number}
                      onFocus={() => setShowDrawingDropdown(true)}
                      onBlur={() => setTimeout(() => setShowDrawingDropdown(false), 180)}
                      onChange={(e) => {
                        setOrderForm({ ...orderForm, drawing_number: e.target.value });
                        setShowDrawingDropdown(true);
                      }}
                      placeholder="Search or enter drawing no."
                      style={inputStyle}
                    />
                    {showDrawingDropdown && matches.length > 0 && (
                      <div
                        style={{
                          position: 'absolute',
                          left: 0,
                          right: 0,
                          top: '100%',
                          marginTop: 4,
                          maxHeight: 190,
                          overflowY: 'auto',
                          background: '#fff',
                          border: '1px solid #CBD5E1',
                          borderRadius: 8,
                          boxShadow: '0 10px 25px rgba(15,23,42,0.12)',
                          zIndex: 50,
                        }}
                      >
                        {matches.slice(0, 12).map((m) => (
                          <button
                            key={m.key}
                            type="button"
                            onMouseDown={(e) => {
                              e.preventDefault();
                              setOrderForm((prev) => ({
                                ...prev,
                                drawing_number: m.drawing_number,
                                item_name: prev.item_name.trim() ? prev.item_name : (m.label || prev.item_name),
                              }));
                              setDrawingFile(null);
                              setShowDrawingDropdown(false);
                            }}
                            style={{
                              width: '100%',
                              textAlign: 'left',
                              padding: '8px 10px',
                              border: 'none',
                              borderBottom: '1px solid #F1F5F9',
                              background: '#fff',
                              cursor: 'pointer',
                              display: 'flex',
                              justifyContent: 'space-between',
                              alignItems: 'center',
                              gap: 8,
                              fontSize: 12.5,
                            }}
                          >
                            <div>
                              <strong style={{ color: '#0F172A' }}>{m.drawing_number}</strong>
                              {m.label && <span style={{ color: '#64748B', marginLeft: 6 }}>{m.label}</span>}
                            </div>
                            <span style={{ fontSize: 10.5, fontWeight: 700, padding: '2px 6px', borderRadius: 99, background: '#EFF6FF', color: '#1D4ED8', flexShrink: 0 }}>
                              {m.revision}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {exactMatch ? (
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, marginTop: 5, fontSize: 11.5, color: '#15803D', fontWeight: 600 }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                        <CheckCircle2 size={13} /> Found in {exactMatch.source} ({exactMatch.revision})
                      </span>
                      {exactMatch.file_url && (
                        <a
                          href={exactMatch.file_url}
                          target="_blank"
                          rel="noreferrer"
                          style={{ display: 'inline-flex', alignItems: 'center', gap: 3, color: '#2563EB', textDecoration: 'none' }}
                        >
                          View <ExternalLink size={11} />
                        </a>
                      )}
                    </div>
                  ) : (
                    <div style={{ marginTop: 5, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <label
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 5,
                          padding: '3px 9px',
                          borderRadius: 6,
                          border: '1px dashed #94A3B8',
                          background: '#F8FAFC',
                          color: '#334155',
                          fontSize: 11.5,
                          fontWeight: 600,
                          cursor: 'pointer',
                        }}
                      >
                        <Upload size={12} />
                        {drawingFile ? drawingFile.name : 'Upload Drawing (Optional)'}
                        <input
                          type="file"
                          accept=".pdf,.png,.jpg,.jpeg,.dwg,.dxf"
                          style={{ display: 'none' }}
                          onChange={(e) => setDrawingFile(e.target.files?.[0] || null)}
                        />
                      </label>
                      {drawingFile && (
                        <button
                          type="button"
                          onClick={() => setDrawingFile(null)}
                          style={{ border: 'none', background: 'none', color: '#DC2626', fontSize: 11, fontWeight: 700, cursor: 'pointer', padding: 0 }}
                        >
                          Remove
                        </button>
                      )}
                    </div>
                  )}
                </>
              );
            })()}
          </div>
          <div>
            <label style={{ fontSize: 12, fontWeight: 600 }}>Item Name *</label>
            <input type="text" required value={orderForm.item_name} onChange={(e) => setOrderForm({ ...orderForm, item_name: e.target.value })} style={inputStyle} />
          </div>
          <div>
            <label style={{ fontSize: 12, fontWeight: 600 }}>Ordered Qty *</label>
            <input type="number" min="1" required value={orderForm.ordered_qty} onChange={(e) => setOrderForm({ ...orderForm, ordered_qty: e.target.value })} style={inputStyle} />
          </div>
          <div>
            <label style={{ fontSize: 12, fontWeight: 600 }}>Tally / Challan Ref</label>
            <input type="text" value={orderForm.tally_voucher_no} onChange={(e) => setOrderForm({ ...orderForm, tally_voucher_no: e.target.value })} style={inputStyle} />
          </div>

          {editingItem && (
            <>
              <div>
                <label style={{ fontSize: 12, fontWeight: 600 }}>Total Qty Ready (Dispatch)</label>
                <input type="number" min="0" value={orderForm.received_qty} onChange={(e) => setOrderForm({ ...orderForm, received_qty: e.target.value })} style={inputStyle} />
              </div>
              <div>
                <label style={{ fontSize: 12, fontWeight: 600 }}>Phase Completed Qty</label>
                <input type="number" min="0" value={orderForm.phase_completed_qty} onChange={(e) => setOrderForm({ ...orderForm, phase_completed_qty: e.target.value })} style={inputStyle} />
              </div>
              <div>
                <label style={{ fontSize: 12, fontWeight: 600 }}>Current Phase *</label>
                <select value={orderForm.current_phase} onChange={(e) => setOrderForm({ ...orderForm, current_phase: e.target.value })} style={inputStyle}>
                  {phases.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </div>
              <div>
                <label style={{ fontSize: 12, fontWeight: 600 }}>Phase Deadline (Auto if blank)</label>
                <input type="date" value={orderForm.phase_deadline} onChange={(e) => setOrderForm({ ...orderForm, phase_deadline: e.target.value })} style={inputStyle} />
              </div>
              <div>
                <label style={{ fontSize: 12, fontWeight: 600 }}>Responsible Person</label>
                <input type="text" list="po-modal-company-users" value={orderForm.responsible_person} onChange={(e) => setOrderForm({ ...orderForm, responsible_person: e.target.value })} placeholder="e.g. Satish, Vaibhav" style={inputStyle} />
              </div>
              <div>
                <label style={{ fontSize: 12, fontWeight: 600 }}>3rd-Party Vendor (if Outsourced)</label>
                <select value={orderForm.vendor} onChange={(e) => setOrderForm({ ...orderForm, vendor: e.target.value, is_outsourced: Boolean(e.target.value) })} style={inputStyle}>
                  <option value="">In-House (No Vendor)</option>
                  {vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
                  <option value="__new__">+ Add New Vendor</option>
                </select>
                {orderForm.vendor === '__new__' && (
                  <input type="text" placeholder="Enter vendor name" value={orderForm.new_vendor_name} onChange={(e) => setOrderForm({ ...orderForm, new_vendor_name: e.target.value })} style={{ ...inputStyle, marginTop: 6 }} />
                )}
              </div>
            </>
          )}

          <div style={{ gridColumn: '1 / -1', border: '1px solid #E2E8F0', borderRadius: 10, padding: '12px 14px', background: '#F8FAFC' }}>
            <div style={{ fontSize: 12.5, fontWeight: 700, color: '#0F172A', marginBottom: 4 }}>
              Phases Route (Before Ready for Delivery)
            </div>
            <div style={{ fontSize: 11.5, color: '#64748B', marginBottom: 10 }}>
              Select the phases this part goes through, drag to reorder, choose In-House or a 3rd-party vendor, and assign the responsible person.
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {orderRouteSteps.map((step, idx) => (
                <div
                  key={step.phase}
                  draggable
                  onDragStart={() => setDragRouteIdx(idx)}
                  onDragOver={(e) => {
                    e.preventDefault();
                    if (dragRouteIdx === null || dragRouteIdx === idx) return;
                    const next = [...orderRouteSteps];
                    const [moved] = next.splice(dragRouteIdx, 1);
                    next.splice(idx, 0, moved);
                    setDragRouteIdx(idx);
                    setOrderRouteSteps(next);
                  }}
                  onDragEnd={() => setDragRouteIdx(null)}
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '20px 1.1fr 78px 1fr 1fr',
                    gap: 8,
                    alignItems: 'center',
                    padding: '6px 8px',
                    borderRadius: 8,
                    background: dragRouteIdx === idx ? '#EFF6FF' : step.selected ? '#fff' : 'transparent',
                    border: dragRouteIdx === idx ? '1px dashed #2563EB' : step.selected ? '1px solid #E2E8F0' : '1px solid transparent',
                    opacity: step.selected ? 1 : 0.6,
                    cursor: 'grab',
                  }}
                >
                  <span title="Drag to reorder" style={{ display: 'inline-flex', alignItems: 'center', color: '#94A3B8', cursor: 'grab' }}>
                    <GripVertical size={15} />
                  </span>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: 12.5, fontWeight: 600, color: '#0F172A', cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={step.selected}
                      onChange={(e) => {
                        const next = [...orderRouteSteps];
                        next[idx] = { ...next[idx], selected: e.target.checked };
                        setOrderRouteSteps(next);
                      }}
                    />
                    {step.name}
                  </label>
                  <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                    <input
                      type="number"
                      min="0"
                      disabled={!step.selected}
                      value={step.lead_days}
                      onChange={(e) => {
                        const next = [...orderRouteSteps];
                        next[idx] = { ...next[idx], lead_days: e.target.value };
                        setOrderRouteSteps(next);
                      }}
                      title="Phase days"
                      style={{ ...inputStyle, padding: '6px 22px 6px 8px', fontSize: 12 }}
                    />
                    <span style={{ position: 'absolute', right: 8, fontSize: 11, color: '#64748B', pointerEvents: 'none' }}>d</span>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                    <select
                      disabled={!step.selected}
                      value=""
                      onChange={(e) => {
                        const val = e.target.value;
                        if (!val) return;
                        if (val === '__inhouse__') {
                          const next = [...orderRouteSteps];
                          next[idx] = { ...next[idx], vendors: [] };
                          setOrderRouteSteps(next);
                          return;
                        }
                        if (val === '__new__') {
                          setAddingVendorStepIdx(idx);
                          setNewRouteVendorName('');
                          return;
                        }
                        const next = [...orderRouteSteps];
                        const cur = next[idx].vendors || [];
                        if (!cur.includes(val)) {
                          next[idx] = { ...next[idx], vendors: [...cur, val] };
                          setOrderRouteSteps(next);
                        }
                      }}
                      style={{ ...inputStyle, padding: '6px 8px', fontSize: 12 }}
                    >
                      <option value="">
                        {(step.vendors || []).length === 0 ? 'In-House' : '+ Add another vendor...'}
                      </option>
                      {(step.vendors || []).length > 0 && (
                        <option value="__inhouse__">In-House (Clear vendors)</option>
                      )}
                      {vendors
                        .filter((v) => !(step.vendors || []).includes(String(v.id)))
                        .map((v) => (
                          <option key={v.id} value={String(v.id)}>{v.name}</option>
                        ))}
                      <option value="__new__">+ Add New Vendor</option>
                    </select>
                    {addingVendorStepIdx === idx && (
                      <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                        <input
                          type="text"
                          value={newRouteVendorName}
                          onChange={(e) => setNewRouteVendorName(e.target.value)}
                          placeholder="New vendor name"
                          autoFocus
                          style={{ ...inputStyle, padding: '4px 7px', fontSize: 11.5 }}
                        />
                        <button
                          type="button"
                          onClick={async () => {
                            const name = newRouteVendorName.trim();
                            if (!name) return;
                            try {
                              const res = await createPOVendor({ name });
                              const created = res.data;
                              setVendors((prev) => [...prev.filter((v) => v.id !== created.id), created].sort((a, b) => a.name.localeCompare(b.name)));
                              onVendorCreated?.(created);
                              const next = [...orderRouteSteps];
                              const cur = next[idx].vendors || [];
                              const cid = String(created.id);
                              if (!cur.includes(cid)) {
                                next[idx] = { ...next[idx], vendors: [...cur, cid] };
                                setOrderRouteSteps(next);
                              }
                              setAddingVendorStepIdx(null);
                              setNewRouteVendorName('');
                            } catch (err) {
                              onError?.(err?.response?.data?.name?.[0] || 'Could not add vendor.');
                            }
                          }}
                          style={{ padding: '4px 8px', borderRadius: 6, border: 'none', background: '#2563EB', color: '#fff', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}
                        >
                          Add
                        </button>
                        <button
                          type="button"
                          onClick={() => { setAddingVendorStepIdx(null); setNewRouteVendorName(''); }}
                          style={{ padding: '4px 7px', borderRadius: 6, border: '1px solid #CBD5E1', background: '#fff', fontSize: 11, cursor: 'pointer' }}
                        >
                          ×
                        </button>
                      </div>
                    )}
                    {(step.vendors || []).length > 0 && (() => {
                      const selectedPhaseNum = orderRouteSteps.slice(0, idx + 1).filter((s) => s.selected).length;
                      const isMultiVendor = (step.vendors || []).length > 1;
                      return (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                          {(step.vendors || []).map((vid, vIdx) => {
                            const vObj = vendors.find((v) => String(v.id) === String(vid));
                            const subLabel = isMultiVendor && step.selected ? `${selectedPhaseNum}.${vIdx + 1}` : null;
                            const isDraggingThis = dragVendorChip?.stepIdx === idx && dragVendorChip?.vendorIdx === vIdx;
                            return (
                              <span
                                key={vid}
                                draggable={step.selected}
                                onDragStart={(e) => {
                                  e.stopPropagation();
                                  setDragVendorChip({ stepIdx: idx, vendorIdx: vIdx });
                                }}
                                onDragOver={(e) => {
                                  if (dragVendorChip && dragVendorChip.stepIdx === idx) {
                                    e.preventDefault();
                                    e.stopPropagation();
                                  }
                                }}
                                onDrop={(e) => {
                                  if (!dragVendorChip || dragVendorChip.stepIdx !== idx) return;
                                  e.preventDefault();
                                  e.stopPropagation();
                                  if (dragVendorChip.vendorIdx === vIdx) {
                                    setDragVendorChip(null);
                                    return;
                                  }
                                  const next = [...orderRouteSteps];
                                  const vList = [...(next[idx].vendors || [])];
                                  const [moved] = vList.splice(dragVendorChip.vendorIdx, 1);
                                  vList.splice(vIdx, 0, moved);
                                  next[idx] = { ...next[idx], vendors: vList };
                                  setOrderRouteSteps(next);
                                  setDragVendorChip(null);
                                }}
                                onDragEnd={() => setDragVendorChip(null)}
                                title={isMultiVendor ? 'Drag to reorder supplier sequence' : undefined}
                                style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: 4,
                                  padding: '2px 7px',
                                  borderRadius: 6,
                                  background: isDraggingThis ? '#DBEAFE' : '#EFF6FF',
                                  border: '1px solid #BFDBFE',
                                  color: '#1D4ED8',
                                  fontSize: 11,
                                  fontWeight: 600,
                                  cursor: step.selected ? 'grab' : 'default',
                                  opacity: isDraggingThis ? 0.65 : 1,
                                }}
                              >
                                {isMultiVendor && <GripVertical size={11} style={{ opacity: 0.7 }} />}
                                {subLabel && (
                                  <span style={{ fontWeight: 800, color: '#1E40AF' }}>{subLabel}</span>
                                )}
                                {vObj?.name || `Vendor #${vid}`}
                                <button
                                  type="button"
                                  disabled={!step.selected}
                                  onClick={() => {
                                    const next = [...orderRouteSteps];
                                    next[idx] = {
                                      ...next[idx],
                                      vendors: (next[idx].vendors || []).filter((id) => String(id) !== String(vid)),
                                    };
                                    setOrderRouteSteps(next);
                                  }}
                                  style={{ border: 'none', background: 'none', color: '#1D4ED8', cursor: 'pointer', padding: 0, fontWeight: 800, lineHeight: 1 }}
                                  title="Remove vendor"
                                >
                                  ×
                                </button>
                              </span>
                            );
                          })}
                        </div>
                      );
                    })()}
                  </div>
                  <input
                    type="text"
                    list="po-modal-company-users"
                    disabled={!step.selected}
                    placeholder="Resp. person"
                    value={step.responsible_person}
                    onChange={(e) => {
                      const next = [...orderRouteSteps];
                      next[idx] = { ...next[idx], responsible_person: e.target.value };
                      setOrderRouteSteps(next);
                    }}
                    style={{ ...inputStyle, padding: '6px 8px', fontSize: 12 }}
                  />
                </div>
              ))}
            </div>
            {(() => {
              const selectedSteps = orderRouteSteps.filter((s) => s.selected);
              if (selectedSteps.length === 0) return null;
              const totalDays = selectedSteps.reduce((sum, s) => sum + (Math.max(0, Number(s.lead_days) || 0)), 0);
              const base = new Date();
              base.setHours(0, 0, 0, 0);
              const tentative = new Date(base);
              tentative.setDate(tentative.getDate() + totalDays);
              const yyyy = tentative.getFullYear();
              const mm = String(tentative.getMonth() + 1).padStart(2, '0');
              const dd = String(tentative.getDate()).padStart(2, '0');
              const tentativeIso = `${yyyy}-${mm}-${dd}`;
              const tentativeDisplay = `${dd}/${mm}/${yyyy}`;

              const reqIso = orderForm.delivery_date || '';
              let diffDays = null;
              let reqDisplay = '';
              if (reqIso) {
                const [ry, rm, rd] = reqIso.split('-').map(Number);
                const reqDate = new Date(ry, (rm || 1) - 1, rd || 1);
                diffDays = Math.round((tentative - reqDate) / 86400000);
                reqDisplay = `${String(rd).padStart(2, '0')}/${String(rm).padStart(2, '0')}/${ry}`;
              }
              const isDelayed = diffDays !== null && diffDays > 0;

              return (
                <div
                  style={{
                    marginTop: 12,
                    padding: '10px 12px',
                    borderRadius: 8,
                    background: isDelayed ? '#FEF2F2' : '#ECFDF5',
                    border: `1px solid ${isDelayed ? '#FECACA' : '#A7F3D0'}`,
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 10,
                    flexWrap: 'wrap',
                  }}
                >
                  <div style={{ fontSize: 12.5, color: isDelayed ? '#991B1B' : '#065F46', lineHeight: 1.45 }}>
                    <div>
                      <strong>Total Phase Days: {totalDays}d</strong> · Tentative Delivery: <strong>{tentativeDisplay}</strong>
                    </div>
                    {isDelayed ? (
                      <div style={{ fontSize: 11.5, marginTop: 2 }}>
                        Possible Delay: Tentative date is <strong>{diffDays} day{diffDays === 1 ? '' : 's'} after</strong> the requested delivery date ({reqDisplay}).
                      </div>
                    ) : reqDisplay ? (
                      <div style={{ fontSize: 11.5, marginTop: 2 }}>
                        On track — {Math.abs(diffDays)} day{Math.abs(diffDays) === 1 ? '' : 's'} before/on requested delivery date ({reqDisplay}).
                      </div>
                    ) : null}
                  </div>
                  {isDelayed && (
                    <button
                      type="button"
                      onClick={() => setOrderForm((prev) => ({ ...prev, delivery_date: tentativeIso }))}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                        padding: '6px 12px',
                        borderRadius: 8,
                        border: '1px solid #FCA5A5',
                        background: '#FEE2E2',
                        color: '#B91C1C',
                        fontSize: 12,
                        fontWeight: 700,
                        cursor: 'pointer',
                        whiteSpace: 'nowrap',
                        boxShadow: '0 1px 2px rgba(15,23,42,0.06)',
                      }}
                    >
                      Use Tentative Date ({tentativeDisplay})
                    </button>
                  )}
                </div>
              );
            })()}
          </div>

          <div style={{ gridColumn: '1 / -1', display: 'flex', gap: 18 }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 600, color: '#B91C1C' }}>
              <input type="checkbox" checked={orderForm.is_urgent} onChange={(e) => setOrderForm({ ...orderForm, is_urgent: e.target.checked })} />
              Mark Urgent (U)
            </label>
          </div>
          <div style={{ gridColumn: '1 / -1', display: 'flex', justifyContent: editingItem ? 'space-between' : 'flex-end', alignItems: 'center', gap: 8, marginTop: 8 }}>
            {editingItem && (
              <button
                type="button"
                onClick={handleDeleteOrder}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '8px 14px', borderRadius: 8, border: '1px solid #FECACA', background: '#FEF2F2', color: '#B91C1C', fontWeight: 700, cursor: 'pointer' }}
              >
                <Trash2 size={14} /> Delete PO Item
              </button>
            )}
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" onClick={onClose} style={{ padding: '8px 14px', borderRadius: 8, border: '1px solid #CBD5E1', background: '#fff', cursor: 'pointer' }}>Cancel</button>
              <button type="submit" disabled={saving} style={{ padding: '8px 16px', borderRadius: 8, border: 'none', background: '#2563EB', color: '#fff', fontWeight: 700, cursor: 'pointer', opacity: saving ? 0.7 : 1 }}>
                {saving ? 'Saving...' : 'Save PO Item'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </>
  );

  if (inline) return cardBody;

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: 16 }}>
      {cardBody}
    </div>
  );
}
