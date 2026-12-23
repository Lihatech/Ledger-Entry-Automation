const normal = (value) => (value || '').trim().toLowerCase();
export function selectCompletionEntities(entities, search = '', sort = 'attention') {
  const rows = entities.filter((row) => normal(row.name).includes(normal(search)));
  const score = (row) => Number.isFinite(row.score) ? row.score : null;
  return rows.sort((a, b) => {
    // Future-only entities have no score and belong after those with due work.
    if (Boolean(a.due_pos) !== Boolean(b.due_pos)) return a.due_pos ? -1 : 1;
    if (sort === 'attention') {
      return (b.overdue_pending_pos || 0) - (a.overdue_pending_pos || 0)
        || (b.due_today_pending_pos || 0) - (a.due_today_pending_pos || 0)
        || (score(a) ?? Infinity) - (score(b) ?? Infinity)
        || b.pending_due_pos - a.pending_due_pos
        || a.name.localeCompare(b.name);
    }
    if (sort === 'name') return a.name.localeCompare(b.name);
    if (sort === 'due') return b.pending_due_pos - a.pending_due_pos || b.due_pos - a.due_pos || a.name.localeCompare(b.name);
    if (score(a) == null || score(b) == null) {
      if (score(a) == null && score(b) != null) return 1;
      if (score(b) == null && score(a) != null) return -1;
    }
    return (sort === 'low' ? (score(a) ?? 0) - (score(b) ?? 0) : (score(b) ?? 0) - (score(a) ?? 0)) || b.due_pos - a.due_pos || a.name.localeCompare(b.name);
  });
}
