import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Bell,
  Calendar,
  CheckCircle2,
  ClipboardList,
  Clock,
  Download,
  Factory,
  GripVertical,
  History,
  Layers,
  Loader2,
  Package,
  PackagePlus,
  Plus,
  RefreshCw,
  Search,
  Send,
  Sliders,
  Sparkles,
  Trash2,
  Truck,
  Upload,
  Users,
  X,
  Zap,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import Header from '../components/layout/Header';
import Breadcrumbs from '../components/layout/Breadcrumbs';
import {
  bulkUpdatePOItems,
  checkPOFeasibility,
  createPOClient,
  createPOItem,
  createPOVendor,
  createPOPhase,
  deletePOItem,
  deletePOPhase,
  exportPOExcel,
  getPOClients,
  getPOItems,
  getPOAIInsights,
  getPOPhases,
  getPOSummary,
  getPOVendors,
  importPOExcel,
  sendPOReminder,
  updatePOItem,
  updatePOPhase,
  updatePOPhaseQty,
} from '../api/purchase';
import api from '../api/axios';

const URGENCY_BADGES = {
  overdue: { label: 'Overdue', bg: '#FEE2E2', color: '#B91C1C', border: '#FCA5A5' },
  due_7: { label: 'Due ≤ 7d', bg: '#FFEDD5', color: '#C2410C', border: '#FDBA74' },
  due_15: { label: 'Due ≤ 15d', bg: '#FEF3C7', color: '#B45309', border: '#FCD34D' },
  on_track: { label: 'On Track', bg: '#ECFDF5', color: '#047857', border: '#A7F3D0' },
  delivered: { label: 'Delivered', bg: '#F1F5F9', color: '#475569', border: '#CBD5E1' },
};

const formatDDMMYYYY = (val) => {
  if (!val) return '—';
  const s = String(val).slice(0, 10);
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : s;
};

const cardStyle = {
  background: '#FFFFFF',
  border: '1px solid #E2E8F0',
  borderRadius: '14px',
  boxShadow: '0 1px 3px rgba(15, 23, 42, 0.04)',
};

const inputStyle = {
  width: '100%',
  boxSizing: 'border-box',
  padding: '8px 10px',
  borderRadius: '8px',
  border: '1px solid #CBD5E1',
  fontSize: '13px',
  background: '#FFFFFF',
  color: '#0F172A',
};

export default function POManagerPage() {
  const navigate = useNavigate();
  const fileInputRef = useRef(null);

  const [activeTab, setActiveTab] = useState('orders'); // orders | planner | clients | phases
  const [loading, setLoading] = useState(true);
  const [items, setItems] = useState([]);
  const [summary, setSummary] = useState(null);
  const [clients, setClients] = useState([]);
  const [vendors, setVendors] = useState([]);
  const [phases, setPhases] = useState([]);
  const [feedback, setFeedback] = useState(null);

  // Filters
  const [search, setSearch] = useState('');
  const [clientFilter, setClientFilter] = useState('');
  const [phaseFilter, setPhaseFilter] = useState('');
  const [vendorFilter, setVendorFilter] = useState('');
  const [respFilter, setRespFilter] = useState('');
  const [urgencyFilter, setUrgencyFilter] = useState('');
  const [urgentOnly, setUrgentOnly] = useState(false);
  const [outsourcedOnly, setOutsourcedOnly] = useState('');
  const [trackerGroupBy, setTrackerGroupBy] = useState('customer'); // customer | responsible
  const [rygFilter, setRygFilter] = useState(''); // '' | red | yellow | green

  // Selection for bulk update
  const [selectedIds, setSelectedIds] = useState(new Set());
  const [bulkPhaseId, setBulkPhaseId] = useState('');
  const [bulkVendorId, setBulkVendorId] = useState('');
  const [bulkResp, setBulkResp] = useState('');

  // Modals
  const [showOrderModal, setShowOrderModal] = useState(false);
  const [editingItem, setEditingItem] = useState(null);
  const [addingVendorStepIdx, setAddingVendorStepIdx] = useState(null);
  const [newRouteVendorName, setNewRouteVendorName] = useState('');
  const [orderForm, setOrderForm] = useState({
    po_number: '',
    line_number: '',
    client: '',
    new_client_name: '',
    is_urgent: false,
    drawing_number: '',
    item_name: '',
    ordered_qty: 1,
    received_qty: 0,
    phase_completed_qty: 0,
    delivery_date: '',
    requires_painting: false,
    current_phase: '',
    is_outsourced: false,
    vendor: '',
    new_vendor_name: '',
    responsible_person: '',
    tally_voucher_no: '',
    notes: '',
  });
  const [orderRouteSteps, setOrderRouteSteps] = useState([]);
  const [dragRouteIdx, setDragRouteIdx] = useState(null);

  const [phaseQtyModalItem, setPhaseQtyModalItem] = useState(null);
  const [phaseQtyTargetRoute, setPhaseQtyTargetRoute] = useState(null);
  const [phaseQtyValue, setPhaseQtyValue] = useState('');
  const [phaseQtyRemarks, setPhaseQtyRemarks] = useState('');
  const [handoverEnabled, setHandoverEnabled] = useState(false);
  const [handoverNextPhase, setHandoverNextPhase] = useState('');
  const [handoverNextResp, setHandoverNextResp] = useState('');
  const [handoverVendor, setHandoverVendor] = useState('');
  const [historyItem, setHistoryItem] = useState(null);
  const [detailItemId, setDetailItemId] = useState(null);
  const [reminderItem, setReminderItem] = useState(null);
  const [reminderRecipientId, setReminderRecipientId] = useState('');
  const [reminderMessage, setReminderMessage] = useState('');
  const [usersList, setUsersList] = useState([]);

  // Feasibility planner state
  const [plannerForm, setPlannerForm] = useState({
    drawing_number: '',
    ordered_qty: 20,
    requested_delivery_date: '',
    requires_painting: false,
    phase_ids: [],
  });
  const [plannerResult, setPlannerResult] = useState(null);
  const [checkingPlan, setCheckingPlan] = useState(false);
  const [aiInsights, setAiInsights] = useState(null);
  const [loadingInsights, setLoadingInsights] = useState(false);

  // Add / Edit Phase state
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

  const loadAll = async (overrideParams = null, silent = false) => {
    if (!silent) setLoading(true);
    try {
      const params = overrideParams || {
        ...(search.trim() ? { search: search.trim() } : {}),
        ...(clientFilter ? { client: clientFilter } : {}),
        ...(phaseFilter ? { phase: phaseFilter } : {}),
        ...(vendorFilter ? { vendor: vendorFilter } : {}),
        ...(respFilter ? { responsible: respFilter } : {}),
        ...(urgencyFilter ? { urgency: urgencyFilter } : {}),
        ...(urgentOnly ? { urgent: 'true' } : {}),
        ...(outsourcedOnly ? { outsourced: outsourcedOnly } : {}),
      };
      const [itemsRes, sumRes, cliRes, venRes, phRes, usrRes] = await Promise.all([
        getPOItems(params),
        getPOSummary(),
        getPOClients(),
        getPOVendors(),
        getPOPhases(),
        api.get('/api/users/').catch(() => ({ data: [] })),
      ]);
      setItems(Array.isArray(itemsRes.data) ? itemsRes.data : []);
      setSummary(sumRes.data || null);
      setClients(Array.isArray(cliRes.data) ? cliRes.data : []);
      setVendors(Array.isArray(venRes.data) ? venRes.data : []);
      const uList = Array.isArray(usrRes.data) ? usrRes.data : usrRes.data?.results || [];
      setUsersList(uList.filter((u) => u.is_active !== false));
      const phList = Array.isArray(phRes.data) ? phRes.data : [];
      setPhases(phList);
      setPlannerForm((prev) =>
        prev.phase_ids.length === 0 && phList.length > 0
          ? {
              ...prev,
              phase_ids: phList.filter((p) => !p.is_terminal && p.slug !== 'ready-for-delivery' && p.slug !== 'painting').map((p) => p.id),
            }
          : prev
      );
    } catch (err) {
      if (!silent) {
        setFeedback({ type: 'error', text: err?.response?.data?.error || 'Failed to load PO Manager data.' });
      }
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, [clientFilter, phaseFilter, vendorFilter, respFilter, urgencyFilter, urgentOnly, outsourcedOnly]);

  useEffect(() => {
    const hasOpenModal =
      showOrderModal || Boolean(phaseQtyModalItem) || Boolean(reminderItem) || Boolean(historyItem) || Boolean(editingPhaseId);

    const refreshIfVisible = () => {
      if (document.visibilityState === 'visible' && !hasOpenModal) {
        loadAll(null, true);
      }
    };

    const intervalId = setInterval(refreshIfVisible, 5000);
    window.addEventListener('focus', refreshIfVisible);
    document.addEventListener('visibilitychange', refreshIfVisible);
    return () => {
      clearInterval(intervalId);
      window.removeEventListener('focus', refreshIfVisible);
      document.removeEventListener('visibilitychange', refreshIfVisible);
    };
  }, [
    search,
    clientFilter,
    phaseFilter,
    vendorFilter,
    respFilter,
    urgencyFilter,
    urgentOnly,
    outsourcedOnly,
    showOrderModal,
    phaseQtyModalItem,
    reminderItem,
    historyItem,
    editingPhaseId,
  ]);

  const loadAIInsights = async (refresh = false) => {
    setLoadingInsights(true);
    try {
      const res = await getPOAIInsights(refresh);
      setAiInsights(res.data || null);
    } catch {
      setFeedback({ type: 'error', text: 'Could not load AI Insights.' });
    } finally {
      setLoadingInsights(false);
    }
  };

  const formatSentAgo = (isoStr) => {
    if (!isoStr) return '';
    const diffMs = Date.now() - new Date(isoStr).getTime();
    if (Number.isNaN(diffMs) || diffMs < 0) return '';
    const mins = Math.floor(diffMs / 60000);
    if (mins < 1) return 'Sent just now';
    if (mins < 60) return `Sent ${mins}m ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `Sent ${hrs}h ago`;
    return `Sent ${Math.floor(hrs / 24)}d ago`;
  };

  useEffect(() => {
    if (activeTab === 'planner' && !aiInsights && !loadingInsights) {
      loadAIInsights(false);
    }
  }, [activeTab]);

  const detailItem = useMemo(
    () => items.find((i) => i.id === detailItemId) || null,
    [items, detailItemId]
  );

  const getItemRYG = (item) => {
    if (item.phase_is_terminal) return 'green';
    const dRem = item.days_remaining ?? 999;
    const pRem = item.phase_days_remaining;
    if (dRem < 0 || dRem <= 2 || item.is_phase_overdue || (pRem !== null && pRem !== undefined && pRem <= 0)) {
      return 'red';
    }
    if (dRem <= 5 || (pRem !== null && pRem !== undefined && pRem <= 2)) {
      return 'yellow';
    }
    return 'green';
  };

  const getLagScore = (item) => {
    const ryg = getItemRYG(item);
    const base = ryg === 'red' ? 100000 : ryg === 'yellow' ? 10000 : 0;
    const cddLag = -(item.days_remaining ?? 999) * 10;
    const phaseLag = -(item.phase_days_remaining ?? 0);
    return base + cddLag + phaseLag;
  };

  const rygCounts = useMemo(() => {
    let red = 0;
    let yellow = 0;
    let green = 0;
    items.forEach((i) => {
      const r = getItemRYG(i);
      if (r === 'red') red += 1;
      else if (r === 'yellow') yellow += 1;
      else green += 1;
    });
    return { red, yellow, green };
  }, [items]);

  const filteredTrackerItems = useMemo(() => {
    if (!rygFilter) return items;
    return items.filter((i) => getItemRYG(i) === rygFilter);
  }, [items, rygFilter]);

  const groupedByClient = useMemo(() => {
    const map = new Map();
    filteredTrackerItems.forEach((item) => {
      const key = item.client_name || 'Unassigned Client';
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(item);
    });
    const entries = Array.from(map.entries()).map(([name, list]) => {
      const sorted = [...list].sort((a, b) => getLagScore(b) - getLagScore(a));
      const redCount = sorted.filter((i) => getItemRYG(i) === 'red').length;
      const yellowCount = sorted.filter((i) => getItemRYG(i) === 'yellow').length;
      const greenCount = sorted.length - redCount - yellowCount;
      return { name, items: sorted, redCount, yellowCount, greenCount };
    });
    return entries.sort((a, b) => (b.redCount - a.redCount) || (b.yellowCount - a.yellowCount) || (b.items.length - a.items.length));
  }, [filteredTrackerItems]);

  const groupedByResponsible = useMemo(() => {
    const map = new Map();
    filteredTrackerItems.forEach((item) => {
      const key = (item.responsible_person || '').trim() || 'Unassigned';
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(item);
    });
    const entries = Array.from(map.entries()).map(([name, list]) => {
      const sorted = [...list].sort((a, b) => getLagScore(b) - getLagScore(a));
      const redCount = sorted.filter((i) => getItemRYG(i) === 'red').length;
      const yellowCount = sorted.filter((i) => getItemRYG(i) === 'yellow').length;
      const greenCount = sorted.length - redCount - yellowCount;
      const maxHeld = Math.max(0, ...sorted.map((i) => i.days_in_phase ?? 0));
      return { name, items: sorted, redCount, yellowCount, greenCount, maxHeld };
    });
    return entries.sort((a, b) => (b.redCount - a.redCount) || (b.maxHeld - a.maxHeld) || (b.items.length - a.items.length));
  }, [filteredTrackerItems]);

  const handleSearchSubmit = (e) => {
    e.preventDefault();
    loadAll();
  };

  const clearFilters = () => {
    setSearch('');
    setClientFilter('');
    setPhaseFilter('');
    setVendorFilter('');
    setRespFilter('');
    setUrgencyFilter('');
    setUrgentOnly(false);
    setOutsourcedOnly('');
    setRygFilter('');
    setSelectedIds(new Set());
    loadAll({});
  };

  const openNewOrder = () => {
    setEditingItem(null);
    const defaultDate = new Date();
    defaultDate.setDate(defaultDate.getDate() + 30);
    setOrderForm({
      po_number: '',
      line_number: '',
      client: clients[0]?.id ? String(clients[0].id) : '__new__',
      new_client_name: '',
      is_urgent: false,
      drawing_number: '',
      item_name: '',
      ordered_qty: 10,
      received_qty: 0,
      phase_completed_qty: 0,
      delivery_date: defaultDate.toISOString().slice(0, 10),
      requires_painting: false,
      current_phase: phases[0]?.id ? String(phases[0].id) : '',
      phase_deadline: '',
      is_outsourced: phases[0]?.default_is_outsourced || false,
      vendor: '',
      new_vendor_name: '',
      responsible_person: '',
      tally_voucher_no: '',
      notes: '',
    });
    const nonTerminal = phases.filter(
      (p) => !p.is_terminal && p.slug !== 'ready-for-delivery' && !p.name.toLowerCase().includes('ready for delivery')
    );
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
    setShowOrderModal(true);
  };

  const openEditOrder = (item) => {
    setEditingItem(item);
    setOrderForm({
      po_number: item.po_number || '',
      line_number: item.line_number || '',
      client: item.client ? String(item.client) : '',
      new_client_name: '',
      is_urgent: Boolean(item.is_urgent),
      drawing_number: item.drawing_number || '',
      item_name: item.item_name || '',
      ordered_qty: item.ordered_qty || 1,
      received_qty: item.received_qty || 0,
      phase_completed_qty: item.phase_completed_qty || 0,
      delivery_date: item.delivery_date || '',
      requires_painting: Boolean(item.requires_painting),
      current_phase: item.current_phase ? String(item.current_phase) : '',
      phase_deadline: item.phase_deadline || '',
      is_outsourced: Boolean(item.is_outsourced),
      vendor: item.vendor ? String(item.vendor) : '',
      new_vendor_name: '',
      responsible_person: item.responsible_person || '',
      tally_voucher_no: item.tally_voucher_no || '',
      notes: item.notes || '',
    });
    const routeByPhase = new Map((item.phase_routes || []).map((r) => [r.phase, r]));
    const hasRoutes = routeByPhase.size > 0;
    const nonTerminal = phases.filter(
      (p) => !p.is_terminal && p.slug !== 'ready-for-delivery' && !p.name.toLowerCase().includes('ready for delivery')
    );
    const orderedPhases = hasRoutes
      ? [
          ...(item.phase_routes || [])
            .map((r) => nonTerminal.find((p) => p.id === r.phase))
            .filter(Boolean),
          ...nonTerminal.filter((p) => !routeByPhase.has(p.id)),
        ]
      : nonTerminal;
    setOrderRouteSteps(
      orderedPhases.map((p) => {
        const saved = routeByPhase.get(p.id);
        const savedVendors = saved?.vendors?.length
          ? saved.vendors.map(String)
          : saved?.vendor
            ? [String(saved.vendor)]
            : [];
        return {
          phase: p.id,
          name: p.name,
          lead_days: saved?.lead_days ?? p.default_lead_days ?? 3,
          selected: hasRoutes ? Boolean(saved) : p.id === item.current_phase,
          vendors: savedVendors,
          responsible_person: saved?.responsible_person ?? p.default_responsible_person ?? '',
        };
      })
    );
    setShowOrderModal(true);
  };

  const handleSaveOrder = async (e) => {
    e.preventDefault();
    try {
      let clientId = orderForm.client;
      if (clientId === '__new__' || (!clientId && orderForm.new_client_name.trim())) {
        const res = await createPOClient({ name: orderForm.new_client_name.trim() });
        clientId = res.data.id;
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
        setFeedback({ type: 'error', text: 'Please select at least one phase for this PO item.' });
        return;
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
        setFeedback({ type: 'success', text: `Updated PO ${payload.po_number}.` });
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
        setFeedback({ type: 'success', text: `Added PO ${payload.po_number} to PO Manager.` });
      }
      setShowOrderModal(false);
      await loadAll();
    } catch (err) {
      setFeedback({ type: 'error', text: err?.response?.data?.error || 'Could not save PO item.' });
    }
  };

  const handleInlinePhaseChange = async (item, newPhaseId) => {
    try {
      await updatePOItem(item.id, { current_phase: Number(newPhaseId) });
      await loadAll();
    } catch {
      setFeedback({ type: 'error', text: 'Failed to update phase.' });
    }
  };

  const handleMarkDelivered = async (item) => {
    const deliveredPhase = phases.find((p) => p.is_terminal);
    if (!deliveredPhase) {
      setFeedback({ type: 'error', text: 'No terminal "Delivered" phase configured.' });
      return;
    }
    try {
      await updatePOItem(item.id, {
        current_phase: deliveredPhase.id,
        received_qty: item.ordered_qty,
      });
      setFeedback({ type: 'success', text: `PO ${item.po_number} marked as ${deliveredPhase.name} and closed.` });
      await loadAll();
    } catch (err) {
      setFeedback({ type: 'error', text: err?.response?.data?.error || 'Failed to mark order as delivered.' });
    }
  };

  const openPhaseQtyModal = (item, targetRoute = null) => {
    setPhaseQtyModalItem(item);
    setPhaseQtyTargetRoute(targetRoute);
    const currentCompleted = targetRoute ? (targetRoute.completed_qty ?? 0) : (item.phase_completed_qty ?? 0);
    const maxAllowed = targetRoute ? (targetRoute.entered_qty ?? item.ordered_qty ?? 0) : (item.ordered_qty || 0);
    const remaining = Math.max(0, maxAllowed - currentCompleted);
    setPhaseQtyValue(remaining === 0 ? '0' : '');
    setPhaseQtyRemarks('');

    const routes = item.phase_routes || [];
    const targetPhaseId = targetRoute ? targetRoute.phase : item.current_phase;
    let suggestedNext = null;
    let suggestedRouteStep = null;
    if (routes.length > 0) {
      const rIdx = routes.findIndex((r) => r.phase === targetPhaseId);
      if (rIdx >= 0 && rIdx + 1 < routes.length) {
        suggestedRouteStep = routes[rIdx + 1];
        suggestedNext = phases.find((p) => p.id === suggestedRouteStep.phase) || null;
      } else if (rIdx === routes.length - 1) {
        suggestedNext =
          phases.find((p) => p.slug === 'ready-for-delivery' || p.name.toLowerCase().includes('ready for delivery')) ||
          phases.find((p) => p.is_terminal) ||
          null;
      }
    }
    if (!suggestedNext) {
      const currentIdx = phases.findIndex((p) => p.id === targetPhaseId);
      suggestedNext = currentIdx >= 0 && currentIdx + 1 < phases.length ? phases[currentIdx + 1] : null;
    }

    setHandoverEnabled(!item.phase_is_terminal && remaining === 0 && maxAllowed >= (item.ordered_qty || 0) && Boolean(suggestedNext));
    setHandoverNextPhase(suggestedNext ? String(suggestedNext.id) : '');
    setHandoverNextResp(
      suggestedRouteStep?.responsible_person ||
        suggestedNext?.default_responsible_person ||
        item.responsible_person ||
        ''
    );
    setHandoverVendor(
      suggestedRouteStep?.vendor
        ? String(suggestedRouteStep.vendor)
        : item.vendor
        ? String(item.vendor)
        : ''
    );
  };

  const handlePhaseQtyChange = (val) => {
    setPhaseQtyValue(val);
    if (!phaseQtyModalItem || phaseQtyModalItem.phase_is_terminal) return;
    const existing = phaseQtyTargetRoute ? (phaseQtyTargetRoute.completed_qty ?? 0) : (phaseQtyModalItem.phase_completed_qty ?? 0);
    const ordered = phaseQtyModalItem.ordered_qty || 0;
    const added = Number(val) || 0;
    if (existing + added >= ordered && handoverNextPhase) {
      setHandoverEnabled(true);
    } else if (existing + added < ordered) {
      setHandoverEnabled(false);
    }
  };

  const handleUpdatePhaseQty = async (e) => {
    e.preventDefault();
    if (!phaseQtyModalItem) return;
    const existing = phaseQtyTargetRoute ? (phaseQtyTargetRoute.completed_qty ?? 0) : (phaseQtyModalItem.phase_completed_qty ?? 0);
    const ordered = phaseQtyModalItem.ordered_qty || 0;
    const maxAllowed = phaseQtyTargetRoute ? (phaseQtyTargetRoute.entered_qty ?? ordered) : ordered;
    const remaining = Math.max(0, maxAllowed - existing);
    const delta = Number(phaseQtyValue) || 0;
    if (delta > remaining) {
      setFeedback({
        type: 'error',
        text: `Cannot add ${delta} pcs: only ${remaining} pcs available (${existing}/${maxAllowed} already completed).`,
      });
      return;
    }
    try {
      const payload = {
        qty_delta: delta,
        remarks: phaseQtyRemarks.trim(),
        ...(phaseQtyTargetRoute ? { phase_id: phaseQtyTargetRoute.phase } : {}),
      };
      if (handoverEnabled && handoverNextPhase) {
        payload.next_phase_id = Number(handoverNextPhase);
        payload.next_responsible_person = handoverNextResp.trim();
        payload.vendor = handoverVendor ? Number(handoverVendor) : null;
      }
      await updatePOPhaseQty(phaseQtyModalItem.id, payload);
      const nextPhaseObj = phases.find((p) => String(p.id) === String(handoverNextPhase));
      const newTotal = Math.min(maxAllowed, existing + delta);
      const phaseLabel = phaseQtyTargetRoute ? phaseQtyTargetRoute.phase_name : phaseQtyModalItem.phase_name;
      setFeedback({
        type: 'success',
        text: handoverEnabled && nextPhaseObj
          ? `PO ${phaseQtyModalItem.po_number} handed over to ${nextPhaseObj.name}${handoverNextResp.trim() ? ` (${handoverNextResp.trim()})` : ''}.`
          : `Moved +${delta} pcs in ${phaseLabel} (${newTotal}/${ordered}) for PO ${phaseQtyModalItem.po_number}.`,
      });
      setPhaseQtyModalItem(null);
      setPhaseQtyTargetRoute(null);
      setPhaseQtyValue('');
      setPhaseQtyRemarks('');
      setHandoverEnabled(false);
      await loadAll();
    } catch (err) {
      setFeedback({ type: 'error', text: err?.response?.data?.error || 'Failed to update phase quantity.' });
    }
  };

  const openReminderModal = (item) => {
    setReminderItem(item);
    const respName = (item.responsible_person || '').trim().toLowerCase();
    const matched = usersList.find(
      (u) =>
        (u.username || '').toLowerCase() === respName ||
        (u.first_name || '').toLowerCase() === respName ||
        `${u.first_name || ''} ${u.last_name || ''}`.trim().toLowerCase() === respName
    );
    setReminderRecipientId(matched ? String(matched.id) : '');
    setReminderMessage(
      `PO ${item.po_number} (${item.drawing_number} · ${item.item_name}) has been in "${item.phase_name}" for ${item.days_in_phase ?? 0} day(s)` +
      (item.phase_deadline ? ` (Phase deadline: ${formatDDMMYYYY(item.phase_deadline)})` : '') +
      (item.vendor_name ? ` at vendor ${item.vendor_name}` : '') +
      `. Final delivery date: ${formatDDMMYYYY(item.delivery_date)}. Please update status.`
    );
  };

  const forwardInsightAlert = (card) => {
    const matchedItem = items.find((i) => i.id === card.primary_item_id) || {
      id: card.primary_item_id,
      po_number: card.title,
      phase_name: '',
      days_in_phase: 0,
      responsible_person: card.responsible_person || '',
    };
    setReminderItem(matchedItem);
    const respName = (card.responsible_person || matchedItem.responsible_person || '').trim().toLowerCase();
    const matchedUser = usersList.find(
      (u) =>
        (u.username || '').toLowerCase() === respName ||
        (u.first_name || '').toLowerCase() === respName ||
        `${u.first_name || ''} ${u.last_name || ''}`.trim().toLowerCase() === respName
    );
    setReminderRecipientId(matchedUser ? String(matchedUser.id) : '');
    setReminderMessage(card.instruction || card.title);
  };

  const handleSendReminder = async (e) => {
    e.preventDefault();
    if (!reminderItem) return;
    try {
      const res = await sendPOReminder(reminderItem.id, {
        ...(reminderRecipientId ? { recipient_id: Number(reminderRecipientId) } : {}),
        message: reminderMessage.trim(),
      });
      setFeedback({ type: 'success', text: `In-app reminder sent to ${res.data?.sent_to || 'responsible user'}.` });
      setReminderItem(null);
      await loadAll();
    } catch (err) {
      setFeedback({ type: 'error', text: err?.response?.data?.error || 'Could not send reminder.' });
    }
  };

  const handleBulkApply = async () => {
    if (selectedIds.size === 0) return;
    try {
      await bulkUpdatePOItems({
        ids: Array.from(selectedIds),
        ...(bulkPhaseId ? { current_phase: Number(bulkPhaseId) } : {}),
        ...(bulkVendorId ? { vendor: bulkVendorId === 'NONE' ? null : Number(bulkVendorId) } : {}),
        ...(bulkResp.trim() ? { responsible_person: bulkResp.trim() } : {}),
      });
      setSelectedIds(new Set());
      setBulkPhaseId('');
      setBulkVendorId('');
      setBulkResp('');
      setFeedback({ type: 'success', text: 'Bulk update applied.' });
      await loadAll();
    } catch {
      setFeedback({ type: 'error', text: 'Bulk update failed.' });
    }
  };

  const handleImportFile = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const fd = new FormData();
    fd.append('file', file);
    try {
      const res = await importPOExcel(fd);
      setFeedback({
        type: 'success',
        text: `Imported ${res.data?.created_count || 0} PO item(s) from "${file.name}".`,
      });
      await loadAll();
    } catch (err) {
      setFeedback({ type: 'error', text: err?.response?.data?.error || 'Excel import failed.' });
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleExport = async () => {
    try {
      const res = await exportPOExcel();
      const url = window.URL.createObjectURL(new Blob([res.data]));
      const a = document.createElement('a');
      a.href = url;
      a.download = 'po_manager_export.xlsx';
      a.click();
      window.URL.revokeObjectURL(url);
    } catch {
      setFeedback({ type: 'error', text: 'Export failed.' });
    }
  };

  const handleCheckFeasibility = async (e) => {
    e.preventDefault();
    setCheckingPlan(true);
    try {
      const res = await checkPOFeasibility(plannerForm);
      setPlannerResult(res.data);
    } catch (err) {
      setFeedback({ type: 'error', text: err?.response?.data?.error || 'Could not calculate delivery feasibility.' });
    } finally {
      setCheckingPlan(false);
    }
  };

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
      setFeedback({ type: 'success', text: 'New phase added.' });
      await loadAll();
    } catch {
      setFeedback({ type: 'error', text: 'Could not create phase.' });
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
      setFeedback({ type: 'success', text: 'Phase updated.' });
      await loadAll();
    } catch (err) {
      setFeedback({ type: 'error', text: err?.response?.data?.error || 'Could not update phase.' });
    }
  };

  const handleDeletePhase = async (p) => {
    if (!window.confirm(`Delete phase "${p.name}"?`)) return;
    try {
      await deletePOPhase(p.id);
      setFeedback({ type: 'success', text: `Deleted phase "${p.name}".` });
      await loadAll();
    } catch (err) {
      setFeedback({ type: 'error', text: err?.response?.data?.error || 'Could not delete phase.' });
    }
  };

  const handleDeleteOrder = async (item) => {
    if (!item) return;
    if (!window.confirm(`Delete PO ${item.po_number} (${item.drawing_number})? This cannot be undone.`)) return;
    try {
      await deletePOItem(item.id);
      setShowOrderModal(false);
      setEditingItem(null);
      setFeedback({ type: 'success', text: `Deleted PO ${item.po_number} (${item.drawing_number}).` });
      await loadAll();
    } catch (err) {
      setFeedback({ type: 'error', text: err?.response?.data?.error || 'Could not delete PO item.' });
    }
  };

  const kpis = summary?.kpis || {};
  const responsibleList = summary?.responsible_list || [];

  const toggleSelect = (id) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (selectedIds.size === items.length && items.length > 0) setSelectedIds(new Set());
    else setSelectedIds(new Set(items.map((i) => i.id)));
  };

  return (
    <>
      <Header
        title="PO Manager"
        subtitle="Track client Purchase Orders, in-house & outsourced phases, stock receipts, and delivery capacity"
      />

      <div className="page-content bg-gradient-animated" style={{ padding: '24px' }}>
        <div style={{ maxWidth: '1440px', margin: '0 auto' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px', marginBottom: '16px' }}>
            <Breadcrumbs items={[{ label: 'Store', path: '/store' }, { label: 'PO Manager' }]} />
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={() => navigate('/store')}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '8px 12px', borderRadius: 8, border: '1px solid #CBD5E1', background: '#fff', fontSize: 13, fontWeight: 600, cursor: 'pointer' }}
              >
                <ArrowLeft size={15} /> Back to Store
              </button>
              <input ref={fileInputRef} type="file" accept=".xlsx,.xls,.csv" style={{ display: 'none' }} onChange={handleImportFile} />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '8px 12px', borderRadius: 8, border: '1px solid #CBD5E1', background: '#fff', fontSize: 13, fontWeight: 600, cursor: 'pointer' }}
              >
                <Upload size={15} /> Import Sheet / Excel
              </button>
              <button
                type="button"
                onClick={handleExport}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '8px 12px', borderRadius: 8, border: '1px solid #CBD5E1', background: '#fff', fontSize: 13, fontWeight: 600, cursor: 'pointer' }}
              >
                <Download size={15} /> Export Excel
              </button>
              <button
                type="button"
                onClick={openNewOrder}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '8px 14px', borderRadius: 8, border: 'none', background: '#2563EB', color: '#fff', fontSize: 13, fontWeight: 600, cursor: 'pointer' }}
              >
                <Plus size={15} /> New PO Order
              </button>
            </div>
          </div>

          {feedback && (
            <div
              style={{
                padding: '10px 14px',
                borderRadius: 10,
                marginBottom: 14,
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                background: feedback.type === 'error' ? '#FEF2F2' : '#ECFDF5',
                border: `1px solid ${feedback.type === 'error' ? '#FECACA' : '#A7F3D0'}`,
                color: feedback.type === 'error' ? '#B91C1C' : '#047857',
                fontSize: 13,
                fontWeight: 600,
              }}
            >
              <span>{feedback.text}</span>
              <button type="button" onClick={() => setFeedback(null)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'inherit' }}>
                <X size={15} />
              </button>
            </div>
          )}

          {/* KPI Urgency Strip */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(165px, 1fr))', gap: '12px', marginBottom: '14px' }}>
            {[
              {
                label: 'Open PO Items',
                value: kpis.total_open ?? 0,
                sub: `${kpis.total_pending_qty ?? 0} pcs pending`,
                color: '#0F172A',
                iconBg: '#EFF6FF',
                iconColor: '#2563EB',
                bg: '#FFFFFF',
                icon: Package,
                onClick: () => { setUrgencyFilter(''); setUrgentOnly(false); setOutsourcedOnly(''); setRygFilter(''); },
                active: !urgencyFilter && !urgentOnly && !outsourcedOnly && !rygFilter,
              },
              {
                label: 'Overdue',
                value: kpis.overdue ?? 0,
                sub: 'Past delivery date',
                color: '#B91C1C',
                iconBg: '#FEE2E2',
                iconColor: '#DC2626',
                bg: 'linear-gradient(135deg, #FFFFFF 0%, #FEF2F2 100%)',
                icon: AlertTriangle,
                onClick: () => { setUrgentOnly(false); setOutsourcedOnly(''); setUrgencyFilter(urgencyFilter === 'overdue' ? '' : 'overdue'); },
                active: urgencyFilter === 'overdue',
              },
              {
                label: 'Due ≤ 7 Days',
                value: kpis.due_7 ?? 0,
                sub: 'Immediate priority',
                color: '#C2410C',
                iconBg: '#FFEDD5',
                iconColor: '#EA580C',
                bg: 'linear-gradient(135deg, #FFFFFF 0%, #FFF7ED 100%)',
                icon: Clock,
                onClick: () => { setUrgentOnly(false); setOutsourcedOnly(''); setUrgencyFilter(urgencyFilter === 'due_7' ? '' : 'due_7'); },
                active: urgencyFilter === 'due_7',
              },
              {
                label: 'Urgent (U)',
                value: kpis.urgent ?? 0,
                sub: 'Marked urgent',
                color: '#6D28D9',
                iconBg: '#EDE9FE',
                iconColor: '#7C3AED',
                bg: 'linear-gradient(135deg, #FFFFFF 0%, #F5F3FF 100%)',
                icon: Zap,
                onClick: () => { setUrgencyFilter(''); setOutsourcedOnly(''); setUrgentOnly(!urgentOnly); },
                active: urgentOnly,
              },
            ].map((k) => {
              const Icon = k.icon;
              return (
                <button
                  key={k.label}
                  type="button"
                  onClick={k.onClick}
                  style={{
                    textAlign: 'left',
                    padding: '14px 16px',
                    borderRadius: 14,
                    background: k.bg,
                    border: k.active ? `2px solid ${k.iconColor}` : '1px solid #E2E8F0',
                    boxShadow: k.active ? `0 6px 16px ${k.iconColor}20` : '0 2px 6px rgba(15,23,42,0.04)',
                    cursor: 'pointer',
                    transition: 'transform 0.15s ease, box-shadow 0.15s ease',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                    <span style={{ fontSize: 11, fontWeight: 700, color: '#64748B', textTransform: 'uppercase', letterSpacing: '0.03em' }}>{k.label}</span>
                    <span style={{ width: 28, height: 28, borderRadius: 8, background: k.iconBg, color: k.iconColor, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
                      <Icon size={15} />
                    </span>
                  </div>
                  <div style={{ fontSize: 25, fontWeight: 800, color: k.color, lineHeight: 1.1 }}>{k.value}</div>
                  <div style={{ fontSize: 11.5, color: '#64748B', marginTop: 4 }}>{k.sub}</div>
                </button>
              );
            })}
          </div>

          {/* Visual Plant Bottleneck Strip */}
          {(() => {
            const activeLoads = (summary?.phase_load || []).filter((p) => !p.is_terminal && p.pending_qty > 0);
            const totalLoadPcs = activeLoads.reduce((s, p) => s + p.pending_qty, 0);
            const segmentColors = ['#EF4444', '#F59E0B', '#3B82F6', '#8B5CF6', '#06B6D4', '#10B981', '#EC4899', '#6366F1'];
            if (totalLoadPcs === 0) return null;
            return (
              <div style={{ ...cardStyle, padding: '12px 16px', marginBottom: 14, boxShadow: '0 2px 6px rgba(15,23,42,0.04)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, flexWrap: 'wrap', gap: 8 }}>
                  <span style={{ fontSize: 12, fontWeight: 700, color: '#0F172A' }}>
                    Plant Load Distribution ({totalLoadPcs} pending pcs across active phases)
                  </span>
                  <span style={{ fontSize: 11, color: '#64748B' }}>Click a phase chip to filter</span>
                </div>
                <div style={{ display: 'flex', height: 9, borderRadius: 99, overflow: 'hidden', background: '#F1F5F9', marginBottom: 10 }}>
                  {activeLoads.map((p, idx) => {
                    const isSelected = String(phaseFilter) === String(p.id);
                    const isMuted = Boolean(phaseFilter) && !isSelected;
                    const segColor = segmentColors[idx % segmentColors.length];
                    return (
                      <div
                        key={p.id}
                        title={`${p.name}: ${p.pending_qty} pcs (${Math.round((p.pending_qty / totalLoadPcs) * 100)}%)`}
                        onClick={() => {
                          setActiveTab('orders');
                          setPhaseFilter(isSelected ? '' : String(p.id));
                        }}
                        style={{
                          width: `${(p.pending_qty / totalLoadPcs) * 100}%`,
                          background: segColor,
                          opacity: isMuted ? 0.25 : 1,
                          borderRight: '1px solid #fff',
                          cursor: 'pointer',
                          transition: 'opacity 0.15s ease',
                        }}
                      />
                    );
                  })}
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {activeLoads.map((p, idx) => {
                    const isSelected = String(phaseFilter) === String(p.id);
                    const isMuted = Boolean(phaseFilter) && !isSelected;
                    const dotColor = segmentColors[idx % segmentColors.length];
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => {
                          setActiveTab('orders');
                          setPhaseFilter(isSelected ? '' : String(p.id));
                        }}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 6,
                          padding: '3px 9px',
                          borderRadius: 99,
                          border: isSelected ? `1.5px solid ${dotColor}` : '1px solid #E2E8F0',
                          background: isSelected ? '#EFF6FF' : '#F8FAFC',
                          opacity: isMuted ? 0.45 : 1,
                          fontSize: 11.5,
                          fontWeight: isSelected ? 700 : 600,
                          color: isMuted ? '#64748B' : '#334155',
                          cursor: 'pointer',
                          transition: 'opacity 0.15s ease',
                        }}
                      >
                        <span style={{ width: 8, height: 8, borderRadius: '50%', background: dotColor }} />
                        {p.name}: <strong style={{ color: isMuted ? '#64748B' : '#0F172A' }}>{p.pending_qty}</strong>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })()}

          {/* Navigation Tabs */}
          <div style={{ display: 'flex', gap: 8, marginBottom: 16, flexWrap: 'wrap' }}>
            {[
              { id: 'orders', label: 'Order Tracker', icon: ClipboardList },
              { id: 'planner', label: 'AI Insights', icon: Sparkles },
              { id: 'clients', label: 'Clients & Vendors', icon: Users },
              { id: 'phases', label: 'Delivery Feasibility & Phases', icon: Sliders },
            ].map((t) => {
              const Icon = t.icon;
              const active = activeTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setActiveTab(t.id)}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 7,
                    padding: '9px 16px',
                    borderRadius: 10,
                    border: active ? '1px solid #2563EB' : '1px solid #CBD5E1',
                    background: active ? '#EFF6FF' : '#FFFFFF',
                    color: active ? '#1D4ED8' : '#334155',
                    fontWeight: 700,
                    fontSize: 13,
                    cursor: 'pointer',
                  }}
                >
                  <Icon size={15} /> {t.label}
                </button>
              );
            })}
          </div>

          {/* TAB 1: ORDER TRACKER */}
          {activeTab === 'orders' && (
            <div style={{ ...cardStyle, padding: '18px 20px' }}>
              <form onSubmit={handleSearchSubmit} style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 14, alignItems: 'center' }}>
                <div style={{ position: 'relative', flex: '1 1 220px' }}>
                  <Search size={15} color="#94A3B8" style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)' }} />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search PO, Drawing No., Item, Client, Vendor..."
                    style={{ ...inputStyle, paddingLeft: 32 }}
                  />
                </div>
                <select value={clientFilter} onChange={(e) => setClientFilter(e.target.value)} style={{ ...inputStyle, width: 170 }}>
                  <option value="">All Clients ({clients.length})</option>
                  {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
                <select value={vendorFilter} onChange={(e) => setVendorFilter(e.target.value)} style={{ ...inputStyle, width: 160 }}>
                  <option value="">All Vendors</option>
                  {vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
                </select>
                <select value={respFilter} onChange={(e) => setRespFilter(e.target.value)} style={{ ...inputStyle, width: 150 }}>
                  <option value="">All Responsible</option>
                  {responsibleList.map((r) => <option key={r} value={r}>{r}</option>)}
                </select>
                <button type="submit" style={{ padding: '8px 14px', borderRadius: 8, border: 'none', background: '#0F172A', color: '#fff', fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>
                  Search
                </button>
                <button type="button" onClick={clearFilters} style={{ padding: '8px 12px', borderRadius: 8, border: '1px solid #CBD5E1', background: '#fff', fontSize: 13, cursor: 'pointer' }}>
                  Reset
                </button>
              </form>

              {selectedIds.size > 0 && (
                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', padding: '10px 14px', borderRadius: 10, background: '#EFF6FF', border: '1px solid #BFDBFE', marginBottom: 12 }}>
                  <strong style={{ fontSize: 12.5, color: '#1D4ED8' }}>{selectedIds.size} selected</strong>
                  <select value={bulkPhaseId} onChange={(e) => setBulkPhaseId(e.target.value)} style={{ ...inputStyle, width: 160 }}>
                    <option value="">-- Set Phase --</option>
                    {phases.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                  <select value={bulkVendorId} onChange={(e) => setBulkVendorId(e.target.value)} style={{ ...inputStyle, width: 160 }}>
                    <option value="">-- Set Vendor --</option>
                    <option value="NONE">In-House (Clear Vendor)</option>
                    {vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
                  </select>
                  <input type="text" value={bulkResp} onChange={(e) => setBulkResp(e.target.value)} placeholder="Responsible person" style={{ ...inputStyle, width: 150 }} />
                  <button type="button" onClick={handleBulkApply} style={{ padding: '7px 14px', borderRadius: 8, border: 'none', background: '#2563EB', color: '#fff', fontSize: 12.5, fontWeight: 600, cursor: 'pointer' }}>
                    Apply Bulk Update
                  </button>
                </div>
              )}

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 14, paddingBottom: 12, borderBottom: '1px solid #F1F5F9' }}>
                <div style={{ display: 'inline-flex', background: '#F1F5F9', padding: 3, borderRadius: 10, gap: 3 }}>
                  <button
                    type="button"
                    onClick={() => setTrackerGroupBy('customer')}
                    style={{
                      padding: '6px 14px',
                      borderRadius: 8,
                      border: 'none',
                      background: trackerGroupBy === 'customer' ? '#fff' : 'transparent',
                      color: trackerGroupBy === 'customer' ? '#0F172A' : '#64748B',
                      boxShadow: trackerGroupBy === 'customer' ? '0 1px 3px rgba(15,23,42,0.1)' : 'none',
                      fontSize: 12.5,
                      fontWeight: 700,
                      cursor: 'pointer',
                    }}
                  >
                    By Customer ({groupedByClient.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setTrackerGroupBy('responsible')}
                    style={{
                      padding: '6px 14px',
                      borderRadius: 8,
                      border: 'none',
                      background: trackerGroupBy === 'responsible' ? '#fff' : 'transparent',
                      color: trackerGroupBy === 'responsible' ? '#0F172A' : '#64748B',
                      boxShadow: trackerGroupBy === 'responsible' ? '0 1px 3px rgba(15,23,42,0.1)' : 'none',
                      fontSize: 12.5,
                      fontWeight: 700,
                      cursor: 'pointer',
                    }}
                  >
                    By Responsible Person ({groupedByResponsible.length})
                  </button>
                </div>

                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                  {[
                    { id: '', label: `All (${items.length})`, bg: '#F8FAFC', color: '#334155', border: '#CBD5E1' },
                    { id: 'red', label: `Critical / Lag (${rygCounts.red})`, dot: '#DC2626', bg: '#FEF2F2', color: '#B91C1C', border: '#FCA5A5' },
                    { id: 'yellow', label: `Tight (${rygCounts.yellow})`, dot: '#D97706', bg: '#FFFBEB', color: '#B45309', border: '#FCD34D' },
                    { id: 'green', label: `On Track (${rygCounts.green})`, dot: '#16A34A', bg: '#F0FDF4', color: '#15803D', border: '#86EFAC' },
                  ].map((pill) => {
                    const active = rygFilter === pill.id;
                    return (
                      <button
                        key={pill.id || 'all'}
                        type="button"
                        onClick={() => setRygFilter(active && pill.id ? '' : pill.id)}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 6,
                          padding: '5px 11px',
                          borderRadius: 99,
                          border: active ? `1.5px solid ${pill.dot || '#0F172A'}` : `1px solid ${pill.border}`,
                          background: pill.bg,
                          color: pill.color,
                          fontSize: 11.5,
                          fontWeight: 700,
                          cursor: 'pointer',
                        }}
                      >
                        {pill.dot && <span style={{ width: 7, height: 7, borderRadius: '50%', background: pill.dot }} />}
                        {pill.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {loading ? (
                <div style={{ padding: 40, textAlign: 'center', color: '#64748B' }}>
                  <Loader2 size={22} className="animate-spin" /> Loading PO items...
                </div>
              ) : filteredTrackerItems.length === 0 ? (
                <div style={{ padding: 36, textAlign: 'center', color: '#64748B' }}>
                  No PO items found. Click <strong>New PO Order</strong> or <strong>Import Sheet / Excel</strong> to get started.
                </div>
              ) : (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(460px, 1fr))', gap: 16 }}>
                  {(trackerGroupBy === 'customer' ? groupedByClient : groupedByResponsible).map((group) => {
                    const totalPcs = group.items.reduce((sum, i) => sum + (i.ordered_qty || 0), 0);
                    const totalInGroup = group.items.length || 1;
                    return (
                      <div
                        key={group.name}
                        style={{
                          border: '1px solid #E2E8F0',
                          borderRadius: 14,
                          background: '#fff',
                          overflow: 'hidden',
                          display: 'flex',
                          flexDirection: 'column',
                          boxShadow: '0 2px 8px rgba(15,23,42,0.04)',
                        }}
                      >
                        <div
                          style={{
                            padding: '12px 16px',
                            background: '#F8FAFC',
                            borderBottom: '1px solid #E2E8F0',
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            gap: 8,
                          }}
                        >
                          <div>
                            <div style={{ fontWeight: 800, fontSize: 15, color: '#0F172A' }}>{group.name}</div>
                            {trackerGroupBy === 'responsible' && (
                              <div style={{ fontSize: 11, color: '#64748B', marginTop: 1 }}>
                                Max held: {group.maxHeld}d in phase
                              </div>
                            )}
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
                            {group.redCount > 0 && (
                              <span style={{ padding: '2px 8px', borderRadius: 99, background: '#FEE2E2', color: '#B91C1C', fontSize: 11, fontWeight: 700 }}>
                                {group.redCount} critical
                              </span>
                            )}
                            {group.yellowCount > 0 && (
                              <span style={{ padding: '2px 8px', borderRadius: 99, background: '#FEF3C7', color: '#B45309', fontSize: 11, fontWeight: 700 }}>
                                {group.yellowCount} tight
                              </span>
                            )}
                            <span style={{ padding: '2px 9px', borderRadius: 99, background: '#E2E8F0', color: '#334155', fontSize: 11.5, fontWeight: 700 }}>
                              {group.items.length} PO{group.items.length === 1 ? '' : 's'} · {totalPcs} pcs
                            </span>
                          </div>
                        </div>
                        <div style={{ maxHeight: 330, overflowY: 'auto' }}>
                          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12.5px' }}>
                            <thead style={{ position: 'sticky', top: 0, background: '#fff', zIndex: 1 }}>
                              <tr style={{ borderBottom: '1px solid #E2E8F0', textAlign: 'left', color: '#64748B', fontSize: 11 }}>
                                <th style={{ padding: '8px 12px' }}>Part Number</th>
                                <th style={{ padding: '8px 10px' }}>Order Qty</th>
                                <th style={{ padding: '8px 10px' }}>{trackerGroupBy === 'customer' ? 'CDD' : 'Phase & CDD'}</th>
                                <th style={{ padding: '8px 12px', textAlign: 'right' }}>Action</th>
                              </tr>
                            </thead>
                            <tbody>
                              {group.items.map((item) => {
                                const ryg = getItemRYG(item);
                                const rygAccent = ryg === 'red' ? '#EF4444' : ryg === 'yellow' ? '#F59E0B' : '#10B981';
                                const rowBg = ryg === 'red' ? '#FEF2F2' : ryg === 'yellow' ? '#FFFBEB' : '#ECFDF5';
                                const rowBorder = ryg === 'red' ? '#FECACA' : ryg === 'yellow' ? '#FDE68A' : '#A7F3D0';
                                const badge = URGENCY_BADGES[item.urgency_bucket] || URGENCY_BADGES.on_track;
                                const progressPct = item.ordered_qty > 0 ? Math.min(100, Math.round(((item.received_qty || item.phase_completed_qty || 0) / item.ordered_qty) * 100)) : 0;
                                return (
                                  <tr
                                    key={item.id}
                                    style={{
                                      borderBottom: `1px solid ${rowBorder}`,
                                      borderLeft: `4px solid ${rygAccent}`,
                                      background: rowBg,
                                    }}
                                  >
                                    <td style={{ padding: '9px 12px' }}>
                                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, color: '#0F172A' }}>
                                        {item.is_urgent && (
                                          <span style={{ padding: '1px 5px', borderRadius: 4, background: '#FEE2E2', color: '#B91C1C', fontWeight: 800, fontSize: 10 }}>U</span>
                                        )}
                                        <span>{item.drawing_number}</span>
                                      </div>
                                      <div style={{ color: '#475569', fontSize: 11.5, marginTop: 1 }}>{item.item_name}</div>
                                      <div style={{ color: '#94A3B8', fontSize: 11, marginTop: 1 }}>
                                        PO {item.po_number}{item.line_number ? ` #${item.line_number}` : ''}
                                        {trackerGroupBy === 'responsible' ? ` · ${item.client_name}` : ''}
                                      </div>
                                    </td>
                                    <td style={{ padding: '9px 10px', whiteSpace: 'nowrap', minWidth: 82 }}>
                                      <div style={{ fontWeight: 700, color: '#0F172A' }}>{item.ordered_qty} pcs</div>
                                      <div style={{ height: 4, borderRadius: 4, background: '#E2E8F0', marginTop: 4, overflow: 'hidden', width: 64 }}>
                                        <div style={{ width: `${progressPct}%`, height: '100%', background: item.received_qty === item.ordered_qty ? '#16A34A' : '#3B82F6' }} />
                                      </div>
                                    </td>
                                    <td style={{ padding: '9px 10px', whiteSpace: 'nowrap' }}>
                                      {trackerGroupBy === 'responsible' && (
                                        <div style={{ fontSize: 11, fontWeight: 700, color: '#334155', marginBottom: 2 }}>
                                          {item.phase_name} · {item.days_in_phase ?? 0}d held
                                        </div>
                                      )}
                                      <div style={{ fontWeight: 600, color: '#0F172A' }}>{formatDDMMYYYY(item.delivery_date)}</div>
                                      <span style={{ display: 'inline-block', marginTop: 2, padding: '1px 6px', borderRadius: 99, fontSize: 10.5, fontWeight: 700, background: badge.bg, color: badge.color, border: `1px solid ${badge.border}` }}>
                                        {item.phase_is_terminal ? 'Delivered' : item.days_remaining < 0 ? `${Math.abs(item.days_remaining)}d overdue` : `${item.days_remaining}d left`}
                                      </span>
                                    </td>
                                    <td style={{ padding: '9px 12px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                                      <div style={{ display: 'inline-flex', gap: 5, alignItems: 'center' }}>
                                        {trackerGroupBy === 'responsible' && !item.phase_is_terminal && (
                                          <button
                                            type="button"
                                            onClick={() => openReminderModal(item)}
                                            title="Send Reminder"
                                            style={{ padding: '5px 7px', borderRadius: 7, border: '1px solid #FDE68A', background: '#FFFBEB', color: '#B45309', cursor: 'pointer' }}
                                          >
                                            <Bell size={12.5} />
                                          </button>
                                        )}
                                        <button
                                          type="button"
                                          onClick={() => setDetailItemId(item.id)}
                                          style={{ padding: '5px 10px', borderRadius: 7, border: '1px solid #CBD5E1', background: '#FFFFFF', color: '#1D4ED8', fontSize: 11.5, fontWeight: 600, cursor: 'pointer' }}
                                        >
                                          Details
                                        </button>
                                      </div>
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* TAB 2: AI INSIGHTS */}
          {activeTab === 'planner' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
              <div style={{ ...cardStyle, padding: '20px 22px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, marginBottom: 10 }}>
                  <div>
                    <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: '#0F172A', display: 'flex', alignItems: 'center', gap: 7 }}>
                      <Sparkles size={17} color="#7C3AED" /> AI Insights &amp; Action Plan
                    </h3>
                    <div style={{ fontSize: 11.5, color: '#64748B', marginTop: 2 }}>
                      {aiInsights?.source || 'Fact-verified analysis of live POs'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => loadAIInsights(true)}
                    disabled={loadingInsights}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '6px 11px', borderRadius: 8, border: '1px solid #CBD5E1', background: '#fff', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}
                  >
                    <RefreshCw size={13} className={loadingInsights ? 'animate-spin' : ''} /> Refresh
                  </button>
                </div>

                {loadingInsights && !aiInsights ? (
                  <div style={{ padding: 28, textAlign: 'center', color: '#64748B', fontSize: 13 }}>
                    <Loader2 size={20} className="animate-spin" /> Analyzing live PO data...
                  </div>
                ) : aiInsights ? (
                  <>
                    <div style={{ padding: '10px 12px', borderRadius: 10, background: '#F5F3FF', border: '1px solid #DDD6FE', color: '#4C1D95', fontSize: 12.5, fontWeight: 600, marginBottom: 14 }}>
                      {aiInsights.executive_summary}
                    </div>
                    {(() => {
                      const allCards = aiInsights.insights || [];
                      const sections = [
                        { key: 'delivery_risk', title: 'Delivery Risks & Urgent POs', accent: '#DC2626' },
                        { key: 'phase_stuck', title: 'Stuck in Phase / Holding Material', accent: '#D97706' },
                        { key: 'vendor_bottleneck', title: '3rd-Party Vendor Bottlenecks', accent: '#2563EB' },
                      ];
                      const categorized = sections
                        .map((sec) => ({
                          ...sec,
                          cards: allCards.filter((c) => (c.category || 'delivery_risk') === sec.key),
                        }))
                        .filter((sec) => sec.cards.length > 0);

                      if (categorized.length === 0) {
                        return (
                          <div style={{ padding: 20, textAlign: 'center', color: '#64748B', fontSize: 13 }}>
                            All open orders are on track.
                          </div>
                        );
                      }

                      return (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                          {categorized.map((sec) => (
                            <div key={sec.key}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                                <span style={{ width: 8, height: 8, borderRadius: '50%', background: sec.accent }} />
                                <span style={{ fontSize: 12.5, fontWeight: 800, color: '#0F172A', textTransform: 'uppercase', letterSpacing: '0.03em' }}>
                                  {sec.title} ({sec.cards.length})
                                </span>
                              </div>
                              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(360px, 1fr))', gap: 10 }}>
                                {sec.cards.map((card, idx) => {
                                  const isHigh = card.priority === 'HIGH';
                                  const liveItem = items.find((it) => it.id === card.primary_item_id);
                                  const sentText = formatSentAgo(liveItem?.last_reminder_sent_at || card.last_reminder_sent_at);
                                  return (
                                    <div
                                      key={`${card.primary_item_id || idx}-${idx}`}
                                      style={{
                                        padding: '12px 14px',
                                        borderRadius: 10,
                                        background: isHigh ? '#FEF2F2' : '#FFFBEB',
                                        border: `1px solid ${isHigh ? '#FECACA' : '#FDE68A'}`,
                                        display: 'flex',
                                        flexDirection: 'column',
                                        justifyContent: 'space-between',
                                      }}
                                    >
                                      <div>
                                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 5 }}>
                                          <span style={{ fontWeight: 700, fontSize: 13, color: '#0F172A' }}>{card.title}</span>
                                          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 5, flexShrink: 0 }}>
                                            {sentText && (
                                              <span style={{ padding: '2px 7px', borderRadius: 99, fontSize: 10.5, fontWeight: 700, background: '#ECFDF5', color: '#047857', border: '1px solid #A7F3D0' }}>
                                                {sentText}
                                              </span>
                                            )}
                                            <span style={{ padding: '2px 7px', borderRadius: 99, fontSize: 10.5, fontWeight: 800, background: isHigh ? '#DC2626' : '#D97706', color: '#fff' }}>
                                              {card.priority}
                                            </span>
                                          </div>
                                        </div>
                                        <p style={{ margin: '0 0 10px', fontSize: 12.5, color: '#334155', lineHeight: 1.45 }}>
                                          {card.instruction}
                                        </p>
                                        {(card.related_items || []).length > 1 && (
                                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginBottom: 10 }}>
                                            {card.related_items.map((ri) => (
                                              <button
                                                key={ri.id}
                                                type="button"
                                                onClick={() => setDetailItemId(ri.id)}
                                                style={{
                                                  padding: '3px 8px',
                                                  borderRadius: 6,
                                                  border: '1px solid #CBD5E1',
                                                  background: '#fff',
                                                  color: '#1D4ED8',
                                                  fontSize: 11,
                                                  fontWeight: 600,
                                                  cursor: 'pointer',
                                                }}
                                              >
                                                PO {ri.po_number} · {ri.drawing_number}
                                              </button>
                                            ))}
                                          </div>
                                        )}
                                      </div>
                                      {card.primary_item_id && (
                                        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6, flexWrap: 'wrap' }}>
                                          {card.vendor_id && (card.related_items || []).length > 1 ? (
                                            <button
                                              type="button"
                                              onClick={() => {
                                                setVendorFilter(String(card.vendor_id));
                                                setActiveTab('orders');
                                              }}
                                              style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '5px 10px', borderRadius: 7, border: '1px solid #CBD5E1', background: '#fff', color: '#1D4ED8', fontSize: 11.5, fontWeight: 600, cursor: 'pointer' }}
                                            >
                                              View All ({card.related_items.length})
                                            </button>
                                          ) : (
                                            <button
                                              type="button"
                                              onClick={() => setDetailItemId(card.primary_item_id)}
                                              style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '5px 10px', borderRadius: 7, border: '1px solid #CBD5E1', background: '#fff', color: '#1D4ED8', fontSize: 11.5, fontWeight: 600, cursor: 'pointer' }}
                                            >
                                              View PO
                                            </button>
                                          )}
                                          <button
                                            type="button"
                                            onClick={() => forwardInsightAlert(card)}
                                            style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '5px 10px', borderRadius: 7, border: 'none', background: '#0F172A', color: '#fff', fontSize: 11.5, fontWeight: 600, cursor: 'pointer' }}
                                          >
                                            <Send size={12} /> Forward to {card.responsible_person || 'User'}
                                          </button>
                                        </div>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          ))}
                        </div>
                      );
                    })()}
                  </>
                ) : null}
              </div>
            </div>
          )}

          {/* TAB 3: CLIENTS & VENDORS */}
          {activeTab === 'clients' && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(420px, 1fr))', gap: 18 }}>
              <div style={{ ...cardStyle, padding: '20px 22px' }}>
                <h3 style={{ margin: '0 0 12px', fontSize: 16, fontWeight: 700 }}>Clients / Parties ({summary?.client_summary?.length || 0})</h3>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                  <thead>
                    <tr style={{ borderBottom: '1px solid #E2E8F0', textAlign: 'left', color: '#64748B' }}>
                      <th style={{ padding: '8px' }}>Client</th>
                      <th style={{ padding: '8px' }}>Open Items</th>
                      <th style={{ padding: '8px' }}>Pending Qty</th>
                      <th style={{ padding: '8px' }}>Overdue</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(summary?.client_summary || []).map((c) => (
                      <tr key={c.id} onClick={() => { setClientFilter(String(c.id)); setActiveTab('orders'); }} style={{ borderBottom: '1px solid #F1F5F9', cursor: 'pointer' }}>
                        <td style={{ padding: '8px', fontWeight: 700, color: '#2563EB' }}>{c.name}</td>
                        <td style={{ padding: '8px' }}>{c.open_items}</td>
                        <td style={{ padding: '8px' }}>{c.pending_qty}</td>
                        <td style={{ padding: '8px', color: c.overdue > 0 ? '#B91C1C' : '#64748B', fontWeight: 700 }}>{c.overdue}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div style={{ ...cardStyle, padding: '20px 22px' }}>
                <h3 style={{ margin: '0 0 12px', fontSize: 16, fontWeight: 700 }}>3rd-Party Vendors ({summary?.vendor_summary?.length || 0})</h3>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                  <thead>
                    <tr style={{ borderBottom: '1px solid #E2E8F0', textAlign: 'left', color: '#64748B' }}>
                      <th style={{ padding: '8px' }}>Vendor</th>
                      <th style={{ padding: '8px' }}>Open Items</th>
                      <th style={{ padding: '8px' }}>Pending Qty</th>
                      <th style={{ padding: '8px' }}>Overdue</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(summary?.vendor_summary || []).map((v) => (
                      <tr key={v.id} onClick={() => { setVendorFilter(String(v.id)); setActiveTab('orders'); }} style={{ borderBottom: '1px solid #F1F5F9', cursor: 'pointer' }}>
                        <td style={{ padding: '8px', fontWeight: 700, color: '#0369A1' }}>{v.name}</td>
                        <td style={{ padding: '8px' }}>{v.open_items}</td>
                        <td style={{ padding: '8px' }}>{v.pending_qty}</td>
                        <td style={{ padding: '8px', color: v.overdue > 0 ? '#B91C1C' : '#64748B', fontWeight: 700 }}>{v.overdue}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 4: MANAGE PHASES & DELIVERY FEASIBILITY */}
          {activeTab === 'phases' && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(420px, 1fr))', gap: 18 }}>
              <div style={{ ...cardStyle, padding: '20px 22px' }}>
                <h3 style={{ margin: '0 0 6px', fontSize: 16, fontWeight: 700, color: '#0F172A' }}>
                  Can We Accept This New Order?
                </h3>
                <p style={{ margin: '0 0 14px', fontSize: 12.5, color: '#64748B' }}>
                  Baseline: <strong>30 working days</strong> without Painting · <strong>45 working days</strong> with Painting (skips Mondays, +1d per 5 overdue/urgent &amp; +1d per 10 normal open items).
                </p>
                <form onSubmit={handleCheckFeasibility} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 120px', gap: 10 }}>
                    <div>
                      <label style={{ fontSize: 12, fontWeight: 600, color: '#334155' }}>Drawing No. (Optional)</label>
                      <input type="text" value={plannerForm.drawing_number} onChange={(e) => setPlannerForm({ ...plannerForm, drawing_number: e.target.value })} placeholder="e.g. 560811-01" style={inputStyle} />
                    </div>
                    <div>
                      <label style={{ fontSize: 12, fontWeight: 600, color: '#334155' }}>Quantity</label>
                      <input type="number" min="1" value={plannerForm.ordered_qty} onChange={(e) => setPlannerForm({ ...plannerForm, ordered_qty: e.target.value })} style={inputStyle} />
                    </div>
                  </div>
                  <div>
                    <label style={{ fontSize: 12, fontWeight: 600, color: '#334155' }}>Client Requested Delivery Date *</label>
                    <input type="date" required value={plannerForm.requested_delivery_date} onChange={(e) => setPlannerForm({ ...plannerForm, requested_delivery_date: e.target.value })} style={inputStyle} />
                  </div>
                  <div>
                    <label style={{ fontSize: 12, fontWeight: 600, color: '#334155', display: 'block', marginBottom: 6 }}>Phases Required</label>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                      {phases.filter((p) => !p.is_terminal && p.slug !== 'ready-for-delivery').map((p) => {
                        const checked = plannerForm.phase_ids.includes(p.id);
                        return (
                          <label key={p.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '5px 9px', borderRadius: 8, border: `1px solid ${checked ? '#2563EB' : '#CBD5E1'}`, background: checked ? '#EFF6FF' : '#fff', fontSize: 12, cursor: 'pointer' }}>
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => {
                                setPlannerForm((prev) => ({
                                  ...prev,
                                  phase_ids: checked ? prev.phase_ids.filter((id) => id !== p.id) : [...prev.phase_ids, p.id],
                                }));
                              }}
                            />
                            <span>{p.name} ({p.default_lead_days}d)</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                  <button type="submit" disabled={checkingPlan} style={{ padding: '10px 16px', borderRadius: 8, border: 'none', background: '#2563EB', color: '#fff', fontWeight: 700, fontSize: 13.5, cursor: 'pointer' }}>
                    {checkingPlan ? 'Checking...' : 'Check Delivery Feasibility'}
                  </button>
                </form>

                {plannerResult && (
                  <div style={{ marginTop: 16, padding: 14, borderRadius: 10, background: plannerResult.verdict === 'FEASIBLE' ? '#ECFDF5' : plannerResult.verdict === 'TIGHT' ? '#FFFBEB' : '#FEF2F2', border: `1px solid ${plannerResult.verdict === 'FEASIBLE' ? '#A7F3D0' : plannerResult.verdict === 'TIGHT' ? '#FCD34D' : '#FCA5A5'}` }}>
                    <div style={{ fontWeight: 800, fontSize: 15, color: '#0F172A', marginBottom: 6 }}>
                      Verdict: {plannerResult.verdict} ({plannerResult.baseline_days}d baseline)
                    </div>
                    <div style={{ fontSize: 13, color: '#334155', lineHeight: 1.6 }}>
                      <div><strong>Estimated Lead Time:</strong> {plannerResult.estimated_days} working days (Available: {plannerResult.days_available}d)</div>
                      <div><strong>Suggested Earliest Delivery:</strong> {formatDDMMYYYY(plannerResult.suggested_delivery_date)}</div>
                      <div><strong>Competing Open Load:</strong> {plannerResult.competing_items_count} items ({plannerResult.priority_items_count ?? 0} overdue/urgent, {plannerResult.normal_items_count ?? 0} normal · {plannerResult.competing_pending_qty} pcs)</div>
                      {plannerResult.estimated_machining_hours !== null && (
                        <div><strong>Linked Part ({plannerResult.linked_part_number}) Machining Load:</strong> ~{plannerResult.estimated_machining_hours} hrs</div>
                      )}
                    </div>
                  </div>
                )}
              </div>

              <div style={{ ...cardStyle, padding: '20px 22px', minWidth: 0 }}>
                <h3 style={{ margin: '0 0 12px', fontSize: 16, fontWeight: 700 }}>Production &amp; Outsourced Phases</h3>
              <datalist id="po-company-users">
                {usersList.map((u) => (
                  <option key={u.id} value={u.username}>
                    {u.first_name || u.last_name ? `${u.first_name} ${u.last_name}`.trim() : u.username}
                  </option>
                ))}
              </datalist>
              <form onSubmit={handleCreatePhase} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 14, alignItems: 'center' }}>
                <input type="text" required placeholder="New phase name" value={newPhase.name} onChange={(e) => setNewPhase({ ...newPhase, name: e.target.value })} style={{ ...inputStyle, flex: '1 1 160px', minWidth: 140 }} />
                <input type="number" min="0" value={newPhase.default_lead_days} onChange={(e) => setNewPhase({ ...newPhase, default_lead_days: e.target.value })} placeholder="Days" title="Lead days" style={{ ...inputStyle, width: 70 }} />
                <input type="text" list="po-company-users" value={newPhase.default_responsible_person} onChange={(e) => setNewPhase({ ...newPhase, default_responsible_person: e.target.value })} placeholder="Default Resp. Person" style={{ ...inputStyle, flex: '1 1 140px', minWidth: 130 }} />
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
                            <input type="text" list="po-company-users" value={editPhaseForm.default_responsible_person} onChange={(e) => setEditPhaseForm({ ...editPhaseForm, default_responsible_person: e.target.value })} placeholder="Resp." style={{ ...inputStyle, width: '100%', minWidth: 90, padding: '5px 6px', fontSize: 12 }} />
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
            </div>
          )}
        </div>
      </div>

      {/* New / Edit PO Order Modal */}
      {showOrderModal && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: 16 }}>
          <div style={{ background: '#fff', borderRadius: 14, maxWidth: 660, width: '100%', maxHeight: '90vh', overflow: 'hidden', display: 'flex', flexDirection: 'column', boxShadow: '0 20px 45px rgba(15,23,42,0.2)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '18px 24px 12px', borderBottom: '1px solid #F1F5F9', flexShrink: 0 }}>
              <h3 style={{ margin: 0, fontSize: 17, fontWeight: 700 }}>{editingItem ? `Edit PO ${editingItem.po_number}` : 'New Purchase Order Item'}</h3>
              <button type="button" onClick={() => setShowOrderModal(false)} style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 4 }}><X size={18} /></button>
            </div>
            <form onSubmit={handleSaveOrder} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, overflowY: 'auto', padding: '16px 24px 22px' }}>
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
                <select value={orderForm.client} onChange={(e) => setOrderForm({ ...orderForm, client: e.target.value })} style={inputStyle}>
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
                <input type="text" required value={orderForm.drawing_number} onChange={(e) => setOrderForm({ ...orderForm, drawing_number: e.target.value })} style={inputStyle} />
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
                    <input type="text" list="po-company-users" value={orderForm.responsible_person} onChange={(e) => setOrderForm({ ...orderForm, responsible_person: e.target.value })} placeholder="e.g. Satish, Vaibhav" style={inputStyle} />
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
                                  setFeedback({ type: 'error', text: err?.response?.data?.name?.[0] || 'Could not add vendor.' });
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
                        {(step.vendors || []).length > 0 && (
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                            {(step.vendors || []).map((vid) => {
                              const vObj = vendors.find((v) => String(v.id) === String(vid));
                              return (
                                <span
                                  key={vid}
                                  style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: 4,
                                    padding: '2px 7px',
                                    borderRadius: 6,
                                    background: '#EFF6FF',
                                    border: '1px solid #BFDBFE',
                                    color: '#1D4ED8',
                                    fontSize: 11,
                                    fontWeight: 600,
                                  }}
                                >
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
                        )}
                      </div>
                      <input
                        type="text"
                        list="po-company-users"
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
                    onClick={() => handleDeleteOrder(editingItem)}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '8px 14px', borderRadius: 8, border: '1px solid #FECACA', background: '#FEF2F2', color: '#B91C1C', fontWeight: 700, cursor: 'pointer' }}
                  >
                    <Trash2 size={14} /> Delete PO Item
                  </button>
                )}
                <div style={{ display: 'flex', gap: 8 }}>
                  <button type="button" onClick={() => setShowOrderModal(false)} style={{ padding: '8px 14px', borderRadius: 8, border: '1px solid #CBD5E1', background: '#fff', cursor: 'pointer' }}>Cancel</button>
                  <button type="submit" style={{ padding: '8px 16px', borderRadius: 8, border: 'none', background: '#2563EB', color: '#fff', fontWeight: 700, cursor: 'pointer' }}>Save PO Item</button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Send Reminder Modal */}
      {reminderItem && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: 16 }}>
          <div style={{ background: '#fff', borderRadius: 14, maxWidth: 460, width: '100%', padding: '20px 24px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>Send Phase Alert — PO {reminderItem.po_number}</h3>
              <button type="button" onClick={() => setReminderItem(null)} style={{ background: 'none', border: 'none', cursor: 'pointer' }}><X size={18} /></button>
            </div>
            <p style={{ margin: '0 0 12px', fontSize: 12.5, color: '#64748B' }}>
              Phase: <strong>{reminderItem.phase_name}</strong> ({reminderItem.days_in_phase ?? 0}d in phase) · Resp: <strong>{reminderItem.responsible_person || 'Unassigned'}</strong>
            </p>
            <form onSubmit={handleSendReminder} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {usersList.length > 0 && (
                <div>
                  <label style={{ fontSize: 12, fontWeight: 600 }}>Recipient User</label>
                  <select value={reminderRecipientId} onChange={(e) => setReminderRecipientId(e.target.value)} style={inputStyle}>
                    <option value="">Auto-match "{reminderItem.responsible_person || 'Responsible'}"</option>
                    {usersList.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.first_name || u.last_name ? `${u.first_name} ${u.last_name}`.trim() : u.username} ({u.role})
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <div>
                <label style={{ fontSize: 12, fontWeight: 600 }}>Alert Message</label>
                <textarea rows={3} required value={reminderMessage} onChange={(e) => setReminderMessage(e.target.value)} style={inputStyle} />
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button type="button" onClick={() => setReminderItem(null)} style={{ padding: '7px 12px', borderRadius: 8, border: '1px solid #CBD5E1', background: '#fff', cursor: 'pointer' }}>Cancel</button>
                <button type="submit" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '7px 14px', borderRadius: 8, border: 'none', background: '#D97706', color: '#fff', fontWeight: 700, cursor: 'pointer' }}>
                  <Bell size={14} /> Send Alert
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Phase Completed Qty & Handover Modal */}
      {phaseQtyModalItem && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: 16 }}>
          <div style={{ background: '#fff', borderRadius: 14, maxWidth: 440, width: '100%', padding: '20px 24px' }}>
            <h3 style={{ margin: '0 0 6px', fontSize: 16, fontWeight: 700 }}>
              {phaseQtyModalItem.phase_name} Progress — PO {phaseQtyModalItem.po_number}
            </h3>
            <p style={{ margin: '0 0 12px', fontSize: 12.5, color: '#64748B' }}>
              {phaseQtyModalItem.drawing_number} · Completed: <strong>{phaseQtyModalItem.phase_completed_qty ?? 0} / {phaseQtyModalItem.ordered_qty}</strong> · Remaining: <strong>{Math.max(0, (phaseQtyModalItem.ordered_qty || 0) - (phaseQtyModalItem.phase_completed_qty ?? 0))}</strong>
              {phaseQtyModalItem.vendor_name ? ` · Vendor: ${phaseQtyModalItem.vendor_name}` : ''}
            </p>
            <form onSubmit={handleUpdatePhaseQty} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {(() => {
                const existing = phaseQtyModalItem.phase_completed_qty ?? 0;
                const ordered = phaseQtyModalItem.ordered_qty || 0;
                const remaining = Math.max(0, ordered - existing);
                const newTotal = existing + (Number(phaseQtyValue) || 0);
                return (
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                      <label style={{ fontSize: 12, fontWeight: 600 }}>
                        Add Completed Parts ({remaining > 0 ? `1 – ${remaining}` : '0 remaining'})
                      </label>
                      {remaining > 0 && (
                        <button
                          type="button"
                          onClick={() => handlePhaseQtyChange(String(remaining))}
                          style={{ fontSize: 11, fontWeight: 600, color: '#0F172A', background: '#F8FAFC', border: '1px solid #CBD5E1', borderRadius: 6, padding: '2px 8px', cursor: 'pointer' }}
                        >
                          Complete Remaining ({remaining})
                        </button>
                      )}
                    </div>
                    <input
                      type="number"
                      min={remaining > 0 ? 1 : 0}
                      max={remaining}
                      required
                      placeholder={remaining > 0 ? `Enter parts to add (max ${remaining})` : 'All parts completed'}
                      value={phaseQtyValue}
                      onChange={(e) => handlePhaseQtyChange(e.target.value)}
                      style={inputStyle}
                    />
                    <div style={{ marginTop: 4, fontSize: 11.5, color: newTotal > ordered ? '#B91C1C' : '#475569', fontWeight: 600 }}>
                      New total: {newTotal} / {ordered}
                    </div>
                  </div>
                );
              })()}

              {!phaseQtyModalItem.phase_is_terminal && (
                <div style={{ padding: '10px 12px', borderRadius: 10, background: handoverEnabled ? '#F5F3FF' : '#F8FAFC', border: `1px solid ${handoverEnabled ? '#DDD6FE' : '#E2E8F0'}` }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, fontWeight: 700, color: '#0F172A', cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={handoverEnabled}
                      onChange={(e) => setHandoverEnabled(e.target.checked)}
                    />
                    Hand over to next phase &amp; person
                  </label>

                  {handoverEnabled && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 10 }}>
                      <div>
                        <label style={{ fontSize: 11.5, fontWeight: 600, display: 'block', marginBottom: 3 }}>Next Phase *</label>
                        <select
                          required
                          value={handoverNextPhase}
                          onChange={(e) => setHandoverNextPhase(e.target.value)}
                          style={inputStyle}
                        >
                          <option value="">Select next phase</option>
                          {phases.map((p) => (
                            <option key={p.id} value={p.id}>{p.name}</option>
                          ))}
                        </select>
                      </div>
                      {(() => {
                        const np = phases.find((p) => String(p.id) === String(handoverNextPhase));
                        const isReady = Boolean(
                          np &&
                            (np.is_terminal ||
                              np.slug === 'ready-for-delivery' ||
                              (np.name || '').toLowerCase().includes('ready for delivery'))
                        );
                        return !isReady;
                      })() ? (
                        <>
                          <div>
                            <label style={{ fontSize: 11.5, fontWeight: 600, display: 'block', marginBottom: 3 }}>Next Responsible Person *</label>
                            <input
                              type="text"
                              required
                              placeholder="e.g. rakesh, inspector, satish"
                              value={handoverNextResp}
                              onChange={(e) => setHandoverNextResp(e.target.value)}
                              style={inputStyle}
                            />
                          </div>
                          <div>
                            <label style={{ fontSize: 11.5, fontWeight: 600, display: 'block', marginBottom: 3 }}>Vendor (if Outsourced)</label>
                            <select value={handoverVendor} onChange={(e) => setHandoverVendor(e.target.value)} style={inputStyle}>
                              <option value="">In-House (No Vendor)</option>
                              {vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
                            </select>
                          </div>
                        </>
                      ) : (
                        <div style={{ fontSize: 11.5, color: '#15803D', fontWeight: 600 }}>
                          Total Qty (Ready for Dispatch) will automatically be set to {phaseQtyModalItem.ordered_qty} / {phaseQtyModalItem.ordered_qty}.
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              <input
                type="text"
                placeholder="Remarks / Vendor note (optional)"
                value={phaseQtyRemarks}
                onChange={(e) => setPhaseQtyRemarks(e.target.value)}
                style={inputStyle}
              />
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button type="button" onClick={() => setPhaseQtyModalItem(null)} style={{ padding: '7px 12px', borderRadius: 8, border: '1px solid #CBD5E1', background: '#fff' }}>Cancel</button>
                <button type="submit" style={{ padding: '7px 14px', borderRadius: 8, border: 'none', background: '#6D28D9', color: '#fff', fontWeight: 700 }}>
                  {handoverEnabled ? 'Save & Hand Over' : 'Save Phase Qty'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Show More Info Modal */}
      {detailItem && (() => {
        const item = detailItem;
        const badge = URGENCY_BADGES[item.urgency_bucket] || URGENCY_BADGES.on_track;
        const pct = item.ordered_qty > 0 ? Math.min(100, Math.round((item.received_qty / item.ordered_qty) * 100)) : 0;
        const phaseCompleted = item.phase_completed_qty || 0;
        const phasePct = item.ordered_qty > 0 ? Math.min(100, Math.round((phaseCompleted / item.ordered_qty) * 100)) : 0;
        const daysIn = item.days_in_phase ?? 0;
        const rem = item.phase_days_remaining;
        let subText = daysIn === 0 ? 'Started today' : `Day ${daysIn}`;
        if (rem !== null && rem !== undefined) {
          if (rem < 0) subText += ` · ${Math.abs(rem)}d late`;
          else if (rem === 0) subText += ' · Due today';
          else subText += ` · ${rem}d left`;
        }
        return (
          <div style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 990, padding: 16 }}>
            <div style={{ background: '#fff', borderRadius: 16, maxWidth: 640, width: '100%', maxHeight: '90vh', overflowY: 'auto', padding: '22px 24px', boxShadow: '0 20px 45px rgba(15,23,42,0.2)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, marginBottom: 16 }}>
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <h3 style={{ margin: 0, fontSize: 17, fontWeight: 800, color: '#0F172A' }}>
                      PO {item.po_number}{item.line_number ? ` #${item.line_number}` : ''}
                    </h3>
                    {item.is_urgent && (
                      <span style={{ padding: '2px 7px', borderRadius: 6, background: '#FEE2E2', color: '#B91C1C', fontWeight: 800, fontSize: 11 }}>URGENT</span>
                    )}
                    <span style={{ padding: '2px 9px', borderRadius: 99, fontSize: 11.5, fontWeight: 700, background: badge.bg, color: badge.color, border: `1px solid ${badge.border}` }}>
                      {item.phase_is_terminal ? 'Delivered' : item.days_remaining < 0 ? `${Math.abs(item.days_remaining)}d overdue` : `${item.days_remaining}d left`}
                    </span>
                  </div>
                  <div style={{ fontSize: 13, color: '#475569', marginTop: 4, fontWeight: 500 }}>
                    {item.client_name} · <strong>{item.drawing_number}</strong> · {item.item_name}
                  </div>
                </div>
                <button type="button" onClick={() => setDetailItemId(null)} style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 4 }}><X size={18} /></button>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, padding: '12px 14px', borderRadius: 10, border: '1px solid #E2E8F0', marginBottom: 14, fontSize: 13 }}>
                <div>
                  <div style={{ fontSize: 11, fontWeight: 600, color: '#64748B' }}>Phase / Status</div>
                  <div style={{ fontWeight: 700, color: '#0F172A', marginTop: 2 }}>{item.phase_name}</div>
                  {!item.phase_is_terminal && (
                    <div style={{ fontSize: 11.5, fontWeight: item.is_phase_overdue ? 700 : 500, color: item.is_phase_overdue ? '#B91C1C' : '#64748B', marginTop: 2 }}>
                      {subText}
                    </div>
                  )}
                </div>
                <div>
                  <div style={{ fontSize: 11, fontWeight: 600, color: '#64748B' }}>Customer Delivery Date (CDD)</div>
                  <div style={{ fontWeight: 700, color: '#0F172A', marginTop: 2 }}>{formatDDMMYYYY(item.delivery_date)}</div>
                </div>
                <div>
                  <div style={{ fontSize: 11, fontWeight: 600, color: '#64748B' }}>Vendor</div>
                  <div style={{ fontWeight: 600, color: '#0F172A', marginTop: 2 }}>{item.vendor_name || 'In-House'}</div>
                </div>
                <div>
                  <div style={{ fontSize: 11, fontWeight: 600, color: '#64748B' }}>Responsible Person</div>
                  <div style={{ fontWeight: 600, color: '#0F172A', marginTop: 2 }}>{item.responsible_person || '—'}</div>
                </div>
                {(item.phase_routes || []).length > 0 && (
                  <div style={{ gridColumn: '1 / -1', paddingTop: 8, borderTop: '1px solid #F1F5F9' }}>
                    <div style={{ fontSize: 11, fontWeight: 600, color: '#64748B', marginBottom: 6 }}>Planned Phases Route</div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                      {item.phase_routes.map((r, idx) => {
                        const isCurrent = r.phase === item.current_phase;
                        return (
                          <React.Fragment key={r.id || r.phase}>
                            <span style={{
                              padding: '3px 9px',
                              borderRadius: 6,
                              fontSize: 11.5,
                              fontWeight: isCurrent ? 700 : 500,
                              background: isCurrent ? '#EFF6FF' : '#F8FAFC',
                              color: isCurrent ? '#1D4ED8' : '#334155',
                              border: `1px solid ${isCurrent ? '#BFDBFE' : '#E2E8F0'}`,
                            }}>
                              {r.step_label ? `${r.step_label} ` : ''}{r.phase_name}{r.step_label && r.vendor_name ? ` (${r.vendor_name})` : ''}
                            </span>
                            {idx < item.phase_routes.length - 1 && <span style={{ color: '#94A3B8', fontSize: 11 }}>→</span>}
                          </React.Fragment>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 14 }}>
                {(item.phase_routes || []).length > 0 ? (
                  item.phase_routes.map((r) => {
                    const ordered = item.ordered_qty || 1;
                    const completed = r.completed_qty ?? 0;
                    const entered = r.entered_qty ?? 0;
                    const active = r.active_qty ?? 0;
                    const barPct = Math.min(100, Math.round((completed / ordered) * 100));
                    const isDone = completed >= ordered;
                    const isActive = active > 0;
                    return (
                      <div
                        key={r.id || r.phase}
                        style={{
                          padding: '10px 14px',
                          borderRadius: 10,
                          background: isActive ? '#FAF5FF' : isDone ? '#F0FDF4' : '#F8FAFC',
                          border: `1px solid ${isActive ? '#E9D5FF' : isDone ? '#BBF7D0' : '#E2E8F0'}`,
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 5 }}>
                          <div>
                            <span style={{ fontSize: 13, fontWeight: 700, color: '#0F172A' }}>
                              {r.step_label ? `${r.step_label} ` : ''}{r.phase_name}
                            </span>
                            <span style={{ fontSize: 11.5, color: '#64748B', marginLeft: 8 }}>
                              {r.vendor_name || 'In-House'} · Resp: <strong>{r.responsible_person || '—'}</strong>
                            </span>
                          </div>
                          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                            {isDone ? (
                              <span style={{ padding: '2px 8px', borderRadius: 99, background: '#DCFCE7', color: '#15803D', fontSize: 11, fontWeight: 700 }}>
                                Done
                              </span>
                            ) : isActive ? (
                              <span style={{ padding: '2px 8px', borderRadius: 99, background: '#EDE9FE', color: '#6D28D9', fontSize: 11, fontWeight: 700 }}>
                                {active} in phase
                              </span>
                            ) : (
                              <span style={{ padding: '2px 8px', borderRadius: 99, background: '#F1F5F9', color: '#64748B', fontSize: 11, fontWeight: 600 }}>
                                Waiting
                              </span>
                            )}
                            <span style={{ fontSize: 13, fontWeight: 800, color: '#0F172A', minWidth: 54, textAlign: 'right' }}>
                              {completed} / {ordered}
                            </span>
                            {isActive && !item.phase_is_terminal && (
                              <button
                                type="button"
                                onClick={() => openPhaseQtyModal(item, r)}
                                style={{ padding: '3px 8px', borderRadius: 6, border: '1px solid #CBD5E1', background: '#fff', color: '#0F172A', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}
                              >
                                +Qty
                              </button>
                            )}
                          </div>
                        </div>
                        <div style={{ height: 6, borderRadius: 4, background: '#E2E8F0', overflow: 'hidden' }}>
                          <div style={{ width: `${barPct}%`, height: '100%', background: isDone ? '#16A34A' : '#7C3AED', transition: 'width 0.2s ease' }} />
                        </div>
                      </div>
                    );
                  })
                ) : (
                  <div
                    onClick={() => openPhaseQtyModal(item)}
                    title={`Click to update parts completed in ${item.phase_name}`}
                    style={{ padding: '12px 14px', borderRadius: 10, background: '#F8FAFC', border: '1px solid #E2E8F0', cursor: 'pointer' }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                      <span style={{ fontSize: 12, fontWeight: 600, color: '#64748B' }}>Phase Qty ({item.phase_name})</span>
                      <span style={{ fontSize: 14, fontWeight: 800, color: '#0F172A' }}>{phaseCompleted} / {item.ordered_qty}</span>
                    </div>
                    <div style={{ height: 6, borderRadius: 4, background: '#E2E8F0', overflow: 'hidden' }}>
                      <div style={{ width: `${phasePct}%`, height: '100%', background: phasePct === 100 ? '#16A34A' : '#7C3AED' }} />
                    </div>
                  </div>
                )}

                <div style={{ padding: '10px 14px', borderRadius: 10, background: '#F8FAFC', border: '1px solid #E2E8F0' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                    <span style={{ fontSize: 12, fontWeight: 700, color: '#0F172A' }}>Total Qty (Ready for Dispatch)</span>
                    <span style={{ fontSize: 14, fontWeight: 800, color: '#0F172A' }}>{item.received_qty} / {item.ordered_qty}</span>
                  </div>
                  <div style={{ height: 6, borderRadius: 4, background: '#E2E8F0', overflow: 'hidden' }}>
                    <div style={{ width: `${pct}%`, height: '100%', background: pct === 100 ? '#16A34A' : '#2563EB' }} />
                  </div>
                </div>
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <div>
                  {item.phase_is_terminal ? (
                    <span style={{ display: 'inline-block', padding: '7px 14px', borderRadius: 8, border: '1px solid #BBF7D0', background: '#F0FDF4', color: '#15803D', fontSize: 13, fontWeight: 700 }}>
                      Delivered ✓
                    </span>
                  ) : (item.phase_name || '').toLowerCase().includes('ready for delivery') ? (
                    <button type="button" onClick={() => handleMarkDelivered(item)} style={{ padding: '8px 16px', borderRadius: 8, border: '1px solid #BBF7D0', background: '#F0FDF4', color: '#15803D', fontSize: 13, fontWeight: 700, cursor: 'pointer' }}>
                      Mark Delivered
                    </button>
                  ) : (
                    <button type="button" onClick={() => openPhaseQtyModal(item)} style={{ padding: '8px 16px', borderRadius: 8, border: 'none', background: '#0F172A', color: '#fff', fontSize: 13, fontWeight: 700, cursor: 'pointer' }}>
                      +Phase
                    </button>
                  )}
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button type="button" onClick={() => openReminderModal(item)} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '7px 12px', borderRadius: 8, border: '1px solid #FDE68A', background: '#FFFBEB', color: '#B45309', fontSize: 12.5, fontWeight: 600, cursor: 'pointer' }}>
                    <Bell size={14} /> Remind
                  </button>
                  <button type="button" onClick={() => setHistoryItem(item)} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '7px 12px', borderRadius: 8, border: '1px solid #CBD5E1', background: '#fff', color: '#0F172A', fontSize: 12.5, fontWeight: 600, cursor: 'pointer' }}>
                    <History size={14} /> History
                  </button>
                  <button type="button" onClick={() => openEditOrder(item)} style={{ padding: '7px 12px', borderRadius: 8, border: '1px solid #CBD5E1', background: '#fff', color: '#0F172A', fontSize: 12.5, fontWeight: 600, cursor: 'pointer' }}>
                    Edit
                  </button>
                  <button type="button" onClick={() => { handleDeleteOrder(item); setDetailItemId(null); }} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '7px 12px', borderRadius: 8, border: '1px solid #FECACA', background: '#FEF2F2', color: '#B91C1C', fontSize: 12.5, fontWeight: 600, cursor: 'pointer' }}>
                    <Trash2 size={14} /> Delete
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* History Modal */}
      {historyItem && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: 16 }}>
          <div style={{ background: '#fff', borderRadius: 14, maxWidth: 520, width: '100%', maxHeight: '80vh', overflowY: 'auto', padding: '20px 24px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>Phase History — PO {historyItem.po_number}</h3>
              <button type="button" onClick={() => setHistoryItem(null)} style={{ background: 'none', border: 'none', cursor: 'pointer' }}><X size={18} /></button>
            </div>
            {(historyItem.logs || []).map((log) => (
              <div key={log.id} style={{ padding: '10px 12px', borderRadius: 8, background: '#F8FAFC', border: '1px solid #E2E8F0', marginBottom: 8, fontSize: 12.5 }}>
                <div style={{ fontWeight: 700, color: '#0F172A' }}>
                  {log.from_phase_name ? `${log.from_phase_name} → ` : ''}{log.to_phase_name || 'Updated'}
                  {log.qty_received_delta > 0 ? ` (+${log.qty_received_delta} pcs)` : ''}
                </div>
                {log.remarks && (
                  <div style={{ color: '#334155', marginTop: 3, fontWeight: 500 }}>
                    {log.remarks}
                  </div>
                )}
                <div style={{ color: '#475569', marginTop: 2 }}>
                  {log.vendor_name ? `Vendor: ${log.vendor_name} · ` : ''}
                  {log.responsible_person ? `Resp: ${log.responsible_person} · ` : ''}
                  {log.challan_ref ? `Ref: ${log.challan_ref}` : ''}
                </div>
                <div style={{ color: '#94A3B8', fontSize: 11, marginTop: 2 }}>
                  {log.changed_by_name || 'System'} · {new Date(log.changed_at).toLocaleString('en-GB')}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
