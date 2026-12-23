import test from 'node:test';
import assert from 'node:assert/strict';
import { selectCompletionEntities } from './ppcCompletionCards.js';
const rows = [
  { name: 'Bravo', score: 40, due_pos: 10, pending_due_pos: 6 },
  { name: 'Alpha', score: 90, due_pos: 10, pending_due_pos: 1 },
  { name: 'Future', score: null, due_pos: 0, pending_due_pos: 0 },
  { name: 'Zero', score: 0, due_pos: 2, pending_due_pos: 2 },
];
test('highest and lowest keep unscored entities last and respect zero', () => {
  assert.deepEqual(selectCompletionEntities(rows, '', 'top').map(r => r.name), ['Alpha', 'Bravo', 'Zero', 'Future']);
  assert.deepEqual(selectCompletionEntities(rows, '', 'low').map(r => r.name), ['Zero', 'Bravo', 'Alpha', 'Future']);
  assert.equal(rows[0].name, 'Bravo');
});
test('name search, alphabetic order and pending workload sort', () => {
  assert.deepEqual(selectCompletionEntities(rows, '  BRa ').map(r => r.name), ['Bravo']);
  assert.deepEqual(selectCompletionEntities(rows, '', 'name').map(r => r.name), ['Alpha', 'Bravo', 'Zero', 'Future']);
  assert.deepEqual(selectCompletionEntities(rows, '', 'due').map(r => r.name), ['Bravo', 'Zero', 'Alpha', 'Future']);
  assert.deepEqual(selectCompletionEntities(rows, 'missing'), []);
});

test('attention prioritizes overdue PO volume, then due today, then low score', () => {
  const entries = [
    { name: 'One overdue', score: 0, due_pos: 1, pending_due_pos: 1, overdue_pending_pos: 1, due_today_pending_pos: 0 },
    { name: 'Many overdue', score: 60, due_pos: 50, pending_due_pos: 20, overdue_pending_pos: 20, due_today_pending_pos: 0 },
    { name: 'Due today', score: 20, due_pos: 5, pending_due_pos: 4, overdue_pending_pos: 1, due_today_pending_pos: 3 },
    { name: 'Lower completion', score: 0, due_pos: 4, pending_due_pos: 4, overdue_pending_pos: 1, due_today_pending_pos: 3 },
    { name: 'No due work', score: null, due_pos: 0, pending_due_pos: 0 },
  ];
  assert.deepEqual(selectCompletionEntities(entries).map(r => r.name), ['Many overdue', 'Lower completion', 'Due today', 'One overdue', 'No due work']);
});
test('search reaches entities beyond the first four in a large list before pagination', () => {
  const entries = Array.from({ length: 200 }, (_, i) => ({ name: `Customer ${String(i + 1).padStart(3, '0')}`, score: 50, due_pos: 2, pending_due_pos: 1 }));
  const sorted = selectCompletionEntities(entries);
  assert.equal(sorted.length, 200);
  assert.equal(sorted.slice(0, 4).length, 4);
  assert.equal(sorted.slice(196, 200)[3].name, 'Customer 200');
  assert.deepEqual(selectCompletionEntities(entries, 'Customer 198').map(r => r.name), ['Customer 198']);
});
