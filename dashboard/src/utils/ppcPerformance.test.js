import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPendingPerformance } from './ppcPerformance.js';
const order = (id, fields = {}) => ({ id, client: 1, po_number: `PO-${id}`, current_phase: 1, phase_name: 'CNC',
  ordered_qty: 100, phase_completed_qty: 0, responsible_person: 'Rakesh', days_remaining: 15,
  phase_timing: { status: 'normal', remaining_days: 4 }, ...fields });

test('CDD quantity has exactly GYR with today through day seven yellow and unknown dates separate', () => {
  const data = buildPendingPerformance([-1, 0, 7, 8, null].map((days_remaining, index) => order(index, { days_remaining })));
  const person = data.people[0];
  assert.deepEqual([person.red, person.yellow, person.green, person.unknown], [100, 200, 100, 100]);
  assert.equal(person.qty, 500);
  assert.equal(person.healthRed, 1);
  assert.equal(person.healthYellow, 2);
  assert.equal(person.indicator, 'red');
});

test('person health combines own phase timing with CDD while CDD quantity remains independent', () => {
  const data = buildPendingPerformance([order(1, { phase_timing: { status: 'overdue', remaining_days: -1 } }),
    order(2, { phase_timing: { status: 'warning', time_used_percent: 80 } })]);
  assert.equal(data.people[0].green, 200);
  assert.equal(data.people[0].healthRed, 1);
  assert.equal(data.people[0].healthYellow, 1);
});

test('one person with several lines and phases of the same PO counts one pending PO at its worst status', () => {
  const data = buildPendingPerformance([order(1, { po_number: 'SHARED', days_remaining: 10 }),
    order(2, { po_number: 'SHARED', responsible_person: ' rakesh ', days_remaining: -3 })]);
  assert.equal(data.people.length, 1);
  assert.equal(data.people[0].pending_pos, 1);
  assert.equal(data.people[0].healthRed, 1);
  assert.equal(data.people[0].healthGreen, 0);
  assert.equal(data.people[0].qty, 200);
});

test('partial lots conserve quantity across owners and exclude ready stock and delivered orders', () => {
  const data = buildPendingPerformance([order(1, { phase_routes: [
    { id: 11, phase: 1, phase_name: 'CNC', responsible_person: 'Rakesh', completed_qty: 40 },
    { id: 12, phase: 2, phase_name: 'Painting', responsible_person: 'Priya', completed_qty: 10 },
  ] }), order(2, { phase_name: 'Ready for Delivery' }), order(3, { phase_is_terminal: true })]);
  assert.equal(data.active_qty, 90);
  assert.equal(data.ready_qty, 110);
  assert.equal(data.people.find((person) => person.name === 'Rakesh').qty, 60);
  assert.equal(data.people.find((person) => person.name === 'Priya').qty, 30);
  assert.equal(data.people.find((person) => person.name === 'Priya').indicator, 'unknown');
  assert.equal(data.pending_pos, 1);
});

test('unknown phase plans do not manufacture healthy assignments', () => {
  const data = buildPendingPerformance([order(1, { phase_timing: { status: 'unplanned' } })]);
  assert.equal(data.people[0].indicator, 'unknown');
  assert.equal(data.people[0].green, 100);
  assert.equal(data.people[0].unknownPhaseQty, 100);
});


test('unassigned work remains visible without being counted as a responsible person', () => {
  const data = buildPendingPerformance([order(1, { responsible_person: '' })]);
  assert.equal(data.people_count, 0);
  assert.equal(data.unassigned_qty, 100);
  assert.equal(data.people[0].name, 'Unassigned');
  assert.equal(data.people[0].indicator, 'unknown');
  assert.equal(data.pending_pos, 1);
});
