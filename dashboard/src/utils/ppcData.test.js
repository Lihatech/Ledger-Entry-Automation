import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPPCAnalytics, getPhaseAllowance, getPhaseAllocations, summarizeDeliveryOverview, getPhaseRisk, getPhaseTiming, getOrderTone, groupSearchResults, filterOrderEntries, compareOrderPriority, getCurrentPhaseRoute } from './ppcData.js';

const item = (id, fields = {}) => ({ id, client_name: 'Customer A', current_phase: 1, phase_name: 'CNC', ordered_qty: 10, days_in_phase: 2, ...fields });

test('overdue bands include each boundary once and exclude today and completed deliveries', () => {
  const days = [-1, -3, -4, -7, -8, -14, -15, -35, 0, 1, null];
  const data = buildPPCAnalytics([...days.map((days_remaining, index) => item(index, { days_remaining })), item(99, { days_remaining: -20, phase_is_terminal: true })]);
  assert.deepEqual(data.overdueAging.map((row) => row.items), [2, 2, 2, 2]);
  assert.equal(data.overdueCount, 8);
  assert.equal(data.overdueAging.reduce((sum, row) => sum + row.pieces, 0), 80);
  assert.equal(data.openCount, 11);
});

test('unknown CDDs remain separate from later commitments and cannot enter the upcoming schedule', () => {
  const days = [-1, 0, 6, 7, 13, 14, 20, 21, 27, 28, null];
  const data = buildPPCAnalytics(days.map((days_remaining, index) => item(index, { days_remaining })));
  assert.deepEqual(data.weeks.map((row) => row.items), [2, 2, 2, 2]);
  assert.equal(data.customers[0].unknown, 1);
  assert.equal(data.customers[0].later, 6);
  assert.equal(data.missingCDD, 1);
});

test('planned allowance uses the recorded deadline, supports a zero-day allowance and has an explicit fallback', () => {
  assert.equal(getPhaseAllowance(item(1, { days_in_phase: 8, phase_days_remaining: -5 })), 3);
  assert.equal(getPhaseAllowance(item(1, { days_in_phase: 0, phase_days_remaining: 0 })), 0);
  assert.equal(getPhaseAllowance(item(1), [{ id: 1, default_lead_days: 5 }]), 5);
  assert.equal(getPhaseAllowance(item(1), [{ id: 1, default_lead_days: 0 }]), null);
  assert.equal(getPhaseAllowance(item(1, { days_in_phase: 1, phase_days_remaining: -4 })), null);
});

test('age and allowance averages use exactly the same comparable records', () => {
  const data = buildPPCAnalytics([
    item(1, { days_in_phase: 8, phase_days_remaining: -5 }),
    item(2, { days_in_phase: 2, phase_routes: [{ phase: 1, phase_name: 'CNC', completed_qty: 0, phase_lead_days: 5 }] }),
    item(3, { days_in_phase: 100 }),
  ]);
  const phase = data.phaseComparison[0];
  assert.equal(phase.count, 3);
  assert.equal(phase.plannedCount, 2);
  assert.equal(phase.avgComparableDays, 5);
  assert.equal(phase.avgAllowedDays, 4);
  assert.equal(phase.maxDays, 100);
  assert.equal(data.unplannedPhases, 1);
});

test('partial batches assign active quantities to each route owner without counting completed phases', () => {
  const batch = item(1, { ordered_qty: 100, days_remaining: 16, phase_routes: [
    { phase: 1, phase_name: 'Pattern', completed_qty: 50, responsible_person: 'Rakesh' },
    { phase: 2, phase_name: 'Casting', completed_qty: 25, responsible_person: 'Inspector' },
    { phase: 3, phase_name: 'Roughing', completed_qty: 25, responsible_person: 'Shahid' },
  ] });
  const data = buildPPCAnalytics([batch]);
  assert.equal(data.people.find((row) => row.name === 'Rakesh').total, 50);
  assert.equal(data.people.find((row) => row.name === 'Inspector').total, 25);
  assert(!data.people.some((row) => row.name === 'Shahid'));
  assert.equal(data.activeSteps, 2);
  assert.equal(data.assignedSteps, 2);
  assert.equal(getPhaseAllocations(batch).reduce((sum, row) => sum + row.qty, 0), 100);
  assert.equal(summarizeDeliveryOverview([batch]).readyQty, 25);
});

test('vendor follow-up groups multi-vendor assignments once and excludes ready, delivered and in-house work', () => {
  const data = buildPPCAnalytics([
    item(1, { days_in_phase: 12, phase_days_remaining: -9, days_remaining: -1, phase_routes: [{ phase: 1, phase_name: 'CNC', completed_qty: 0, is_outsourced: true, vendor_names: ['Vendor A', 'Vendor B'], responsible_person: 'Rakesh' }] }),
    item(2, { is_outsourced: true, vendor_name: 'Vendor C', days_in_phase: 4, responsible_person: 'Inspector' }),
    item(3, { is_outsourced: true, vendor_name: 'Old vendor', phase_routes: [{ phase: 1, phase_name: 'CNC', completed_qty: 0, is_outsourced: false, vendors: [] }] }),
    item(4, { is_outsourced: true, phase_name: 'Ready for Delivery' }),
    item(5, { is_outsourced: true, phase_is_terminal: true }),
  ]);
  assert.equal(data.vendors.length, 2);
  const group = data.vendors.find((row) => row.name === 'Vendor A, Vendor B');
  assert.equal(group.items, 1);
  assert.equal(group.maxDays, 12);
  assert.equal(group.phaseOverdue, 1);
  assert.equal(group.cddOverdue, 1);
  assert.equal(group.owners, 'Rakesh');
});

test('missing vendor age remains unknown instead of displaying zero days', () => {
  const data = buildPPCAnalytics([item(1, { is_outsourced: true, days_in_phase: null })]);
  assert.equal(data.vendors[0].maxDays, null);
  assert.equal(data.vendors[0].ageCount, 0);
});

test('completeness counts only active allocations, and an empty scope stays empty', () => {
  const data = buildPPCAnalytics([
    item(1, { days_remaining: 10, phase_routes: [{ phase: 1, phase_name: 'CNC', completed_qty: 5, responsible_person: 'Rakesh' }, { phase: 2, phase_name: 'QC', completed_qty: 0, responsible_person: ' ' }] }),
    item(2, { days_remaining: null }),
  ]);
  assert.equal(data.missingRoutes, 1);
  assert.equal(data.missingCDD, 1);
  assert.equal(data.assignedSteps, 1);
  assert.equal(data.activeSteps, 3);
  const empty = buildPPCAnalytics([]);
  assert.equal(empty.openCount, 0);
  assert.equal(empty.activeSteps, 0);
  assert.deepEqual(empty.vendors, []);
  assert.deepEqual(empty.phaseComparison, []);
});


test('phase warning is proportional to the individual plan and independent of CDD row colour', () => {
  const long = item(1, { days_in_phase: 8, phase_days_remaining: 2, days_remaining: 20 });
  assert.equal(getPhaseRisk(long).tone, 'soon');
  assert.equal(getPhaseTiming(long).time_used_percent, 80);
  assert.equal(getOrderTone(long), 'neutral');
  assert.equal(getPhaseRisk(item(2, { days_in_phase: 2, phase_days_remaining: 2 })), null);
  assert.equal(getPhaseRisk(item(3, { days_in_phase: 3, phase_days_remaining: 1 })).tone, 'soon');
});

test('deadline, completion, zero-day and unplanned states override percentage', () => {
  assert.equal(getPhaseRisk(item(1, { phase_days_remaining: 0 })).tone, 'today');
  assert.equal(getPhaseRisk(item(2, { days_in_phase: 5, phase_days_remaining: -1 })).tone, 'overdue');
  assert.equal(getPhaseRisk(item(3, { phase_completed_qty: 10, phase_days_remaining: -1 })).tone, 'delivered');
  assert.equal(getPhaseRisk(item(4)).label, 'Not planned');
  const sameDay = getPhaseTiming(item(5, { days_in_phase: 0, phase_days_remaining: 0 }));
  assert.equal(sameDay.status, 'today');
  assert.equal(sameDay.time_used_percent, null);
});


test('chart PO drilldowns retain the exact comparison cohort and complete vendor group', () => {
  const records = [
    item(1, { days_in_phase: 8, phase_days_remaining: -4, is_outsourced: true, vendor_name: 'Surface Works' }),
    item(2, { days_in_phase: 2, phase_days_remaining: 4, is_outsourced: true, vendor_name: 'Surface Works' }),
    item(3, { days_in_phase: 12, is_outsourced: true, vendor_name: 'Surface Works' }),
    item(4, { days_in_phase: null, is_outsourced: true, vendor_name: 'Surface Works' }),
    item(5, { days_in_phase: 50, phase_days_remaining: -40, phase_is_terminal: true, is_outsourced: true, vendor_name: 'Surface Works' }),
    item(6, { days_in_phase: 30, phase_name: 'Ready for Delivery', is_outsourced: true, vendor_name: 'Surface Works' }),
  ];
  const data = buildPPCAnalytics(records);
  const phase = data.phaseComparison[0];
  assert.deepEqual(phase.orderIds, [1, 2]);
  assert.equal(phase.plannedCount, phase.orderIds.length);
  assert.equal(phase.avgComparableDays, 5);
  assert.equal(phase.avgAllowedDays, 5);
  const vendor = data.vendors[0];
  assert.deepEqual(vendor.orderIds, [1, 2, 3, 4]);
  assert.equal(vendor.items, vendor.orderIds.length);
  assert.equal(vendor.maxDays, 12);
  assert.equal(records.find((record) => record.id === 3).days_in_phase, vendor.maxDays);
});


test('person searches prioritize overdue, today, approaching deadline and normal work', () => {
  const owner = (id, fields) => item(id, { responsible_person: 'Rakesh Patil', days_remaining: 20, ...fields });
  const rows = [owner(1, {}), owner(2, { days_remaining: 3 }), owner(3, { days_remaining: 0 }),
    owner(4, { days_remaining: -2 }), owner(5, { days_remaining: -10 }),
    owner(6, { phase_timing: { status: 'overdue', remaining_days: -5 } }),
    owner(7, { phase_timing: { status: 'today', remaining_days: 0 } }),
    owner(8, { phase_timing: { status: 'warning', remaining_days: 2, time_used_percent: 80 } })];
  const result = groupSearchResults(rows, ' rakesh-patil ');
  assert.equal(result.isPersonSearch, true);
  assert.deepEqual(result.active.map((row) => row.id), [5, 6, 4, 3, 7, 8, 2, 1]);
  assert.deepEqual(rows.map((row) => row.id), [1, 2, 3, 4, 5, 6, 7, 8]);
});

test('delivered orders are separated even with old overdue deadlines and person matches only on routes', () => {
  const rows = [item(1, { phase_is_terminal: true, days_remaining: -100, responsible_person: 'Rakesh' }),
    item(2, { days_remaining: 0, phase_routes: [{ phase: 1, responsible_person: 'Rakesh' }] }),
    item(3, { days_remaining: -2, responsible_person: 'Rakesh' })];
  const result = groupSearchResults(rows, 'rakesh');
  assert.equal(result.isPersonSearch, true);
  assert.deepEqual(result.active.map((row) => row.id), [3, 2]);
  assert.deepEqual(result.delivered.map((row) => row.id), [1]);
});

test('identifier searches retain exact-match order among active entries', () => {
  const rows = [item(1, { days_remaining: 10 }), item(2, { days_remaining: -3 }), item(3, { phase_is_terminal: true })];
  const result = groupSearchResults(rows, 'PO-26-7100');
  assert.equal(result.isPersonSearch, false);
  assert.deepEqual(result.active.map((row) => row.id), [1, 2]);
  assert.deepEqual(result.delivered.map((row) => row.id), [3]);
});


test('Orders table filters distinguish today, next seven days, ready and delivered', () => {
  const rows = [item(1, { days_remaining: -1 }), item(2, { days_remaining: 0 }),
    item(3, { days_remaining: 7 }), item(4, { days_remaining: 8 }),
    item(5, { days_remaining: -9, phase_is_terminal: true }),
    item(6, { days_remaining: 4, phase_name: 'Ready for Delivery' }),
    item(7, { days_remaining: 20, phase_routes: [{ phase: 1, completed_qty: 3 }] })];
  const ids = (status) => filterOrderEntries(rows, { status }).map((row) => row.id);
  assert.deepEqual(ids('open'), [1, 2, 3, 4, 6, 7]);
  assert.deepEqual(ids('overdue'), [1]);
  assert.deepEqual(ids('today'), [2]);
  assert.deepEqual(ids('soon'), [3, 6]);
  assert.deepEqual(ids('ready'), [6, 7]);
  assert.deepEqual(ids('delivered'), [5]);
  assert.deepEqual(ids('all'), [1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual([...rows].sort(compareOrderPriority).slice(-1).map((row) => row.id), [5]);
});

test('Orders table combines phase, timing and urgent filters without altering source records', () => {
  const rows = [item(1, { current_phase: 2, is_urgent: true, phase_timing: { status: 'warning' } }),
    item(2, { current_phase: 2, is_urgent: false, phase_timing: { status: 'warning' } }),
    item(3, { current_phase: 1, is_urgent: true, phase_timing: { status: 'warning' } }),
    item(4, { current_phase: 2, is_urgent: true, phase_timing: { status: 'normal' } })];
  const result = filterOrderEntries(rows, { status: 'open', phase: '2', timing: 'warning', urgent: true });
  assert.deepEqual(result.map((row) => row.id), [1]);
  assert.equal(rows.length, 4);
});


test('sequential vendor substeps retain distinct quantities, owners and current vendor', () => {
  const order = item(1, { ordered_qty: 100, vendor: 20, responsible_person: 'Second Owner', phase_completed_qty: 5,
    phase_routes: [
      { id: 11, phase: 1, phase_name: 'Casting', step_label: '1.1', completed_qty: 40, vendor: 10, vendor_names: ['First Foundry'], responsible_person: 'First Owner', is_outsourced: true },
      { id: 12, phase: 1, phase_name: 'Casting', step_label: '1.2', completed_qty: 5, vendor: 20, vendor_names: ['Second Foundry'], responsible_person: 'Second Owner', is_outsourced: true, lead_days: 7 },
    ] });
  assert.equal(getCurrentPhaseRoute(order).id, 12);
  const allocations = getPhaseAllocations(order);
  assert.deepEqual(allocations.filter((entry) => !entry.ready).map((entry) => [entry.routeId, entry.qty]), [[11, 60], [12, 35]]);
  assert.equal(allocations.reduce((sum, entry) => sum + entry.qty, 0), 100);
  const data = buildPPCAnalytics([order]);
  assert.equal(data.people.find((row) => row.name === 'First Owner').total, 60);
  assert.equal(data.people.find((row) => row.name === 'Second Owner').total, 35);
  assert.equal(data.vendors[0].name, 'Second Foundry');
});
