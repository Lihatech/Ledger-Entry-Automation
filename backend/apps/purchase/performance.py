"""Completed whole-PO punctuality and completed phase-batch turnaround."""
from collections import defaultdict
from datetime import timedelta

from django.utils import timezone


def day(value):
    return timezone.localtime(value).date()


def completed_performance(records, orders, start, end, today, minimum=5, lookup='', person=''):
    cutoff = min(end, today)
    compact = lambda value: ''.join(str(value or '').lower().replace('-', '').split())
    needle, owner = compact(lookup), compact(person)
    live = defaultdict(list)
    for order in orders:
        live[(order.client_id, order.po_number)].append(order)
    customer_groups = defaultdict(list)
    for record in records:
        if record.scope == 'customer':
            customer_groups[(record.client_key, record.po_number)].append(record)
    def matches(rows, linked):
        values = [value for row in rows for value in (row.po_number, row.drawing_number, row.client_name, row.responsible_person)]
        values += [value for order in linked for value in (order.po_number, order.drawing_number, order.item_name, order.client.name, order.responsible_person)]
        values += [route.responsible_person for order in linked for route in order.phase_routes.all()]
        return (not needle or any(needle in compact(value) for value in values)) and (not owner or any(owner in compact(value) for value in [*[row.responsible_person for row in rows], *[order.responsible_person for order in linked], *[route.responsible_person for order in linked for route in order.phase_routes.all()]]))
    completed = []
    skipped = set()
    for key, rows in customer_groups.items():
        linked = live.get(key, [])
        if not matches(rows, linked):
            continue
        tracked_ids = {row.po_item_id for row in rows if row.po_item_id is not None}
        if linked and any(not order.current_phase.is_terminal for order in linked):
            continue
        if linked and not {order.pk for order in linked}.issubset(tracked_ids):
            skipped.add(key)
            continue
        if any(row.completed_at is None or row.completed_qty < row.required_qty for row in rows):
            continue
        finish = max(day(row.completed_at) for row in rows)
        if not start <= finish <= cutoff:
            continue
        late_days = max(max(0, (day(row.completed_at) - row.due_date).days) for row in rows)
        completed.append({'key': f'{key[0]}:{key[1]}', 'client_key': key[0], 'name': rows[-1].client_name,
            'po': key[1], 'lines': len(rows), 'on_time': late_days == 0, 'delay_days': late_days,
            'completed_date': finish.isoformat(), 'deadline': max(row.due_date for row in rows).isoformat(),
            'item_ids': sorted(tracked_ids)})
    for key, linked in live.items():
        if key not in customer_groups and all(order.current_phase.is_terminal for order in linked):
            if not needle or any(needle in compact(value) for order in linked for value in (order.po_number, order.drawing_number, order.item_name)):
                skipped.add(key)
    def score(rows):
        late = [row for row in rows if not row['on_time']]
        on_time = len(rows) - len(late)
        return {'completed_pos': len(rows), 'on_time_pos': on_time, 'late_pos': len(late),
            'score': round(on_time / len(rows) * 100, 1) if rows else None,
            'avg_delay': round(sum(row['delay_days'] for row in late) / len(late), 1) if late else 0 if rows else None}
    customers = defaultdict(list)
    for row in completed:
        customers[row['client_key']].append(row)
    rankings = [{'key': key, 'name': rows[-1]['name'], **score(rows), 'limited': len(rows) < minimum} for key, rows in customers.items()]
    rankings.sort(key=lambda row: (row['limited'], -row['score'], row['avg_delay'], row['name']))
    rank, previous = 0, None
    for index, row in enumerate(rankings, 1):
        signature = (row['score'], row['avg_delay'])
        if not row['limited'] and signature != previous:
            rank, previous = index, signature
        row['rank'] = None if row['limited'] else rank
    monthly = []
    month = start.replace(day=1)
    while month <= end:
        next_month = (month.replace(day=28) + timedelta(days=4)).replace(day=1)
        rows = [row for row in completed if month.isoformat() <= row['completed_date'] < next_month.isoformat()]
        monthly.append({'month': month.strftime('%Y-%m'), **score(rows)})
        month = next_month
    phase_rows = []
    unknown_phase_starts = 0
    for record in records:
        if record.scope != 'phase' or not record.completed_at or record.completed_qty < record.required_qty:
            continue
        finish = day(record.completed_at)
        if not start <= finish <= cutoff or record.completed_at < record.entered_at:
            continue
        if needle and not any(needle in compact(value) for value in (record.po_number, record.drawing_number, record.client_name, record.responsible_person, record.po_item.item_name if record.po_item else '')):
            continue
        if owner and owner not in compact(record.responsible_person):
            continue
        # Imported legacy observations are not evidence of full phase entry time.
        if record.source == 'recorded' and record.key.endswith('-baseline'):
            if not record.po_item or abs((record.entered_at - record.po_item.created_at).total_seconds()) > 60:
                unknown_phase_starts += 1
                continue
        planned = (record.due_date - day(record.entered_at)).days
        if planned < 0:
            unknown_phase_starts += 1
            continue
        actual = (finish - day(record.entered_at)).days
        phase_rows.append({'id': record.pk, 'phase_key': record.phase_key, 'name': record.phase_name or 'Phase',
            'po': record.po_number, 'line': record.line_number, 'customer': record.client_name,
            'responsible': record.responsible_person, 'quantity': record.required_qty, 'item_id': record.po_item_id,
            'entered_date': day(record.entered_at).isoformat(), 'deadline': record.due_date.isoformat(),
            'completed_date': finish.isoformat(), 'planned_days': planned, 'actual_days': actual,
            'variance_days': actual - planned, 'on_time': finish <= record.due_date})
    groups = defaultdict(list)
    for row in phase_rows:
        groups[row['phase_key'] if row['phase_key'] is not None else row['name']].append(row)
    phases = []
    for key, rows in groups.items():
        planned = sum(row['planned_days'] for row in rows) / len(rows)
        actual = sum(row['actual_days'] for row in rows) / len(rows)
        phases.append({'key': key, 'name': rows[-1]['name'], 'batches': len(rows),
            'planned_days': round(planned, 1), 'actual_days': round(actual, 1), 'variance_days': round(actual - planned, 1),
            'variance_percent': round((actual - planned) / planned * 100, 1) if planned > 0 else None,
            'on_time_percent': round(sum(row['on_time'] for row in rows) / len(rows) * 100, 1),
            'record_ids': [row['id'] for row in rows]})
    phases.sort(key=lambda row: (-row['variance_days'], row['name']))
    return {'customer': score(completed), 'customers': rankings, 'monthly': monthly,
        'completed_pos': sorted(completed, key=lambda row: row['completed_date'], reverse=True),
        'phases': phases, 'phase_records': phase_rows,
        'coverage': {'untracked_completed_pos': len(skipped), 'unknown_phase_starts': unknown_phase_starts},
        'start': start.isoformat(), 'end': end.isoformat(), 'as_of': today.isoformat(), 'minimum_samples': minimum}
