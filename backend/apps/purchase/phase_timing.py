"""Calendar-day phase timing against the individual order deadline."""
from django.utils import timezone


def current_phase_route(item, routes):
    candidates = [route for route in routes if route.phase_id == item.current_phase_id]
    if not candidates:
        return None
    def score(route):
        owner = route.responsible_person.strip().casefold() == item.responsible_person.strip().casefold()
        vendor = route.vendor_id == item.vendor_id
        return (owner and vendor, owner, vendor, route.completed_qty == item.phase_completed_qty)
    return max(candidates, key=score)


def phase_timing(item, today=None):
    today = today or timezone.localdate()
    entered = timezone.localtime(item.phase_entered_at).date() if item.phase_entered_at else None
    deadline = item.phase_deadline
    completed = item.phase_completed_qty or 0
    if item.pk:
        route = current_phase_route(item, list(item.phase_routes.all()))
        if route:
            completed = route.completed_qty
    target = item.ordered_qty or 0
    progress = round(min(100, max(0, completed / target * 100)), 1) if target else None
    elapsed = max(0, (today - entered).days) if entered else None
    allocation = (deadline - entered).days if deadline and entered else None
    valid = allocation is not None and allocation >= 0
    used = round(elapsed / allocation * 100, 1) if valid and allocation > 0 else None
    remaining = (deadline - today).days if deadline else None
    if item.current_phase.is_terminal or (target > 0 and completed >= target):
        status = 'completed'
    elif item.current_phase.slug == 'ready-for-delivery' or item.current_phase.name.strip().lower() == 'ready for delivery':
        status = 'ready'
    elif not valid:
        status = 'unplanned'
    elif remaining < 0:
        status = 'overdue'
    elif remaining == 0:
        status = 'today'
    elif used is not None and used >= 75:
        status = 'warning'
    else:
        status = 'normal'
    return {'status': status, 'time_used_percent': used, 'completion_percent': progress,
            'elapsed_days': elapsed, 'allocated_days': allocation if valid else None,
            'remaining_days': remaining, 'warning_percent': 75}
