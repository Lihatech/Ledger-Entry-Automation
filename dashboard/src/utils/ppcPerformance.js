import { getCurrentPhaseRoute, getPhaseAllocations, getPhaseTiming } from './ppcData.js';

const severity = { red: 0, yellow: 1, unknown: 2, green: 3 };
export function buildPendingPerformance(items, phases = []) {
  const people = new Map();
  const assignments = [];
  const pendingPOs = new Set();
  let readyQty = 0;
  let untrackedQty = 0;
  for (const item of items) {
    if (item.phase_is_terminal) continue;
    const current = getCurrentPhaseRoute(item);
    for (const allocation of getPhaseAllocations(item, phases)) {
      if (allocation.ready) { readyQty += allocation.qty; continue; }
      if (allocation.id === 'unrecorded') { untrackedQty += allocation.qty; continue; }
      const route = (item.phase_routes || []).find((step) => allocation.routeId != null ? step.id === allocation.routeId : step.phase === allocation.id);
      const name = (route ? route.responsible_person : item.responsible_person)?.trim() || 'Unassigned';
      const key = name.toLowerCase();
      const cdd = item.days_remaining == null ? 'unknown' : item.days_remaining < 0 ? 'red' : item.days_remaining <= 7 ? 'yellow' : 'green';
      const timing = (!route && allocation.id === item.current_phase) || route === current ? getPhaseTiming(item) : { status: 'unplanned' };
      const health = cdd === 'red' || timing.status === 'overdue' ? 'red'
        : cdd === 'yellow' || ['warning', 'today'].includes(timing.status) ? 'yellow'
        : cdd === 'unknown' || timing.status === 'unplanned' || name === 'Unassigned' ? 'unknown' : 'green';
      if (!people.has(key)) people.set(key, { key, name, unassigned: name === 'Unassigned', pos: new Map(), lines: new Set(), qty: 0,
        green: 0, yellow: 0, red: 0, unknown: 0, healthGreen: 0, healthYellow: 0, healthRed: 0, healthUnknown: 0, unknownPhaseQty: 0 });
      const person = people.get(key);
      const poKey = JSON.stringify([item.client ?? item.client_name, item.po_number ?? item.id]);
      pendingPOs.add(poKey);
      const prior = person.pos.get(poKey);
      if (!prior || severity[health] < severity[prior]) person.pos.set(poKey, health);
      person.lines.add(item.id);
      person.qty += allocation.qty;
      person[cdd] += allocation.qty;
      if (timing.status === 'unplanned') person.unknownPhaseQty += allocation.qty;
      assignments.push({ key: `${item.id}:${allocation.routeId ?? allocation.id}`, personKey: key, person: name,
        itemId: item.id, po: item.po_number, line: item.line_number, customer: item.client_name, phase: allocation.name,
        qty: allocation.qty, cdd, health, deliveryDate: item.delivery_date, phaseStatus: timing.status });
    }
  }
  const rows = [...people.values()].map((person) => {
    for (const state of person.pos.values()) person[`health${state[0].toUpperCase()}${state.slice(1)}`] += 1;
    const indicator = person.healthRed ? 'red' : person.healthYellow ? 'yellow' : person.healthUnknown ? 'unknown' : 'green';
    const { pos, lines, ...metrics } = person;
    return { ...metrics, pending_pos: pos.size, pending_lines: lines.size, indicator };
  }).sort((a, b) => severity[a.indicator] - severity[b.indicator] || b.healthRed - a.healthRed || b.healthYellow - a.healthYellow || b.pending_pos - a.pending_pos || a.name.localeCompare(b.name));
  return { people: rows, assignments, pending_pos: pendingPOs.size,
    active_qty: rows.reduce((sum, person) => sum + person.qty, 0), ready_qty: readyQty, untracked_qty: untrackedQty,
    people_count: rows.filter((person) => !person.unassigned).length,
    unassigned_qty: rows.filter((person) => person.unassigned).reduce((sum, person) => sum + person.qty, 0),
    red_people: rows.filter((person) => !person.unassigned && person.indicator === 'red').length };
}
