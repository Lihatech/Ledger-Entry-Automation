"""Whole-PO completion of the due cohort, shared by customer and person cards."""
from collections import defaultdict


def completion_cards(orders, matched_ids, today, original_due_dates=None, start=None, end=None):
    original_due_dates = original_due_dates or {}
    grouped = defaultdict(list)
    for item in orders:
        grouped[(item.client_id, item.po_number)].append(item)
    customers, people, row_items = {}, {}, []
    def entity(store, key, name):
        if key not in store:
            store[key] = {'key': str(key), 'name': name, 'total_pos': 0, 'due_pos': 0,
                'completed_due_pos': 0, 'pending_due_pos': 0, 'future_pos': 0, 'unplanned_pos': 0, 'overdue_pending_pos': 0, 'due_today_pending_pos': 0, 'item_ids': []}
        return store[key]
    def add(group, lines, due_date, complete):
        group['total_pos'] += 1
        group['item_ids'].extend(item.pk for item in lines)
        if due_date is None:
            group['unplanned_pos'] += 1
        elif due_date <= today:
            group['due_pos'] += 1
            group['completed_due_pos' if complete else 'pending_due_pos'] += 1
            if not complete:
                group['overdue_pending_pos' if due_date < today else 'due_today_pending_pos'] += 1
        else:
            group['future_pos'] += 1
    for (client_id, _), lines in grouped.items():
        # Expand matched lines to the whole PO before calculating its status.
        if not any(item.pk in matched_ids for item in lines):
            continue
        deadlines = [original_due_dates.get(item.pk, item.delivery_date) for item in lines]
        due_date = max(deadlines) if all(deadlines) else None
        if (start or end) and (due_date is None or (start and due_date < start) or (end and due_date > end)):
            continue
        complete = all(item.current_phase.is_terminal for item in lines)
        customer = entity(customers, client_id, lines[0].client.name)
        add(customer, lines, due_date, complete)
        owners = {}
        for item in lines:
            for name in [item.responsible_person, *[route.responsible_person for route in item.phase_routes.all()]]:
                name = (name or '').strip()
                if name:
                    owners.setdefault(name.casefold(), name)
        if not owners:
            owners['__unassigned'] = 'Unassigned'
        for key, name in owners.items():
            add(entity(people, key, name), lines, due_date, complete)
        for item in lines:
            routes, entered = [], item.ordered_qty or 0
            for step in item.phase_routes.all():
                names = [vendor.name for vendor in step.vendors.all()]
                if not names and step.vendor:
                    names = [step.vendor.name]
                routes.append({'id': step.pk, 'phase': step.phase_id, 'phase_name': step.phase.name,
                    'sequence': step.sequence, 'sub_sequence': step.sub_sequence, 'vendor': step.vendor_id,
                    'vendor_name': ', '.join(names), 'vendor_names': names, 'responsible_person': step.responsible_person,
                    'completed_qty': step.completed_qty, 'entered_qty': entered, 'active_qty': max(0, entered - step.completed_qty)})
                entered = step.completed_qty
            row_items.append({'id': item.pk, 'po_number': item.po_number, 'line_number': item.line_number,
                'client': item.client_id, 'client_name': item.client.name, 'drawing_number': item.drawing_number,
                'item_name': item.item_name, 'ordered_qty': item.ordered_qty, 'received_qty': item.received_qty,
                'phase_completed_qty': item.phase_completed_qty, 'delivery_date': item.delivery_date.isoformat() if item.delivery_date else None,
                'days_remaining': (item.delivery_date - today).days if item.delivery_date else None,
                'po_due_date': due_date.isoformat() if due_date else None, 'po_complete': complete,
                'phase_name': item.current_phase.name, 'phase_slug': item.current_phase.slug,
                'phase_is_terminal': item.current_phase.is_terminal, 'current_phase': item.current_phase_id,
                'phase_timing': item.phase_timing, 'days_in_phase': item.days_in_phase,
                'phase_deadline': item.phase_deadline.isoformat() if item.phase_deadline else None,
                'phase_entered_at': item.phase_entered_at.isoformat() if item.phase_entered_at else None,
                'vendor': item.vendor_id, 'vendor_name': item.vendor.name if item.vendor else '',
                'responsible_person': item.responsible_person, 'is_urgent': item.is_urgent, 'phase_routes': routes})
    for store in (customers, people):
        for group in store.values():
            group['score'] = round(group['completed_due_pos'] / group['due_pos'] * 100, 1) if group['due_pos'] and group['key'] != '__unassigned' else None
            group['item_ids'] = list(dict.fromkeys(group['item_ids']))
    return {'customers': list(customers.values()), 'people': list(people.values()), 'items': row_items, 'as_of': today.isoformat(),
        'start': start.isoformat() if start else None, 'end': end.isoformat() if end else None,
        'formula': 'Completed due POs / total due POs x 100', 'due_basis': 'Whole PO due by latest original line CDD; current CDD used if no original snapshot exists.'}
