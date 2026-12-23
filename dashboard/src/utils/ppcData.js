export function getCurrentPhaseRoute(item) {
  const candidates = (item.phase_routes || []).filter((step) => step.phase === item.current_phase);
  const explicit = candidates.find((step) => step.id === item.route_id);
  if (explicit) return explicit;
  const owner = (value) => (value || '').trim().toLowerCase();
  const score = (step) => {
    const sameOwner = owner(step.responsible_person) === owner(item.responsible_person);
    const sameVendor = (step.vendor ?? null) === (item.vendor ?? null);
    return Number(sameOwner && sameVendor) * 8 + Number(sameOwner) * 4 + Number(sameVendor) * 2 + Number(step.completed_qty === item.phase_completed_qty);
  };
  return [...candidates].sort((a, b) => score(b) - score(a))[0];
}

export function summarizeCustomerOrders(items) {
  const open = items.filter((item) => !item.phase_is_terminal);
  return {
    openPOs: new Set(open.map((item) => JSON.stringify([item.client, item.po_number]))).size,
    overdue: open.filter((item) => item.days_remaining != null && item.days_remaining < 0).length,
    dueSoon: open.filter((item) => item.days_remaining != null && item.days_remaining >= 0 && item.days_remaining <= 7).length,
  };
}

function deliveryPriority(item) {
  if (item.phase_is_terminal) return 4;
  if (item.days_remaining != null && item.days_remaining < 0) return 0;
  if (item.days_remaining != null && item.days_remaining <= 7) return 1;
  if (item.is_phase_overdue) return 2;
  return 3;
}

export function compareCustomerDelivery(a, b) {
  return deliveryPriority(a) - deliveryPriority(b)
    || (a.days_remaining ?? Infinity) - (b.days_remaining ?? Infinity)
    || Number(Boolean(b.is_urgent)) - Number(Boolean(a.is_urgent))
    || a.id - b.id;
}

export function getPhaseTiming(item) {
  if (item.phase_timing) return item.phase_timing;
  const { completed } = getPhaseCompletion(item);
  const target = item.ordered_qty || 0;
  const elapsed = Number.isFinite(item.days_in_phase) ? Math.max(0, item.days_in_phase) : null;
  const remaining = item.phase_days_remaining;
  const allocated = elapsed != null && Number.isFinite(remaining) ? elapsed + remaining : null;
  const valid = allocated != null && allocated >= 0;
  const used = valid && allocated > 0 ? elapsed / allocated * 100 : null;
  const status = item.phase_is_terminal || (target > 0 && completed >= target) ? 'completed'
    : isReadyForDelivery(item) ? 'ready' : !valid ? 'unplanned'
    : remaining < 0 ? 'overdue' : remaining === 0 ? 'today'
    : used >= 75 ? 'warning' : 'normal';
  return { status, time_used_percent: used, completion_percent: target > 0 ? Math.min(100, completed / target * 100) : null,
    elapsed_days: elapsed, allocated_days: valid ? allocated : null, remaining_days: remaining, warning_percent: 75 };
}

export function getPhaseRisk(item) {
  const timing = getPhaseTiming(item);
  const days = timing.remaining_days;
  if (timing.status === 'completed') return { tone: 'delivered', label: 'Phase complete' };
  if (timing.status === 'ready') return null;
  if (timing.status === 'unplanned') return { tone: 'neutral', label: 'Not planned' };
  if (timing.status === 'overdue') return { tone: 'overdue', label: `Phase ${Math.abs(days)}d overdue` };
  if (timing.status === 'today') return { tone: 'today', label: 'Phase due today' };
  if (timing.status === 'warning') return { tone: 'soon', label: `${Math.round(timing.time_used_percent)}% time used` };
  return null;
}

export function getPhaseCompletion(item) {
  const route = getCurrentPhaseRoute(item);
  return {
    completed: route?.completed_qty ?? item.phase_completed_qty ?? 0,
    available: route?.entered_qty ?? item.ordered_qty ?? 0,
  };
}

export function isReadyForDelivery(item) {
  return item.phase_slug === 'ready-for-delivery' || (item.phase_name || '').trim().toLowerCase() === 'ready for delivery';
}

export function getDeliveryStatus(item) {
  if (item.phase_is_terminal) return { tone: 'delivered', label: 'Delivered' };
  const days = item.days_remaining;
  if (days == null) return { tone: 'neutral', label: 'CDD not set' };
  if (days < 0) return { tone: 'overdue', label: `${Math.abs(days)}d overdue` };
  if (days === 0) return { tone: 'today', label: 'Due today' };
  return { tone: days <= 7 ? 'soon' : 'neutral', label: `${days}d left` };
}

export function getOrderTone(item) {
  if (item.phase_is_terminal) return 'delivered';
  const delivery = getDeliveryStatus(item).tone;
  if (delivery !== 'neutral') return delivery;
  return isReadyForDelivery(item) ? 'ready' : 'neutral';
}

export function getPhaseAllocations(item, phases = []) {
  if (item.phase_is_terminal) return [];
  const ordered = Math.max(0, item.ordered_qty || 0);
  const readyPhase = phases.find((phase) => phase.slug === 'ready-for-delivery');
  const ready = (qty) => ({ id: readyPhase?.id ?? 'ready', name: 'Ready for Delivery', qty, ready: true });
  if (isReadyForDelivery(item)) return ordered ? [ready(ordered)] : [];
  const routes = item.phase_routes || [];
  if (routes.length) {
    const allocations = [];
    let entered = ordered;
    for (const step of routes) {
      const completed = Math.min(entered, Math.max(0, step.completed_qty || 0));
      if (entered > completed) allocations.push({ id: step.phase, name: step.step_label ? `${step.step_label} ${step.phase_name}` : step.phase_name, qty: entered - completed, ...(step.id != null ? { routeId: step.id } : {}) });
      entered = completed;
    }
    if (entered > 0) allocations.push(ready(entered));
    return allocations;
  }
  const completed = Math.min(ordered, Math.max(0, item.phase_completed_qty || 0));
  const allocations = [];
  if (ordered > completed) allocations.push({ id: item.current_phase, name: item.phase_name || 'Phase not set', qty: ordered - completed });
  if (completed > 0) allocations.push({ id: 'unrecorded', name: 'Next phase not recorded', qty: completed });
  return allocations;
}

export function matchesDeliveryFilter(item, filter, phases) {
  if (!filter) return true;
  if (item.phase_is_terminal) return filter === 'delivered';
  const days = item.days_remaining;
  if (filter === 'open') return true;
  if (filter === 'overdue') return days != null && days < 0;
  if (filter === 'today') return days === 0;
  if (filter === 'due_7') return days != null && days > 0 && days <= 7;
  if (filter === 'ready') return getPhaseAllocations(item, phases).some((entry) => entry.ready && entry.qty > 0);
  return true;
}

export function summarizeDeliveryOverview(items, phases) {
  const open = items.filter((item) => !item.phase_is_terminal);
  const ready = open.flatMap((item) => getPhaseAllocations(item, phases)).filter((entry) => entry.ready);
  return {
    open: open.length,
    ordered: open.reduce((sum, item) => sum + (item.ordered_qty || 0), 0),
    overdue: open.filter((item) => matchesDeliveryFilter(item, 'overdue', phases)).length,
    today: open.filter((item) => matchesDeliveryFilter(item, 'today', phases)).length,
    next7: open.filter((item) => matchesDeliveryFilter(item, 'due_7', phases)).length,
    ready: open.filter((item) => matchesDeliveryFilter(item, 'ready', phases)).length,
    readyQty: ready.reduce((sum, entry) => sum + entry.qty, 0),
  };
}

export function getPhaseAllowance(item, phases = []) {
  if (Number.isFinite(item.days_in_phase) && Number.isFinite(item.phase_days_remaining)) {
    const allowance = item.days_in_phase + item.phase_days_remaining;
    return allowance >= 0 ? allowance : null;
  }
  const phase = phases.find((entry) => entry.id === item.current_phase);
  const route = getCurrentPhaseRoute(item);
  const lead = route?.lead_days ?? phase?.default_lead_days ?? route?.phase_lead_days;
  return Number.isFinite(lead) && (lead > 0 || (route?.lead_days === 0)) ? lead : null;
}

export function buildPPCAnalytics(items, phases = []) {
  const open = items.filter((entry) => !entry.phase_is_terminal);
  const customers = new Map();
  const people = new Map();
  const aging = new Map();
  const vendors = new Map();
  const weeks = Array.from({ length: 4 }, (_, index) => ({ name: index === 0 ? 'Today - 6d' : `${index * 7} - ${index * 7 + 6}d`, items: 0, pieces: 0 }));
  const overdueAging = [
    { name: '1-3 days', min: 1, max: 3, items: 0, pieces: 0 },
    { name: '4-7 days', min: 4, max: 7, items: 0, pieces: 0 },
    { name: '8-14 days', min: 8, max: 14, items: 0, pieces: 0 },
    { name: '15+ days', min: 15, max: Infinity, items: 0, pieces: 0 },
  ];
  let missingRoutes = 0;
  let missingCDD = 0;
  let unrecordedPieces = 0;
  let activeSteps = 0;
  let assignedSteps = 0;
  const blank = (name) => ({ name, overdue: 0, today: 0, soon: 0, later: 0, unknown: 0, total: 0 });
  const bucket = (item) => {
    const days = item.days_remaining;
    if (days == null) return 'unknown';
    if (days < 0) return 'overdue';
    if (days === 0) return 'today';
    if (days <= 7) return 'soon';
    return 'later';
  };
  for (const item of open) {
    const status = bucket(item);
    const client = item.client_name || 'Unassigned customer';
    if (!customers.has(client)) customers.set(client, blank(client));
    customers.get(client)[status] += 1;
    customers.get(client).total += 1;
    const days = item.days_remaining;
    if (days == null) missingCDD += 1;
    if (days != null && days >= 0 && days < 28) {
      weeks[Math.floor(days / 7)].items += 1;
      weeks[Math.floor(days / 7)].pieces += item.ordered_qty || 0;
    }
    if (days != null && days < 0) {
      const group = overdueAging.find((entry) => -days >= entry.min && -days <= entry.max);
      group.items += 1;
      group.pieces += item.ordered_qty || 0;
    }
    const routes = item.phase_routes || [];
    if (!routes.length) missingRoutes += 1;
    for (const allocation of getPhaseAllocations(item, phases)) {
      if (allocation.id === 'unrecorded') { unrecordedPieces += allocation.qty; continue; }
      if (allocation.ready) continue;
      const route = routes.find((step) => allocation.routeId != null ? step.id === allocation.routeId : step.phase === allocation.id);
      const owner = (route ? route.responsible_person : item.responsible_person)?.trim();
      activeSteps += 1;
      if (owner) assignedSteps += 1;
      const name = owner || 'Unassigned';
      if (!people.has(name)) people.set(name, blank(name));
      people.get(name)[status] += allocation.qty;
      people.get(name).total += allocation.qty;
    }
    if (isReadyForDelivery(item)) continue;
    const phase = item.phase_name || 'Phase not set';
    const held = Number.isFinite(item.days_in_phase) ? Math.max(0, item.days_in_phase) : null;
    if (held != null) {
      if (!aging.has(phase)) aging.set(phase, { name: phase, totalDays: 0, maxDays: 0, count: 0, overdue: 0, comparableDays: 0, plannedDays: 0, plannedCount: 0, orderIds: [] });
      const entry = aging.get(phase);
      entry.totalDays += held;
      entry.maxDays = Math.max(entry.maxDays, held);
      entry.count += 1;
      if (getPhaseRisk(item)?.tone === 'overdue') entry.overdue += 1;
      const allowance = getPhaseAllowance(item, phases);
      if (allowance != null) {
        entry.plannedDays += allowance;
        entry.comparableDays += held;
        entry.plannedCount += 1;
        entry.orderIds.push(item.id);
      }
    }
    const currentRoute = getCurrentPhaseRoute(item);
    const outsourced = currentRoute
      ? currentRoute.is_outsourced || currentRoute.vendor || currentRoute.vendors?.length
      : item.is_outsourced;
    if (outsourced) {
      const names = currentRoute?.vendor_names?.length ? currentRoute.vendor_names.join(', ') : currentRoute?.vendor_name || item.vendor_name || 'Vendor not assigned';
      if (!vendors.has(names)) vendors.set(names, { name: names, items: 0, maxDays: null, ageCount: 0, phaseOverdue: 0, cddOverdue: 0, owners: new Set(), orderIds: [] });
      const vendor = vendors.get(names);
      vendor.items += 1;
      vendor.orderIds.push(item.id);
      if (held != null) { vendor.maxDays = Math.max(vendor.maxDays ?? 0, held); vendor.ageCount += 1; }
      if (getPhaseRisk(item)?.tone === 'overdue') vendor.phaseOverdue += 1;
      if (days != null && days < 0) vendor.cddOverdue += 1;
      vendor.owners.add((currentRoute ? currentRoute.responsible_person : item.responsible_person)?.trim() || 'Unassigned');
    }
  }
  const ageRows = [...aging.values()].map((entry) => ({
    ...entry,
    avgDays: Math.round(entry.totalDays / entry.count * 10) / 10,
    avgComparableDays: entry.plannedCount ? Math.round(entry.comparableDays / entry.plannedCount * 10) / 10 : null,
    avgAllowedDays: entry.plannedCount ? Math.round(entry.plannedDays / entry.plannedCount * 10) / 10 : null,
  })).sort((a, b) => (b.avgComparableDays - b.avgAllowedDays) - (a.avgComparableDays - a.avgAllowedDays) || b.maxDays - a.maxDays);
  return {
    openCount: open.length,
    customers: [...customers.values()].sort((a, b) => b.overdue - a.overdue || b.total - a.total || a.name.localeCompare(b.name)),
    people: [...people.values()].sort((a, b) => b.total - a.total || a.name.localeCompare(b.name)),
    weeks,
    overdueAging,
    overdueCount: overdueAging.reduce((sum, entry) => sum + entry.items, 0),
    aging: ageRows,
    phaseComparison: ageRows.filter((entry) => entry.plannedCount > 0),
    unplannedPhases: ageRows.reduce((sum, entry) => sum + entry.count - entry.plannedCount, 0),
    vendors: [...vendors.values()].map((entry) => ({ ...entry, owners: [...entry.owners].sort().join(', ') })).sort((a, b) => b.cddOverdue - a.cddOverdue || (b.maxDays ?? -1) - (a.maxDays ?? -1) || b.items - a.items),
    missingRoutes,
    missingCDD,
    unrecordedPieces,
    activeSteps,
    assignedSteps,
  };
}


export function groupSearchResults(items, query) {
  const normalize = (value) => (value || '').replace(/[\s-]+/g, '').toLowerCase();
  const needle = normalize(query);
  const isPersonSearch = Boolean(needle) && items.some((item) => [item.responsible_person, ...(item.phase_routes || []).map((step) => step.responsible_person)].some((name) => normalize(name).includes(needle)));
  const active = items.filter((item) => !item.phase_is_terminal);
  const delivered = items.filter((item) => item.phase_is_terminal);
  if (isPersonSearch) active.sort(compareOrderPriority);
  return { active, delivered, isPersonSearch };
}


export function compareOrderPriority(a, b) {
  if (Boolean(a.phase_is_terminal) !== Boolean(b.phase_is_terminal)) return a.phase_is_terminal ? 1 : -1;
  const priority = (item) => {
    const tones = [getDeliveryStatus(item).tone, getPhaseRisk(item)?.tone];
    if (tones.includes('overdue')) return 0;
    if (tones.includes('today')) return 1;
    if (tones.includes('soon')) return 2;
    return item.is_urgent ? 3 : 4;
  };
  const deadline = (item) => {
    const timing = getPhaseTiming(item);
    const phaseDays = ['normal', 'warning', 'today', 'overdue'].includes(timing.status) && Number.isFinite(timing.remaining_days) ? timing.remaining_days : Infinity;
    return Math.min(Number.isFinite(item.days_remaining) ? item.days_remaining : Infinity, phaseDays);
  };
  return priority(a) - priority(b) || deadline(a) - deadline(b) || Number(Boolean(b.is_urgent)) - Number(Boolean(a.is_urgent));
}

export function filterOrderEntries(items, { status = 'open', phase = '', timing = '', urgent = false } = {}) {
  return items.filter((item) => {
    if (phase && String(item.current_phase) !== String(phase)) return false;
    if (urgent && !item.is_urgent) return false;
    if (timing && getPhaseTiming(item).status !== timing) return false;
    if (status === 'all') return true;
    if (status === 'delivered') return Boolean(item.phase_is_terminal);
    if (item.phase_is_terminal) return false;
    if (status === 'overdue') return item.days_remaining != null && item.days_remaining < 0;
    if (status === 'today') return item.days_remaining === 0;
    if (status === 'soon') return item.days_remaining > 0 && item.days_remaining <= 7;
    if (status === 'ready') return getPhaseAllocations(item).some((entry) => entry.ready && entry.qty > 0);
    return true;
  });
}
